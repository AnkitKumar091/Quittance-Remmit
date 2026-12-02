import { Global, Module } from '@nestjs/common';
import { HORIZON_FETCH, HorizonClient } from './horizon.client';
import { IngestCursorService } from './ingest-cursor.service';
import { StellarService } from './stellar.service';

@Global()
@Module({
  providers: [
    StellarService,
    HorizonClient,
    IngestCursorService,
    { provide: HORIZON_FETCH, useValue: globalThis.fetch.bind(globalThis) },
  ],
  exports: [StellarService, HorizonClient, IngestCursorService],
})
export class StellarModule {}
