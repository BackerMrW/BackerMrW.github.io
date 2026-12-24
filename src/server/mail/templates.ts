import type { MailMessage } from './mailer.ts';
function mail(
  title: string,
  body: string,
  actions: [string, string][],
  end: string,
): Omit<MailMessage, 'to'> {
  const subject = title + ' · BackerMrW';
  const text = [
    '你好，',
    body,
    ...actions.map(([label, url]) => (actions.length > 1 ? label + '：' : '') + url),
    end,
  ].join('\n\n');
  const buttons = actions
    .map(([label, url]) => {
      const link = url
        .replaceAll('&', '&amp;')
        .replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
      return (
        '<p><a style="display:inline-block;padding:12px 20px;background:#14161f;color:white" href="' +
        link +
        '">' +
        label +
        '</a></p><p style="overflow-wrap:anywhere">' +
        link +
        '</p>'
      );
    })
    .join('');
  return {
    subject,
    text,
    html:
      '<div style="max-width:540px;margin:auto;line-height:1.7"><p>你好，</p><p>' +
      body +
      '</p>' +
      buttons +
      '<p>' +
      end +
      '</p></div>',
  };
}
export function verifyEmailMail(link: string) {
  return mail(
    '验证你的邮箱',
    '请打开下面的链接，然后点击页面上的「完成验证」。链接 24 小时内有效。',
    [['完成验证', link]],
    '如果你没有在 BackerMrW 注册过，忽略这封邮件即可。',
  );
}
export function alreadyRegisteredMail(loginLink: string, forgotLink: string) {
  return mail(
    '这个邮箱已经注册过',
    '刚才有人用这个邮箱在 BackerMrW 注册。这个邮箱已经有账户了，可以直接登录；忘记密码的话可以找回。',
    [
      ['登录', loginLink],
      ['找回密码', forgotLink],
    ],
    '如果不是你本人操作，忽略这封邮件即可，你的账户没有任何变化。',
  );
}
export function resetPasswordMail(link: string) {
  return mail(
    '重置你的密码',
    '请打开下面的链接设置新密码。链接 30 分钟内有效，只能使用一次。设置后，所有设备上的登录都会失效。',
    [['设置新密码', link]],
    '如果你没有申请重置密码，忽略这封邮件即可，你的密码不会改变。',
  );
}
