import type { AppEnv } from '../platform/env.ts';
import { maskEmail } from '../format/mask.ts';
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}
const messages: MailMessage[] = [];
export const memoryOutbox = {
  list: (): readonly MailMessage[] => messages.slice(),
  clear() {
    messages.length = 0;
  },
};
export function links(text: string) {
  return text.match(/https?:\/\/[^\s]+/g) ?? [];
}
export function createMailer(env: AppEnv): Mailer {
  switch (env.MAILER) {
    case 'memory':
      return {
        async send(msg) {
          messages.push(msg);
        },
      };
    case 'console':
      return {
        async send(msg) {
          console.log(msg.subject, maskEmail(msg.to), links(msg.text));
        },
      };
    case 'resend':
      return {
        async send(msg) {
          const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + env.RESEND_API_KEY,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ...msg, from: 'BackerMrW <' + env.MAIL_FROM + '>' }),
          });
          if (!response.ok) throw new Error('Resend');
        },
      };
  }
}
