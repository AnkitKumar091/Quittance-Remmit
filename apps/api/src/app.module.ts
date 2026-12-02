import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { rpc } from '@stellar/stellar-sdk';
import { AuthModule } from './auth/auth.module';
import { ClientsController } from './clients/clients.controller';
import { DomainErrorFilter } from './common/domain-error.filter';
import { ConfigModule } from './config/config.module';
import { ENV, type Env } from './config/env';
import { DashboardController } from './dashboard/dashboard.controller';
import { FxModule } from './fx/fx.module';
import { HealthModule } from './health/health.module';
import { HorizonIngesterService } from './ingest/horizon-ingester.service';
import { IngestScheduler } from './ingest/ingest.scheduler';
import { EVENT_SOURCE, SorobanIngesterService } from './ingest/soroban-ingester.service';
import { AnchorService } from './invoices/anchor.service';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { PaymentsController } from './payments/payments.controller';
import { ReconciliationService } from './payments/reconciliation.service';
import { PdfService } from './pdf/pdf.service';
import { PrismaModule } from './prisma/prisma.module';
import { PublicController } from './public/public.controller';
import { PublicService } from './public/public.service';
import { MAILER, SmtpMailer } from './reminders/mailer.service';
import { RemindersService } from './reminders/reminders.service';
import { StellarModule } from './stellar/stellar.module';
import { StellarService } from './stellar/stellar.service';
import { UsersController } from './users/users.controller';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    StellarModule,
    FxModule,
    AuthModule,
    HealthModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        throttlers: [{ ttl: 60_000, limit: 300 }],
        skipIf: () => !env.RATE_LIMIT_ENABLED,
      }),
    }),
  ],
  controllers: [
    UsersController,
    ClientsController,
    InvoicesController,
    PaymentsController,
    PublicController,
    DashboardController,
  ],
  providers: [
    InvoicesService,
    AnchorService,
    ReconciliationService,
    PublicService,
    PdfService,
    RemindersService,
    HorizonIngesterService,
    SorobanIngesterService,
    IngestScheduler,
    { provide: MAILER, useClass: SmtpMailer },
    {
      provide: EVENT_SOURCE,
      inject: [StellarService],
      useFactory: (stellar: StellarService): rpc.Server => stellar.rpc,
    },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: DomainErrorFilter },
  ],
})
export class AppModule {}
