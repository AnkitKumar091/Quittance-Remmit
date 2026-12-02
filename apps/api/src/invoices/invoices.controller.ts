import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  type InvoiceDraft,
  anchorConfirmSchema,
  invoiceDraftSchema,
  invoiceListQuerySchema,
} from '@quittance/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import type { SessionClaims } from '../auth/auth.service';
import { Session, SessionGuard } from '../auth/session.guard';
import { ZodPipe } from '../common/zod.pipe';
import { ENV, type Env, publicWebUrl } from '../config/env';
import { type PaymentDto, toPaymentDto } from '../payments/payment.mapper';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { AnchorService } from './anchor.service';
import { type InvoiceDto, toInvoiceDto } from './invoice.mapper';
import { InvoicesService } from './invoices.service';

export interface InvoiceEventDto {
  id: string;
  type: string;
  actor: string;
  data: unknown;
  createdAt: string;
}

@Controller('invoices')
@UseGuards(SessionGuard)
export class InvoicesController {
  constructor(
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(AnchorService) private readonly anchor: AnchorService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  async list(
    @Session() session: SessionClaims,
    @Query(new ZodPipe(invoiceListQuerySchema)) query: z.output<typeof invoiceListQuerySchema>,
  ): Promise<InvoiceDto[]> {
    return (await this.invoices.list(session.userId, query.status)).map(toInvoiceDto);
  }

  @Post()
  async create(
    @Session() session: SessionClaims,
    @Body(new ZodPipe(invoiceDraftSchema)) body: InvoiceDraft,
  ): Promise<InvoiceDto> {
    return toInvoiceDto(await this.invoices.createDraft(session.userId, body));
  }

  @Get(':id')
  async get(@Session() session: SessionClaims, @Param('id') id: string): Promise<InvoiceDto> {
    return toInvoiceDto(await this.invoices.get(session.userId, id));
  }

  @Patch(':id')
  async update(
    @Session() session: SessionClaims,
    @Param('id') id: string,
    @Body(new ZodPipe(invoiceDraftSchema)) body: InvoiceDraft,
  ): Promise<InvoiceDto> {
    return toInvoiceDto(await this.invoices.updateDraft(session.userId, id, body));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Session() session: SessionClaims, @Param('id') id: string): Promise<void> {
    await this.invoices.deleteDraft(session.userId, id);
  }

  @Post(':id/issue')
  @HttpCode(200)
  async issue(@Session() session: SessionClaims, @Param('id') id: string): Promise<InvoiceDto> {
    return toInvoiceDto(await this.invoices.issue(session.userId, id));
  }

  @Post(':id/void')
  @HttpCode(200)
  async void(@Session() session: SessionClaims, @Param('id') id: string): Promise<InvoiceDto> {
    return toInvoiceDto(await this.invoices.void(session.userId, id, session.account));
  }

  @Get(':id/payments')
  async payments(
    @Session() session: SessionClaims,
    @Param('id') id: string,
  ): Promise<PaymentDto[]> {
    await this.invoices.get(session.userId, id);
    const payments = await this.prisma.payment.findMany({
      where: { invoiceId: id },
      orderBy: { closedAt: 'asc' },
    });
    return payments.map(toPaymentDto);
  }

  @Get(':id/events')
  async events(
    @Session() session: SessionClaims,
    @Param('id') id: string,
  ): Promise<InvoiceEventDto[]> {
    await this.invoices.get(session.userId, id);
    const events = await this.prisma.invoiceEvent.findMany({
      where: { invoiceId: id },
      orderBy: { createdAt: 'asc' },
    });
    return events.map((event) => ({
      id: event.id,
      type: event.type,
      actor: event.actor,
      data: event.data,
      createdAt: event.createdAt.toISOString(),
    }));
  }

  @Get(':id/pdf')
  async downloadPdf(
    @Session() session: SessionClaims,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    const invoice = toInvoiceDto(await this.invoices.get(session.userId, id));
    const payUrl = invoice.reference ? `${publicWebUrl(this.env)}/pay/${invoice.reference}` : null;
    const buffer = await this.pdf.render(invoice, { payUrl });
    res
      .status(200)
      .setHeader('content-type', 'application/pdf')
      .setHeader('content-disposition', `attachment; filename="${invoice.number ?? 'draft'}.pdf"`)
      .send(buffer);
  }

  @Post(':id/anchor/prepare')
  @HttpCode(200)
  prepareAnchor(@Session() session: SessionClaims, @Param('id') id: string) {
    return this.anchor.prepare(session.userId, id);
  }

  @Post(':id/anchor/confirm')
  @HttpCode(200)
  async confirmAnchor(
    @Session() session: SessionClaims,
    @Param('id') id: string,
    @Body(new ZodPipe(anchorConfirmSchema)) body: z.output<typeof anchorConfirmSchema>,
  ): Promise<InvoiceDto> {
    return toInvoiceDto(await this.anchor.confirm(session.userId, id, body.transaction));
  }
}
