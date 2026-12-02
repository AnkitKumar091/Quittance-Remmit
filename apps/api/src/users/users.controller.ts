import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { type ProfileUpdate, profileUpdateSchema } from '@quittance/shared';
import { Session, SessionGuard } from '../auth/session.guard';
import type { SessionClaims } from '../auth/auth.service';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { IngestCursorService } from '../stellar/ingest-cursor.service';
import { StellarService } from '../stellar/stellar.service';

export interface ProfileDto {
  id: string;
  account: string;
  payoutAccount: string;
  displayName: string | null;
  businessName: string | null;
  fiatCurrency: string;
}

@Controller('me')
@UseGuards(SessionGuard)
export class UsersController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(IngestCursorService) private readonly cursors: IngestCursorService,
  ) {}

  @Get()
  async me(@Session() session: SessionClaims): Promise<ProfileDto> {
    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) throw new NotFoundException('user not found');
    return toProfile(user);
  }

  @Patch()
  async update(
    @Session() session: SessionClaims,
    @Body(new ZodPipe(profileUpdateSchema)) body: ProfileUpdate,
  ): Promise<ProfileDto> {
    if (body.payoutAccount && !this.stellar.isAccountId(body.payoutAccount)) {
      throw new BadRequestException('payoutAccount is not a valid Stellar public key');
    }
    const user = await this.prisma.user.update({
      where: { id: session.userId },
      data: {
        displayName: body.displayName,
        businessName: body.businessName,
        payoutAccount: body.payoutAccount,
        fiatCurrency: body.fiatCurrency,
      },
    });
    if (body.payoutAccount) {
      await this.cursors.ensureHorizonCursor(body.payoutAccount);
    }
    return toProfile(user);
  }
}

function toProfile(user: ProfileDto & Record<string, unknown>): ProfileDto {
  return {
    id: user.id,
    account: user.account,
    payoutAccount: user.payoutAccount,
    displayName: user.displayName,
    businessName: user.businessName,
    fiatCurrency: user.fiatCurrency,
  };
}
