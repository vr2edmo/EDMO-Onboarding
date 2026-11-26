import { SMTPServer } from 'smtp-server';
import { setMailerForTests } from '../services/mailer.js';

export interface CapturedMail {
  to: string[];
  subject: string;
  text: string;
}

/** An in-process SMTP server standing in for Mailpit; the mailer is pointed at it. */
export async function startMailCatcher(): Promise<{
  mails: CapturedMail[];
  close: () => Promise<void>;
}> {
  const mails: CapturedMail[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    onData(stream, session, callback) {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      stream.on('end', () => {
        // Long headers are folded over several lines; join them before reading the subject.
        const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
        const subject = /^Subject: (.*)$/m.exec(unfolded)?.[1] ?? '';
        const body = raw
          .split(/\r?\n\r?\n/)
          .slice(1)
          .join('\n\n');
        mails.push({ to: session.envelope.rcptTo.map((r) => r.address), subject, text: body });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.server.address() as { port: number }).port;
  setMailerForTests({ host: '127.0.0.1', port });
  return {
    mails,
    close: () =>
      new Promise<void>((resolve) => {
        setMailerForTests(null);
        server.close(() => resolve());
      }),
  };
}
