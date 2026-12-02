import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { formatAmount, toDateOnly } from '@quittance/shared';
import type { SessionClaims } from '../auth/auth.service';
import { Session, SessionGuard } from '../auth/session.guard';
import { PrismaService } from '../prisma/prisma.service';

export interface DashboardDto {
  counts: Record<string, number>;
  outstanding: { asset: string; amount: string; invoices: number }[];
  overdue: number;
  unmatchedPayments: number;
}

@Controller('dashboard')
@UseGuards(SessionGuard)
export class DashboardController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async summary(@Session() session: SessionClaims): Promise<DashboardDto> {
    const ownerId = session.userId;
    const [byStatus, payable, unmatchedPayments] = await Promise.all([
      this.prisma.invoice.groupBy({ by: ['status'], where: { ownerId }, _count: { _all: true } }),
      this.prisma.invoice.findMany({
        where: { ownerId, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
        select: { assetCode: true, total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.payment.count({ where: { ownerId, matchStatus: 'UNMATCHED' } }),
    ]);
    const outstanding = new Map<string, { amount: bigint; invoices: number }>();
    const today = toDateOnly(new Date());
    let overdue = 0;
    for (const invoice of payable) {
      const entry = outstanding.get(invoice.assetCode) ?? { amount: 0n, invoices: 0 };
      entry.amount += invoice.total - invoice.amountPaid;
      entry.invoices += 1;
      outstanding.set(invoice.assetCode, entry);
      if (toDateOnly(invoice.dueDate) < today) overdue += 1;
    }
    return {
      counts: Object.fromEntries(byStatus.map((row) => [row.status, row._count._all])),
      outstanding: [...outstanding.entries()].map(([asset, entry]) => ({
        asset,
        amount: formatAmount(entry.amount),
        invoices: entry.invoices,
      })),
      overdue,
      unmatchedPayments,
    };
  }
}
