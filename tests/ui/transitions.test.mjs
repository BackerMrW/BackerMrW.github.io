// 认证页转场与对齐：卡片外框、表单和照片的对齐与跨页 view-transition 时间线
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { login, password, seedAdmin } from '../helpers/flow.mjs';
import { client } from '../helpers/worker.mjs';
import { launchBrowser, newContext, startWorker, testEmail, testIp } from './_support.mjs';

let worker, browser, base, adminEmail, invitePath;
const ip = testIp();

before(async () => {
  worker = await startWorker({ registration: 'invite' });
  base = worker.base;
  browser = await launchBrowser();
  adminEmail = testEmail('vt');
  const http = client(base, { ip });
  await seedAdmin(adminEmail);
  await login(http, adminEmail);
  const created = await http.post('/admin', { intent: 'invite_create' });
  assert.equal(created.status, 303);
  const html = await (await http.get('/admin')).text();
  const match = html.match(/<code[^>]*>([^<]+)<\/code>/);
  assert.ok(match, '未生成邀请链接');
  const url = new URL(match[1].trim());
  invitePath = url.pathname + url.search;
});

after(async () => {
  await browser?.close();
  await worker?.stop();
});

/** 开启 JS 的上下文，监听每次导航的 pagereveal 与 view-transition 动画时长 */
async function transitionPage({ width = 1280, height = 800, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    javaScriptEnabled: true,
    reducedMotion,
    extraHTTPHeaders: { 'x-test-ip': ip },
  });
  await context.addInitScript(() => {
    window.__vt = null;
    window.addEventListener('pageswap', () => {
      window.__vt = null;
    });
    window.addEventListener('pagereveal', (e) => {
      const vt = e.viewTransition;
      if (!vt) {
        window.__vt = { triggered: false, done: true, anims: [] };
        return;
      }
      const entry = { triggered: true, done: false, anims: [], error: null };
      window.__vt = entry;
      vt.ready.then(
        () => {
          const anims = document
            .getAnimations()
            .filter((a) => a.effect?.pseudoElement?.startsWith('::view-transition'));
          for (const a of anims) a.pause();
          entry.anims = anims.map((a) => {
            const t = a.effect.getComputedTiming();
            return {
              pseudo: a.effect.pseudoElement,
              delay: t.delay,
              duration: Number(t.duration),
              endTime: Number(t.endTime),
            };
          });
          for (const a of anims) a.play();
        },
        (err) => {
          entry.error = String(err);
        },
      );
      vt.finished.finally(() => {
        entry.done = true;
      });
    });
  });
  const page = await context.newPage();
  return { context, page };
}

async function readTransition(page) {
  await page.waitForFunction(() => window.__vt?.done === true);
  return page.evaluate(() => window.__vt);
}

async function navigate(page, action) {
  await Promise.all([page.waitForNavigation(), action()]);
  return readTransition(page);
}

