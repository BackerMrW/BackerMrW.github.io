import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeFor } from '../../src/server/pages/notices.ts';
test('仅返回白名单固定文案', () => {
  for (const [page, list] of Object.entries({
    login: {
      verified: '邮箱已验证，现在可以登录。',
      logged_out: '已退出登录。',
      password_reset: '密码已重置，请用新密码登录。',
    },
    verify: {
      sent: '如果这个邮箱注册过但还没验证，我们已发送新的验证邮件，链接 24 小时内有效。已经验证过的话，可以直接登录。',
    },
    forgot: { sent: '如果这个邮箱已注册，我们已发送重置链接，30 分钟内有效。' },
    account: {
      nickname_updated: '昵称已更新。',
      password_updated: '密码已更新。其他登录已退出。',
      others_logged_out: '其他登录已退出。',
      verified: '邮箱已验证。',
    },
    admin: {
      invite_created: '邀请链接已生成，可以在下面复制。',
      invite_revoked: '邀请链接已作废。',
    },
  })) {
    for (const [key, text] of Object.entries(list))
      assert.deepEqual(noticeFor(page, key), { text, tone: 'status', autofocus: false });
    for (const key of [null, 'toString', '<input>', '__proto__'])
      assert.equal(noticeFor(page, key), null);
  }
});
