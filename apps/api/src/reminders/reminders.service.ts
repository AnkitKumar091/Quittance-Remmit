import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatAmount, toDateOnly } from '@quittance/shared';
import { ENV, type Env, publicWebUrl } from '../config/env';
import type { Invoice, ReminderKind } from '../generated/prisma/client';
import { remainingOf } from '../invoices/invoice.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { MAILER, type MailMessage, type Mailer } from './mailer.service';

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 50;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LEAD: Record<ReminderKind, (due: string) => string> = {
  BEFORE_DUE: (due) => `is due on ${due}`,
  ON_DUE: () => 'is due today',
  OVERDUE: (due) => `was due on ${due} and is now overdue`,
};

/** Builds the reminder email for an issued invoice. Exported for tests. */
export function buildReminderEmail(
  invoice: Pick<
    Invoice,
    | 'number'
    | 'reference'
    | 'total'
    | 'amountPaid'
    | 'assetCode'
    | 'dueDate'
    | 'fromName'
    | 'billToEmail'
    | 'billToName'
  >,
  kind: ReminderKind,
  webUrl: string,
): MailMessage {
  const due = toDateOnly(invoice.dueDate);
  const amount = `${formatAmount(remainingOf(invoice))} ${invoice.assetCode}`;
  const sender = invoice.fromName ?? 'your contractor';
  const link = `${webUrl}/pay/${invoice.reference}`;
  const greeting = invoice.billToName ? `Hi ${invoice.billToName},` : 'Hello,';
  const sentence = `Invoice ${invoice.number} from ${sender} for ${amount} ${LEAD[kind](due)}.`;
  const text = `${greeting}\n\n${sentence}\n\nPay or download it here: ${link}\n\nPayment reference (memo): ${invoice.reference}\n`;
  const html =
    `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(sentence)}</p>` +
    `<p><a href="${escapeHtml(link)}">View and pay invoice ${escapeHtml(invoice.number ?? '')}</a></p>` +
    `<p>Payment reference (memo): <code>${escapeHtml(invoice.reference ?? '')}</code></p>`;
  return {
    to: invoice.billToEmail ?? '',
    subject: `${kind === 'OVERDUE' ? 'Overdue: ' : 'Reminder: '}invoice ${invoice.number} from ${sender}`,
    text,
    html,
  };
}

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /** Sends due reminders. Each row is claimed before sending so it goes out at most once. */
  async runOnce(now = new Date()): Promise<{ sent: number; skipped: number; failed: number }> {
    const result = { sent: 0, skipped: 0, failed: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      const due = await this.prisma.reminder.findMany({
        where: { sentAt: null, attempts: { lt: MAX_ATTEMPTS }, scheduledFor: { lte: now } },
        include: { invoice: true },
        orderBy: { scheduledFor: 'asc' },
        take: BATCH_SIZE,
      });
      for (const reminder of due) {
        const claimed = await this.prisma.reminder.updateMany({
          where: { id: reminder.id, sentAt: null },
          data: { sentAt: now },
        });
        if (claimed.count !== 1) continue;
        const { invoice } = reminder;
        const payable = invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID';
        if (!payable || !invoice.billToEmail) {
          await this.prisma.reminder.update({
            where: { id: reminder.id },
            data: { error: `skipped: ${!payable ? `invoice is ${invoice.status}` : 'no email'}` },
          });
          result.skipped += 1;
          continue;
        }
        try {
          await this.mailer.send(
            buildReminderEmail(invoice, reminder.kind, publicWebUrl(this.env)),
          );
          await this.prisma.invoiceEvent.create({
            data: {
              invoiceId: invoice.id,
              type: 'REMINDER_SENT',
              actor: 'system',
              data: { kind: reminder.kind, to: invoice.billToEmail },
            },
          });
          result.sent += 1;
        } catch (error) {
          const message = (error as Error).message;
          this.logger.warn(`reminder ${reminder.id} failed: ${message}`);
          await this.prisma.reminder.update({
            where: { id: reminder.id },
            data: { sentAt: null, attempts: { increment: 1 }, error: message.slice(0, 500) },
          });
          result.failed += 1;
        }
      }
    } finally {
      this.running = false;
    }
    return result;
  }
}
