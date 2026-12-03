// Outgoing email (invitations, password resets, CRM notifications) through Resend's HTTP API (plan §1 "Email").
// Without RESEND_API_KEY, outside production, each email is written as one JSON file to MAIL_OUTBOX
// (./storage/mail, git-ignored) instead, and only its file name and subject are logged: never a link or a token.
// In production a missing key is an error: emails carrying sign-in links are never written to disk there.
import 'server-only';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type Email = {
  to: string;
  subject: string;
  /** Plain-text body; the HTML version is generated from it unless `html` is given. */
  text: string;
  html?: string;
};

export type SentEmail = { via: 'resend'; id: string } | { via: 'outbox'; file: string };

const RESEND_URL = 'https://api.resend.com/emails';

export const mailFrom = () => process.env.MAIL_FROM || 'Galaxy Star CRM <crm@example.com>';
export const outboxDir = () =>
  resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.MAIL_OUTBOX || join('storage', 'mail'));

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Paragraphs from blank-line-separated text; bare URLs become links. */
export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => {
      const html = escapeHtml(p)
        .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`)
        .replace(/\n/g, '<br>');
      return `<p style="margin:0 0 14px;font:15px/1.55 Arial,sans-serif;color:#1d2440">${html}</p>`;
    })
    .join('');
}

export async function sendEmail(email: Email): Promise<SentEmail> {
  const key = process.env.RESEND_API_KEY;
  const html = email.html ?? textToHtml(email.text);
  if (key) {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: mailFrom(), to: [email.to], subject: email.subject, text: email.text, html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Resend's error body names the problem (domain not verified, invalid recipient…); it never echoes the key.
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`Resend refused the email (${res.status}): ${detail}`);
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { via: 'resend', id: body.id ?? '' };
  }
  if (process.env.APP_ENV === 'production') {
    throw new Error('RESEND_API_KEY is not set: emails cannot be sent (APP_ENV=production never writes them to disk).');
  }
  const dir = outboxDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const who = email.to
    .toLowerCase()
    .replace(/[^a-z0-9@._-]/g, '_')
    .slice(0, 80);
  const file = join(dir, `${stamp}-${who}-${randomBytes(3).toString('hex')}.json`);
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), from: mailFrom(), ...email, html }, null, 2), {
    mode: 0o600,
  });
  console.info(`[mail] no RESEND_API_KEY: "${email.subject}" written to ${file}`);
  return { via: 'outbox', file };
}
