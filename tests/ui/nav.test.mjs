// 导航：首页末尾「账户」；AppNav 三种状态的项目与 aria-current；退出按钮无 JS 可用（contract §8、§10.5）
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ASTRO_TOPICS, topicPath } from '../../src/config/astro-topics.ts';
import { createUser, launchBrowser, newContext, startWorker, testIp } from './_support.mjs';

let worker, browser, base, member, admin;
const ip = testIp();

before(async () => {
  worker = await startWorker();
  base = worker.base;
  browser = await launchBrowser();
  member = await createUser(base, { ip, tag: 'navm' });
  admin = await createUser(base, { ip, tag: 'nava', admin: true });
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

/** 读出 AppNav：品牌、链接（文字 / href / aria-current）、按钮 */
const readAppNav = (page) =>
  page.evaluate(() => {
    const header = document.querySelector('header');
    const nav = document.querySelector('nav[aria-label="站点导航"]');
    if (!nav) return null;
    const brand = header.querySelector('a.brand');
    return {
      brand: brand && { text: brand.textContent.trim(), href: brand.getAttribute('href') },
      links: [...nav.querySelectorAll('a')].map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
        current: a.getAttribute('aria-current'),
      })),
      buttons: [...nav.querySelectorAll('button')].map((b) => {
        const form = b.closest('form');
        return {
          text: b.textContent.trim(),
          type: b.getAttribute('type'),
          method: form?.getAttribute('method'),
          action: form?.getAttribute('action'),
          csrf: !!form?.querySelector('input[type="hidden"][name="_csrf"]')?.value,
        };
      }),
      scripts: document.querySelectorAll('script').length,
    };
  });

const LOGOUT = { text: '退出', type: 'submit', method: 'post', action: '/auth/logout', csrf: true };

describe('静态页导航', () => {
  test('框架主页 /：悬浮导航无重复品牌，只留「账户」，天文由天空进入', async () => {
    const { context, page } = await open('/', member.cookies);
    const info = await page.evaluate(() => {
      const header = document.querySelector('header');
      const links = [...header.querySelectorAll('nav[aria-label="站点导航"] a')].map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
      }));
      return { hasBrand: header.textContent.includes('BackerMrW'), links };
    });
    assert.equal(info.hasBrand, false);
    assert.deepEqual(info.links, [{ text: '账户', href: '/account' }]);
    // 天文从首屏天空进入
    assert.equal(await page.getAttribute('#sky-link', 'href'), '/astro/');
    await context.close();
  });

  test('/astro/ 天文页：面包屑 BackerMrW / 天文，无重复「主页」，末尾是「账户」', async () => {
    const { context, page } = await open('/astro/', member.cookies);
    const info = await page.evaluate(() => {
      const header = document.querySelector('header');
      const brand = header.querySelector('a.brand');
      const crumb = header.querySelector('.crumb');
      const links = [...header.querySelectorAll('nav[aria-label="页内导航"] a')].map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
      }));
      return {
        brand: { text: brand.textContent.trim(), href: brand.getAttribute('href') },
        crumb: { text: crumb.textContent.trim(), current: crumb.getAttribute('aria-current') },
        links,
      };
    });
    assert.deepEqual(info.brand, { text: 'BackerMrW', href: '/' });
    assert.deepEqual(info.crumb, { text: '天文', current: 'page' });
    assert.equal(info.links.some((l) => l.text === '主页' || l.text === '首页' || l.href === '/'), false);
    assert.deepEqual(info.links.at(-1), { text: '账户', href: '/account' });
    await context.close();
  });

  test('子专题页：面包屑三级，「天文」可点，当前页有标记，右侧只有「账户」', async () => {
    for (const { slug, crumb } of ASTRO_TOPICS) {
      const { context, page, res } = await open(topicPath(slug), member.cookies);
      assert.equal(res.status(), 200, slug);
      const info = await page.evaluate(() => {
        const header = document.querySelector('header');
        const read = (el) => ({ text: el.textContent.trim(), href: el.getAttribute('href'), current: el.getAttribute('aria-current') });
        return {
          trail: [...header.querySelector('.brand-group').children].filter((el) => el.getAttribute('aria-hidden') !== 'true').map(read),
          navs: [...header.querySelectorAll('nav')].map((n) => n.getAttribute('aria-label')),
          links: [...header.querySelectorAll('nav a')].map(read),
        };
      });
      assert.deepEqual(info, {
        trail: [
          { text: 'BackerMrW', href: '/', current: null },
          { text: '天文', href: '/astro/', current: null },
          { text: crumb, href: null, current: 'page' },
        ],
        navs: ['站点导航'],
        links: [{ text: '账户', href: '/account', current: null }],
      }, slug);
      await page.click('header a:text-is("天文")');
      assert.equal(new URL(page.url()).pathname, '/astro/', slug);
      await context.close();
    }
  });
});

describe('AppNav', () => {
  test('未登录：只有品牌，没有导航', async () => {
    for (const path of ['/auth/login', '/auth/register', '/auth/forgot', '/auth/verify']) {
      const { context, page } = await open(path);
      assert.equal(await readAppNav(page), null, path);
      assert.equal(await page.getAttribute('header a.brand', 'href'), '/', path);
      await context.close();
    }
  });

  test('成员：有「首页」，「账户」为当前页，有退出，无「管理」', async () => {
    const { context, page } = await open('/account', member.cookies);
    assert.deepEqual(await readAppNav(page), {
      brand: { text: 'BackerMrW', href: '/' },
      links: [
        { text: '首页', href: '/', current: null },
        { text: '账户', href: '/account', current: 'page' },
      ],
      buttons: [LOGOUT],
      scripts: 0,
    });
    await context.close();
  });

  test('管理员：/account 上「账户」为当前，/admin 上「管理」为当前', async () => {
    for (const [path, current] of [['/account', '账户'], ['/admin', '管理']]) {
      const { context, page } = await open(path, admin.cookies);
      assert.deepEqual(await readAppNav(page), {
        brand: { text: 'BackerMrW', href: '/' },
        links: [
          { text: '首页', href: '/', current: null },
          { text: '账户', href: '/account', current: current === '账户' ? 'page' : null },
          { text: '管理', href: '/admin', current: current === '管理' ? 'page' : null },
        ],
        buttons: [LOGOUT],
        scripts: 0,
      }, path);
      await context.close();
    }
  });
});

describe('退出（禁用 JS）', () => {
  test('点导航「退出」：303 到登录页并提示已退出，会话失效', async () => {
    const extra = await createUser(base, { ip, tag: 'navout' });
    const context = await newContext(browser, { ip, cookies: extra.cookies });
    const page = await context.newPage();
    await page.goto(base + '/account');
    await Promise.all([page.waitForNavigation(), page.click('nav[aria-label="站点导航"] button:has-text("退出")')]);
    const url = new URL(page.url());
    assert.equal(url.pathname + url.search, '/auth/login?notice=logged_out');
    assert.equal((await page.textContent('#notice')).trim(), '已退出登录。');
    assert.equal(await page.getAttribute('#notice', 'role'), 'status');
    await page.goto(base + '/account');
    const after = new URL(page.url());
    assert.equal(after.pathname, '/auth/login');
    assert.equal(after.searchParams.get('next'), '/account');
    await context.close();
  });

});
