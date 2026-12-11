import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends account emails (verification, password reset, security alerts).
 * Production needs an SMTP server: self-hosted (e.g. Postfix) or a provider.
 * Without one, messages go to the log and the in-memory dev outbox.
 */
export class Mailer {
  private transport: Transporter | null;
  readonly outbox: (MailMessage & { at: string })[] = [];

  constructor(
    smtpUrl: string | undefined,
    private readonly from: string,
    private readonly log: (msg: string) => void,
  ) {
    this.transport = smtpUrl ? nodemailer.createTransport(smtpUrl) : null;
  }

  get configured() {
    return this.transport !== null;
  }

  async send(msg: MailMessage): Promise<void> {
    if (!this.transport) {
      this.outbox.push({ ...msg, at: new Date().toISOString() });
      if (this.outbox.length > 200) this.outbox.shift();
      this.log(`[mail:dev] to=${msg.to} subject="${msg.subject}"`);
      return;
    }
    await this.transport.sendMail({ from: this.from, to: msg.to, subject: msg.subject, text: msg.text });
  }
}
