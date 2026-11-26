import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export interface MailInput {
  to: string[];
  subject: string;
  text: string;
}

export interface MailResult {
  sent: boolean;
  error: string | null;
}

let transporter: Transporter | null = null;
let override: { host: string; port: number } | null = null;

/** Tests point the mailer at an in-process SMTP server. */
export function setMailerForTests(options: { host: string; port: number } | null): void {
  override = options;
  transporter = null;
}

function getTransporter(): Transporter | null {
  if (transporter) return transporter;
  if (!override && env.MAIL_TRANSPORT === 'log') return null;
  const host = override?.host ?? env.SMTP_HOST;
  const port = override?.port ?? env.SMTP_PORT;
  transporter = nodemailer.createTransport({
    host,
    port,
    secure: override ? false : env.SMTP_SECURE,
    auth: !override && env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 3_000,
    greetingTimeout: 3_000,
    socketTimeout: 5_000,
    tls: override ? { rejectUnauthorized: false } : undefined,
  });
  return transporter;
}

/**
 * Sends one email. Never throws: a mail server being down must not fail the request that
 * triggered the mail. In development the SMTP target is Mailpit (docker compose), which
 * catches everything at http://localhost:8025.
 */
export async function sendMail(input: MailInput): Promise<MailResult> {
  if (input.to.length === 0) return { sent: false, error: 'No recipients' };
  const t = getTransporter();
  if (!t) {
    logger.info(
      { to: input.to, subject: input.subject },
      '[mail:log] not sent (MAIL_TRANSPORT=log)',
    );
    return { sent: false, error: null };
  }
  try {
    await t.sendMail({
      from: env.MAIL_FROM,
      to: input.to.join(', '),
      subject: input.subject,
      text: input.text,
    });
    logger.info({ to: input.to, subject: input.subject }, 'Email sent');
    return { sent: true, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ to: input.to, subject: input.subject, err: message }, 'Email not sent');
    return { sent: false, error: message };
  }
}
