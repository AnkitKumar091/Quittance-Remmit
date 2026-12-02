import { Inject, Injectable, Logger } from '@nestjs/common';
import { isUniqueViolation } from '../common/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { HorizonClient } from './horizon.client';

/** Persisted resume points for the ingesters, so no payment is skipped across restarts. */
@Injectable()
export class IngestCursorService {
  private readonly logger = new Logger(IngestCursorService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(HorizonClient) private readonly horizon: HorizonClient,
  ) {}

  static horizonKey(account: string): string {
    return `horizon:${account}`;
  }

  static sorobanKey(contractId: string): string {
    return `soroban:${contractId}`;
  }

  async get(id: string): Promise<string | null> {
    const row = await this.prisma.ingestCursor.findUnique({ where: { id } });
    return row?.cursor ?? null;
  }

  async set(id: string, cursor: string): Promise<void> {
    await this.prisma.ingestCursor.upsert({
      where: { id },
      create: { id, cursor },
      update: { cursor },
    });
  }

  /**
   * Starts tracking an account from its newest payment so history from before sign-up is not
   * imported. Never throws: if Horizon is unreachable, the ingester retries on its next run.
   */
  async ensureHorizonCursor(account: string): Promise<string | null> {
    const id = IngestCursorService.horizonKey(account);
    const existing = await this.get(id);
    if (existing !== null) return existing;
    try {
      const cursor = await this.horizon.latestPagingToken(account);
      await this.prisma.ingestCursor.create({ data: { id, cursor } });
      return cursor;
    } catch (error) {
      if (isUniqueViolation(error)) return this.get(id);
      this.logger.warn(`could not initialise cursor for ${account}: ${(error as Error).message}`);
      return null;
    }
  }
}
