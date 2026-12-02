import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { RemindersService } from '../reminders/reminders.service';
import { HorizonIngesterService } from './horizon-ingester.service';
import { SorobanIngesterService } from './soroban-ingester.service';

const REMINDER_INTERVAL_MS = 60_000;

/** Runs the background jobs on fixed intervals. Every job is idempotent and skips overlaps. */
@Injectable()
export class IngestScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(IngestScheduler.name);
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(HorizonIngesterService) private readonly horizon: HorizonIngesterService,
    @Inject(SorobanIngesterService) private readonly soroban: SorobanIngesterService,
    @Inject(RemindersService) private readonly reminders: RemindersService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.INGEST_ENABLED) {
      this.every(this.env.INGEST_INTERVAL_MS, 'horizon', () => this.horizon.runOnce());
      this.every(this.env.INGEST_INTERVAL_MS, 'soroban', () => this.soroban.runOnce());
    }
    if (this.env.REMINDERS_ENABLED) {
      this.every(REMINDER_INTERVAL_MS, 'reminders', () => this.reminders.runOnce());
    }
  }

  onApplicationShutdown(): void {
    for (const timer of this.timers) clearInterval(timer);
  }

  private every(ms: number, name: string, job: () => Promise<unknown>): void {
    const run = () => {
      job().catch((error: unknown) => this.logger.error(`${name} job failed: ${String(error)}`));
    };
    const timer = setInterval(run, ms);
    timer.unref();
    this.timers.push(timer);
    run();
  }
}
