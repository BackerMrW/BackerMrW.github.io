// 表单无障碍：可见 label、aria-invalid / aria-describedby 顺序、无 JS 失败后落焦 #notice、
// GET ?notice= 不抢焦点、全页至多一个 autofocus（contract §5.3、§10.5；design §3.4）
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { BOGUS_TOKEN, createUser, launchBrowser, newContext, resetLink, startWorker, testEmail, testIp } from './_support.mjs';

let worker, browser, base, member;
const ip = testIp();

before(async () => {
  worker = await startWorker();
  base = worker.base;
  browser = await launchBrowser();
  member = await createUser(base, { ip, tag: 'a11y' });
});
after(async () => {
  await browser?.close();
  await worker?.stop();
});

async function open(path, cookies) {
  const context = await newContext(browser, { ip, cookies });
  const page = await context.newPage();
  const res = await page.goto(base + path);
  return { context, page, res };
}

const readFocus = (page) =>
  page.evaluate(() => ({
    active: document.activeElement?.id || document.activeElement?.tagName.toLowerCase(),
    autofocus: document.querySelectorAll('[autofocus]').length,
    target: document.querySelector('[autofocus]')?.id ?? null,
  }));
// 浏览器在 load 之后的某次渲染更新里才处理 autofocus（禁用 JS 时没有 rAF 可等），
// 页面有 autofocus 元素时最多轮询 2 秒等它落焦；没有则立即取样。断言本身不变。
async function focusState(page) {
  let s = await readFocus(page);
  for (let i = 0; s.target && s.active !== s.target && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    s = await readFocus(page);
  }
  return { active: s.active, autofocus: s.autofocus };
}

const passwordValues = (page) =>
  page.evaluate(() => [...document.querySelectorAll('input[type="password"]')].map((i) => [i.getAttribute('value'), i.value]));

async function submit(page, buttonText) {
  await Promise.all([page.waitForNavigation(), page.click(`button[type="submit"]:has-text("${buttonText}")`)]);
}

