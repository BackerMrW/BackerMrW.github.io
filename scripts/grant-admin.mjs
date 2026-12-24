import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const remote = process.argv.includes('--remote');
function finish(code, message) {
  (code ? console.error : console.log)(message);
  process.exit(code);
}
if (
  !email ||
  email.length > 254 ||
  !/^[a-z0-9._%+-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
    email,
  ) ||
  process.argv.slice(2).some((a) => a !== '--remote')
)
  finish(2, '请设置 ADMIN_EMAIL 为有效邮箱。');
const persistence =
  !remote && process.env.GRANT_TEST_STATE === '1'
    ? ['--persist-to', resolve('.wrangler/test-state')]
    : [];
function execute(sql) {
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      remote ? '--remote' : '--local',
      ...persistence,
      '--json',
      '--command',
      sql,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  try {
    if (result.status === 0) return JSON.parse(result.stdout).at(-1).results;
  } catch {}
  finish(3, '数据库命令执行失败。(' + result.status + ')');
}
const where = "email='" + email + "' AND email_verified=1";
const [user] = execute('SELECT role FROM users WHERE ' + where);
if (!user) finish(1, '没有找到已验证的该用户，请先注册并完成验证。');
if (user.role === 'admin') finish(0, '该用户已经是管理员。');
const now = Date.now();
execute(`INSERT INTO audit_logs(at,event,target_user_id,meta) SELECT ${now},'admin_granted',id,'{"via":"script"}' FROM users WHERE ${where} AND role='member';
UPDATE users SET role='admin',updated_at=${now} WHERE ${where} AND role='member'`);
finish(0, '已将该用户设为管理员。');
