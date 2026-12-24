import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyEmailMail,
  resetPasswordMail,
  alreadyRegisteredMail,
} from '../../src/server/mail/templates.ts';
test('三种邮件只接收链接', () => {
  for (const [fn, name, n] of [
    [verifyEmailMail, '验证你的邮箱', 1],
    [resetPasswordMail, '重置你的密码', 1],
    [alreadyRegisteredMail, '这个邮箱已经注册过', 2],
  ]) {
    assert.equal(fn.length, n);
    const urls = Array.from({ length: n }, (_, i) => 'https://site.test/' + i);
    const mail = fn(...urls, 'untrusted');
    assert.equal(mail.subject, name + ' · BackerMrW');
    for (const u of urls) {
      assert.ok(mail.text.includes(u));
      assert.equal(mail.html.split(u).length, 3);
    }
    assert.doesNotMatch(mail.html, /<img|<script|src=|untrusted/i);
  }
});