describe('每个输入都有可见的 <label for>', () => {
  const pages = ['/auth/login', '/auth/register', '/auth/verify', `/auth/verify?token=${BOGUS_TOKEN}`, '/auth/forgot'];
  for (const path of pages) {
    test(path, async () => {
      const { context, page } = await open(path);
      await assertLabels(page, path);
      await context.close();
    });
  }
  test('重置表单', async () => {
    const { context, page } = await open(await resetLink(base, { ip, email: member.email }));
    await assertLabels(page, 'reset');
    await context.close();
  });
  test('/account', async () => {
    const { context, page } = await open('/account', member.cookies);
    await page.click('summary'); // 修改密码默认折叠；原生 <details>，禁用 JS 也能展开
    await assertLabels(page, '/account');
    await context.close();
  });

  async function assertLabels(page, path) {
    const problems = await page.evaluate(() => {
      const out = [];
      const inputs = document.querySelectorAll('input:not([type="hidden"]), select, textarea');
      if (inputs.length === 0) out.push('页面没有输入框');
      for (const el of inputs) {
        if (el.hasAttribute('placeholder')) out.push(`${el.name} 有 placeholder`);
        const labels = el.id ? document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`) : [];
        if (labels.length !== 1) { out.push(`${el.name} 的 label 数为 ${labels.length}`); continue; }
        const r = labels[0].getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || !labels[0].textContent.trim()) out.push(`${el.name} 的 label 不可见`);
        const hint = document.getElementById(`${el.id}-hint`);
        const d = el.getAttribute('aria-describedby');
        if (hint && d !== `${el.id}-hint`) out.push(`${el.name} 未关联 hint`);
      }
      return out;
    });
    assert.deepEqual(problems, [], path);
  }
});

describe('POST 失败重渲染（禁用 JS）', () => {
  test('登录凭据错：401，焦点在 #notice（role=alert），唯一 autofocus，密码不回填，邮箱回填', async () => {
    const email = testEmail('nobody');
    const { context, page } = await open('/auth/login');
    await page.fill('#email', email);
    await page.fill('#password', 'wrong-passphrase-000');
    const [res] = await Promise.all([page.waitForNavigation(), page.click('button[type="submit"]:has-text("登录")')]);
    assert.equal(res.status(), 401);
    assert.equal(await page.getAttribute('#notice', 'role'), 'alert');
    assert.equal(await page.getAttribute('#notice', 'tabindex'), '-1');
    assert.deepEqual(await focusState(page), { active: 'notice', autofocus: 1 });
    assert.deepEqual(await passwordValues(page), [[null, '']]);
    assert.equal(await page.inputValue('#email'), email);
    await context.close();
  });

  test('注册字段错：aria-invalid 与 aria-describedby（error 在前）', async () => {
    const email = testEmail('field');
    const { context, page } = await open('/auth/register');
    await page.fill('#nickname', '  x  '); // 浏览器按原长 5 放行，服务端 trim 后为 1 个字
    await page.fill('#email', email);
    await page.fill('#password', 'aaaaaaaaaaaa-1');
    await page.fill('#confirmPassword', 'bbbbbbbbbbbb-2');
    const [res] = await Promise.all([page.waitForNavigation(), page.click('button[type="submit"]:has-text("创建账户")')]);
    assert.equal(res.status(), 400);
    const fields = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('input:not([type="hidden"])')].map((i) => [
          i.id,
          { invalid: i.getAttribute('aria-invalid'), describedby: i.getAttribute('aria-describedby') },
        ]),
      ),
    );
    assert.deepEqual(fields.nickname, { invalid: 'true', describedby: 'nickname-error nickname-hint' });
    assert.deepEqual(fields.confirmPassword, { invalid: 'true', describedby: 'confirmPassword-error' });
    assert.equal(fields.email.invalid, null);
    for (const id of ['nickname', 'confirmPassword']) {
      const err = page.locator(`#${id}-error`);
      assert.equal(await err.getAttribute('class'), 'field-error');
      assert.ok((await err.textContent()).trim().length > 0);
    }
    assert.deepEqual(await focusState(page), { active: 'notice', autofocus: 1 });
    assert.equal(await page.getAttribute('#notice', 'role'), 'alert');
    assert.deepEqual(await passwordValues(page), [[null, ''], [null, '']]);
    assert.equal(await page.inputValue('#email'), email);
    await context.close();
  });

  test('账户改密：当前密码错 401，焦点在 #notice，另一表单保持初始态', async () => {
    const { context, page } = await open('/account', member.cookies);
    assert.equal(await page.isVisible('#currentPassword'), false);
    await page.click('summary');
    await page.fill('#currentPassword', 'not-the-password-0');
    await page.fill('#newPassword', 'another-passphrase-9');
    await page.fill('#confirmNewPassword', 'another-passphrase-9');
    const [res] = await Promise.all([page.waitForNavigation(), page.click('button[type="submit"]:has-text("保存新密码")')]);
    assert.equal(res.status(), 401);
    assert.deepEqual(await focusState(page), { active: 'notice', autofocus: 1 });
    assert.equal(await page.isVisible('#currentPassword'), true); // 出错时展开
    assert.equal(await page.getAttribute('#currentPassword', 'aria-invalid'), 'true');
    assert.equal(await page.getAttribute('#nickname', 'aria-invalid'), null);
    assert.deepEqual(await passwordValues(page), [[null, ''], [null, ''], [null, '']]);
    await context.close();
  });
});

describe('GET ?notice= 只提示不抢焦点', () => {
  const cases = [
    ['/auth/login?notice=logged_out', null],
    ['/auth/login?notice=verified', null],
    ['/auth/forgot?notice=sent', null],
    ['/auth/verify?notice=sent', null],
    ['/account?notice=nickname_updated', 'member'],
  ];
  for (const [path, who] of cases) {
    test(path, async () => {
      const { context, page } = await open(path, who ? member.cookies : undefined);
      assert.equal(await page.getAttribute('#notice', 'role'), 'status');
      assert.equal(await page.getAttribute('#notice', 'autofocus'), null);
      const s = await focusState(page);
      assert.equal(s.autofocus, 0);
      assert.equal(s.active, 'body');
      await context.close();
    });
  }

  test('白名单之外的 notice 不显示、不回显', async () => {
    const { context, page } = await open('/auth/login?notice=%E4%BB%BB%E6%84%8F%E6%96%87%E5%AD%97');
    assert.equal(await page.locator('#notice').count(), 0);
    assert.equal((await page.content()).includes('任意文字'), false);
    await context.close();
  });
});

describe('全页至多一个 autofocus', () => {
  const pages = ['/auth/login', '/auth/register', '/auth/register?notice=sent', '/auth/verify', `/auth/verify?token=${BOGUS_TOKEN}`, '/auth/forgot', `/auth/reset?token=${BOGUS_TOKEN}`];
  for (const path of pages) {
    test(path, async () => {
      const { context, page } = await open(path);
      assert.ok((await focusState(page)).autofocus <= 1);
      await context.close();
    });
  }
});
