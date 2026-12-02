import { Body, Controller, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { paymentTxRequestSchema, submitTxRequestSchema } from '@quittance/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { ENV, type Env, publicWebUrl } from '../config/env';
import { toInvoiceDto } from '../invoices/invoice.mapper';
import { PdfService } from '../pdf/pdf.service';
import { type PublicInvoiceDto, PublicService } from './public.service';

/** Unauthenticated endpoints behind the pay link. Rate-limited per IP. */
@Controller('public/invoices')
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class PublicController {
  constructor(
    @Inject(PublicService) private readonly publicService: PublicService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get(':reference')
  view(@Param('reference') reference: string): Promise<PublicInvoiceDto> {
    return this.publicService.view(reference);
  }

  @Get(':reference/pdf')
  async downloadPdf(@Param('reference') reference: string, @Res() res: Response): Promise<void> {
    const invoice = toInvoiceDto(await this.publicService.findByReference(reference));
    const buffer = await this.pdf.render(invoice, {
      payUrl: `${publicWebUrl(this.env)}/pay/${invoice.reference}`,
    });
    res
      .status(200)
      .setHeader('content-type', 'application/pdf')
      .setHeader('content-disposition', `attachment; filename="${invoice.number}.pdf"`)
      .send(buffer);
  }

  @Post(':reference/payment-tx')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  paymentTx(
    @Param('reference') reference: string,
    @Body(new ZodPipe(paymentTxRequestSchema)) body: z.output<typeof paymentTxRequestSchema>,
  ) {
    return this.publicService.buildPaymentTx(reference, body.payer, body.rail, body.amount);
  }

  @Post(':reference/submit')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  submit(
    @Param('reference') reference: string,
    @Body(new ZodPipe(submitTxRequestSchema)) body: z.output<typeof submitTxRequestSchema>,
  ) {
    return this.publicService.submit(reference, body.rail, body.transaction);
  }
}
