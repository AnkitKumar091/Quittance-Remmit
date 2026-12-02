import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV, type Env } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/**
 * SMTP mailer. Without SMTP_URL (local development) messages are rendered by nodemailer's JSON
 * transport and logged instead of sent, so reminder flows can be exercised without a mail server.
 */
@Injectable()
export class SmtpMailer implements Mailer {
  private readonly logger = new Logger(SmtpMailer.name);
  private readonly transport: Transporter;
  private readonly dryRun: boolean;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.dryRun = !env.SMTP_URL;
    this.transport = env.SMTP_URL
      ? createTransport(env.SMTP_URL)
      : createTransport({ jsonTransport: true });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.env.MAIL_FROM, ...message });
    if (this.dryRun) {
      this.logger.log(`(SMTP_URL unset, not sent) to=${message.to} subject="${message.subject}"`);
    }
  }
}
