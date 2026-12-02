import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { AmountError, InvoiceError } from '@quittance/shared';
import type { Response } from 'express';

/** Business-rule violations from @quittance/shared become 400 responses. */
@Catch(InvoiceError, AmountError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(error: InvoiceError | AmountError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(400)
      .json({ statusCode: 400, error: 'Bad Request', message: error.message });
  }
}
