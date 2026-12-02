import { Global, Module } from '@nestjs/common';
import { FX_FETCH, FxService } from './fx.service';

@Global()
@Module({
  providers: [FxService, { provide: FX_FETCH, useValue: globalThis.fetch.bind(globalThis) }],
  exports: [FxService],
})
export class FxModule {}
