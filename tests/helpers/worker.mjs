import { spawn, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const state = resolve('.wrangler/test-state'),
  root = resolve('.cloudflare/output/v1/workers/default');
const cli = resolve('node_modules/wrangler/bin/wrangler.js');
function d1(...args) {
  const result = spawnSync(
    process.execPath,
    [cli, 'd1', ...args, '--local', '--persist-to', state],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, CI: '1' } },
  );
  if (result.status !== 0) throw new Error(result.stderr + result.stdout);
  return result.stdout;
}
export function sql(query) {
  return JSON.parse(d1('execute', 'DB', '--json', '--command', query)).flatMap((r) => r.results);
}
/** 多数测试与注册方式无关，默认开放注册；邀请制见 invite.test.mjs */
export async function startWorker({ registration = 'open', patchHome } = {}) {
  const config = JSON.parse(readFileSync(join(root, 'worker.config.json'), 'utf8'));
  if (!config.manifest?.mainModule) throw new Error('Missing Worker bundle');
  if (relative(resolve('.wrangler'), state) !== 'test-state')
    throw new Error('Unexpected state path');
  let directory = join(root, 'assets');
  if (patchHome) {
    const copy = resolve('.wrangler/test-assets');
    rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
    cpSync(directory, copy, { recursive: true, dereference: true });
    const home = join(copy, 'index.html');
    writeFileSync(home, patchHome(readFileSync(home, 'utf8')));
    directory = copy;
  }
  rmSync(state, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(state, { recursive: true });
  d1('migrations', 'apply', 'DB');
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  const base = 'http://127.0.0.1:' + port;
  const path = join(state, 'wrangler.json');
  const vars = { SITE_ORIGIN: base, MAILER: 'memory', TEST_HOOKS: '1', REGISTRATION: registration };
  for (const key of ['BETTER_AUTH_SECRET', 'CSRF_SECRET', 'IP_SALT', 'EMAIL_SALT'])
    vars[key] = randomBytes(32).toString('hex');
  writeFileSync(
    path,
    JSON.stringify({
      name: config.name,
      main: join(root, 'bundle', config.manifest.mainModule),
      compatibility_date: config.compatibilityDate,
      compatibility_flags: config.compatibilityFlags,
      assets: {
        directory,
        binding: 'ASSETS',
        not_found_handling: config.assets?.notFoundHandling ?? '404-page',
        ...(config.assets?.runWorkerFirst ? { run_worker_first: config.assets.runWorkerFirst } : {}),
      },
      d1_databases: [
        { binding: 'DB', database_name: config.env.DB.name, database_id: config.env.DB.id },
      ],
      vars,
    }),
  );
  const child = spawn(
    process.execPath,
    [
      cli,
      'dev',
      '--config',
      path,
      '--local',
      '--port',
      String(port),
      '--persist-to',
      state,
      '--inspector-port',
      '0',
      '--no-show-interactive-dev-session',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, CI: '1' } },
  );
  let logs = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (b) => {
      logs = (logs + b).slice(-3500);
      if (process.env.DEBUG_WORKER) process.stderr.write(b);
    });
  const closed = once(child, 'close');
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      else child.kill();
    }
    await closed;
  }
  for (let i = 0; i < 180 && child.exitCode === null; i++) {
    try {
      const response = await fetch(base + '/api/health', { signal: AbortSignal.timeout(1500) });
      if (response.ok && (await response.json()).ok) return { base, stop };
    } catch {}
    await delay(150);
  }
  await stop();
  throw new Error('Worker startup failed: ' + logs.replace(/[a-f0-9]{64}/g, '[redacted]'));
}
export async function mailbox(base, to) {
  const r = await fetch(base + '/api/test/mailbox?to=' + encodeURIComponent(to));
  if (!r.ok) throw new Error('Mailbox ' + r.status);
  return r.json();
}
export function client(base, { ip = crypto.randomUUID() } = {}) {
  const jar = {};
  async function request(path, options = {}) {
    const url = new URL(path, base);
    if (url.origin !== base) throw new Error('Unexpected origin');
    const r = await fetch(url, {
      ...options,
      redirect: 'manual',
      headers: {
        'x-test-ip': ip,
        cookie: Object.entries(jar)
          .map(([k, v]) => k + '=' + v)
          .join('; '),
        ...options.headers,
      },
    });
    for (const c of r.headers.getSetCookie()) {
      const pair = c.split(';')[0],
        i = pair.indexOf('='),
        name = pair.slice(0, i),
        value = pair.slice(i + 1);
      if (!value || /max-age=0/i.test(c)) delete jar[name];
      else jar[name] = value;
    }
    return r;
  }
  async function post(path, fields = {}) {
    const data = { ...fields };
    if (!('_csrf' in data)) {
      const source =
        path === '/auth/logout' || path === '/api/test/mailbox'
          ? '/account'
          : path === '/auth/reset'
            ? path + '?token=' + encodeURIComponent(data.token ?? '')
            : path;
      for (const url of [source, '/auth/login']) {
        const page = await request(url);
        const token = (await page.text()).match(/name="_csrf"[^>]*value="([^"]+)"/)?.[1];
        if (token) {
          data._csrf = token;
          break;
        }
      }
    }
    if (data._csrf === undefined) delete data._csrf;
    return request(path, {
      method: 'POST',
      body: new URLSearchParams(data),
      headers: { Origin: base },
    });
  }
  return { get: request, post, cookies: () => ({ ...jar }) };
}