function assertTransition(vt, label) {
  assert.equal(vt.triggered, true, `${label} 应触发 viewTransition`);
  assert.equal(vt.error, null, `${label} viewTransition 不应出错: ${vt.error}`);
  assert.ok(vt.anims.length > 0, `${label} 应采集到 view-transition 动画`);
  for (const a of vt.anims) {
    assert.ok(
      a.endTime <= 200,
      `${label} 动画 ${a.pseudo} 超过 200ms (delay=${a.delay}, duration=${a.duration}, endTime=${a.endTime})`,
    );
    // 滚动过的页面里照片和表单不能滑动；外框等旧内容快淡完再变
    if (/group\((gate-photo|form-)/.test(a.pseudo)) assert.equal(a.duration, 0, `${label} ${a.pseudo} 不应移动`);
    // 只在旧页有的内容（换掉的表单、消失的照片）70ms 内淡完；进首页除外，那是整页淡化
    if (/old\((gate-photo|form-)/.test(a.pseudo) && vt.anims.some((x) => x.pseudo === '::view-transition-new(gate)'))
      assert.ok(a.endTime <= 70, `${label} ${a.pseudo} 在 ${a.endTime}ms 才淡完`);
    if (a.pseudo === '::view-transition-group(gate)') assert.deepEqual([a.delay, a.duration], [30, 100], label);
  }
}

const findAnim = (vt, pseudo) => vt.anims.find((a) => a.pseudo === pseudo);

async function focusId(page) {
  let id = await page.evaluate(() => document.activeElement?.id || '');
  for (let i = 0; id !== 'notice' && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    id = await page.evaluate(() => document.activeElement?.id || '');
  }
  return id;
}

describe('认证页文案、h1 顶边与照片位置大小一致', () => {
  for (const [label, width, height] of [
    ['桌面 1280', 1280, 800],
    ['手机 360', 360, 740],
  ]) {
    test(label, async () => {
      const pages = [
        ['登录', '/auth/login'],
        ['没带邀请', '/auth/register'],
        ['邀请失效', '/auth/register?invite=invalid'],
        ['带邀请注册', invitePath],
        ['注册提交后', '/auth/register?notice=sent'],
      ];
      const context = await newContext(browser, { ip, width, height });
      const page = await context.newPage();
      const boxes = [];
      for (const [name, path] of pages) {
        await page.goto(base + path, { waitUntil: 'load' });
        const info = await page.evaluate(() => {
          const h1 = document.querySelector('h1').getBoundingClientRect();
          const img = document.querySelector('.gate-side img').getBoundingClientRect();
          const sideText = document.querySelector('.gate-side').innerText.trim();
          const bodyText = document.body.innerText;
          return {
            h1Top: Math.round(h1.top),
            img: {
              x: Math.round(img.x),
              y: Math.round(img.y),
              w: Math.round(img.width),
              h: Math.round(img.height),
            },
            sideText,
            bodyText,
            scripts: document.querySelectorAll('script').length,
          };
        });
        assert.equal(info.scripts, 0, `${name} 应零脚本`);
        assert.doesNotMatch(info.bodyText, /登录后可以看|活动星系核与 TeV 耀变体|深空摄影：M31/, name);
        assert.equal(info.sideText, width >= 1280 ? '照片：M31 仙女座星系，自己拍的' : '', `${label} ${name}`);
        boxes.push({ name, h1Top: info.h1Top, img: info.img });
      }
      const ref = boxes[0];
      for (const b of boxes.slice(1)) {
        assert.equal(b.h1Top, ref.h1Top, `${label} ${b.name} h1.top 与登录页不一致`);
        assert.deepEqual(b.img, ref.img, `${label} ${b.name} 照片位置或大小与登录页不一致`);
      }
      await context.close();
    });
  }
});

describe('跨页过渡与时间线', () => {
  test('认证页互跳、返回、登录失败、登录进首页、退出均触发过渡且 ≤ 200ms', async () => {
    const { context, page } = await transitionPage();
    await page.goto(base + '/auth/login');
    await readTransition(page);

    // 登录 → 注册（无邀请卡片变小）
    let vt = await navigate(page, () => page.click('a:has-text("注册需要邀请")'));
    assertTransition(vt, '登录→注册');
    assert.equal(findAnim(vt, '::view-transition-old(form-login)')?.duration, 70);
    assert.equal(findAnim(vt, '::view-transition-new(form-register)')?.delay, 60);
    assert.equal(findAnim(vt, '::view-transition-new(form-register)')?.duration, 140);
    assert.equal(findAnim(vt, '::view-transition-old(gate-photo)')?.duration, 0);

    // 注册 → 登录（展开到带照片表单）
    vt = await navigate(page, () => page.click('a:has-text("已有账户，去登录")'));
    assertTransition(vt, '注册→登录');

    // 登录 → 找回密码（窄卡片）
    vt = await navigate(page, () => page.click('a:has-text("忘记密码？")'));
    assertTransition(vt, '登录→找回密码');
    assert.equal(findAnim(vt, '::view-transition-old(gate-photo)')?.duration, 70);

    // 找回密码 → 登录
    vt = await navigate(page, () => page.click('main a:has-text("登录")'));
    assertTransition(vt, '找回密码→登录');

    // 登录 → 重发验证邮件
    vt = await navigate(page, () => page.click('a:has-text("重新发送")'));
    assertTransition(vt, '登录→重发验证邮件');

    // 重发验证邮件 → 登录
    vt = await navigate(page, () => page.click('main a:has-text("登录")'));
    assertTransition(vt, '重发验证邮件→登录');

    // 浏览器返回
    vt = await navigate(page, () => page.goBack());
    assertTransition(vt, '浏览器返回');
    assert.equal(new URL(page.url()).pathname, '/auth/verify');

    // 再回登录页，测试登录失败（无重影、邮箱保留、密码清空、焦点在 #notice、提示延迟 0）
    await navigate(page, () => page.goBack());
    await page.fill('#email', adminEmail);
    await page.fill('#password', 'wrong-passphrase-000');
    vt = await navigate(page, () => page.click('button[type="submit"]:has-text("登录")'));
    assertTransition(vt, '登录失败');
    assert.equal(findAnim(vt, '::view-transition-old(form-login)')?.duration, 0);
    assert.equal(findAnim(vt, '::view-transition-new(form-login)')?.duration, 0);
    assert.equal(findAnim(vt, '::view-transition-old(gate-photo)')?.duration, 0);
    assert.equal(findAnim(vt, '::view-transition-new(notice)')?.delay, 0);
    assert.equal(findAnim(vt, '::view-transition-new(notice)')?.duration, 150);
    assert.equal(await page.inputValue('#email'), adminEmail);
    assert.equal(await page.inputValue('#password'), '');
    assert.equal(await focusId(page), 'notice');

    // 再错一次：旧提示立刻消失，新提示仍马上淡入
    await page.fill('#password', 'wrong-passphrase-001');
    vt = await navigate(page, () => page.click('button[type="submit"]:has-text("登录")'));
    assertTransition(vt, '连续登录失败');
    assert.equal(findAnim(vt, '::view-transition-old(notice)')?.duration, 0);
    assert.equal(findAnim(vt, '::view-transition-new(notice)')?.delay, 0);
    assert.equal(findAnim(vt, '::view-transition-new(notice)')?.duration, 150);

    // 登录成功进首页
    await page.fill('#password', password);
    vt = await navigate(page, () => page.click('button[type="submit"]:has-text("登录")'));
    assertTransition(vt, '登录成功进首页');
    assert.equal(new URL(page.url()).pathname, '/');

    // 退出登录
    await navigate(page, () => page.click('nav a[href="/account"]'));
    vt = await navigate(page, () => page.click('nav button:has-text("退出")'));
    assertTransition(vt, '退出登录');
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, '/auth/login?notice=logged_out');
    // 提示不能先于卡片出现
    for (const name of ['gate', 'gate-photo', 'form-login', 'notice'])
      assert.equal(findAnim(vt, `::view-transition-new(${name})`)?.delay, 60, name);

    await context.close();
  });

  test('从滚到底的长注册表单回登录：照片在两页都有，不滑动', async () => {
    const { context, page } = await transitionPage({ width: 360, height: 740 });
    await page.goto(base + invitePath);
    await readTransition(page);
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    const vt = await navigate(page, () => page.click('main a:has-text("登录")'));
    assertTransition(vt, '注册表单→登录');
    assert.equal(findAnim(vt, '::view-transition-old(gate-photo)')?.duration, 0);
    assert.equal(findAnim(vt, '::view-transition-group(gate-photo)')?.delay, 60);
    await context.close();
  });

  test('reducedMotion 为 reduce 时所有切换均无 viewTransition', async () => {
    const { context, page } = await transitionPage({ reducedMotion: 'reduce' });
    await page.goto(base + '/auth/login');
    await readTransition(page);

    const steps = [
      ['登录→注册', () => page.click('a:has-text("注册需要邀请")')],
      ['注册→登录', () => page.click('a:has-text("已有账户，去登录")')],
      ['登录→找回密码', () => page.click('a:has-text("忘记密码？")')],
      ['找回密码→登录', () => page.click('main a:has-text("登录")')],
      ['登录→重发验证邮件', () => page.click('a:has-text("重新发送")')],
      ['重发验证邮件→登录', () => page.click('main a:has-text("登录")')],
      ['浏览器返回', () => page.goBack()],
      ['回登录页', () => page.goBack()],
    ];
    for (const [label, action] of steps) {
      const vt = await navigate(page, action);
      assert.equal(vt.triggered, false, `reduce 模式下 ${label} 不应触发 viewTransition`);
    }

    await page.fill('#email', adminEmail);
    await page.fill('#password', 'wrong-passphrase-000');
    let vt = await navigate(page, () => page.click('button[type="submit"]:has-text("登录")'));
    assert.equal(vt.triggered, false, 'reduce 模式下登录失败不应触发 viewTransition');

    await page.fill('#password', password);
    vt = await navigate(page, () => page.click('button[type="submit"]:has-text("登录")'));
    assert.equal(vt.triggered, false, 'reduce 模式下登录进首页不应触发 viewTransition');
    assert.equal(new URL(page.url()).pathname, '/');

    await navigate(page, () => page.click('nav a[href="/account"]'));
    vt = await navigate(page, () => page.click('nav button:has-text("退出")'));
    assert.equal(vt.triggered, false, 'reduce 模式下退出登录不应触发 viewTransition');
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, '/auth/login?notice=logged_out');

    await context.close();
  });
});
