import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { assignPaymentSchema } from '@quittance/shared';
import { z } from 'zod';
import type { SessionClaims } from '../auth/auth.service';
import { Session, SessionGuard } from '../auth/session.guard';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { type PaymentDto, toPaymentDto } from './payment.mapper';
import { ReconciliationService } from './reconciliation.service';

const listQuerySchema = z.object({
  status: z.enum(['MATCHED', 'MANUAL', 'UNMATCHED', 'DISMISSED']).optional(),
});
const INVOICE_REF = { select: { id: true, number: true, reference: true } } as const;
const MAX_PAYMENTS_PER_PAGE = 500;

@Controller('payments')
@UseGuards(SessionGuard)
export class PaymentsController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ReconciliationService) private readonly reconciliation: ReconciliationService,
  ) {}

  @Get()
  async list(
    @Session() session: SessionClaims,
    @Query(new ZodPipe(listQuerySchema)) query: z.output<typeof listQuerySchema>,
  ): Promise<PaymentDto[]> {
    const payments = await this.prisma.payment.findMany({
      where: { ownerId: session.userId, ...(query.status ? { matchStatus: query.status } : {}) },
      include: { invoice: INVOICE_REF, suggestedInvoice: INVOICE_REF },
      orderBy: { closedAt: 'desc' },
      take: MAX_PAYMENTS_PER_PAGE,
    });
    return payments.map(toPaymentDto);
  }

  @Post(':id/assign')
  @HttpCode(200)
  async assign(
    @Session() session: SessionClaims,
    @Param('id') id: string,
    @Body(new ZodPipe(assignPaymentSchema)) body: z.output<typeof assignPaymentSchema>,
  ): Promise<PaymentDto> {
    await this.reconciliation.assign(session.userId, id, body.invoiceId, session.account);
    return this.load(id);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  async dismiss(@Session() session: SessionClaims, @Param('id') id: string): Promise<PaymentDto> {
    await this.reconciliation.dismiss(session.userId, id);
    return this.load(id);
  }

  private async load(id: string): Promise<PaymentDto> {
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { id },
      include: { invoice: INVOICE_REF, suggestedInvoice: INVOICE_REF },
    });
    return toPaymentDto(payment);
  }
}
