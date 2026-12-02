import { Body, Controller, HttpCode, Inject, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { authChallengeRequestSchema, authTokenRequestSchema } from '@quittance/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { ENV, type Env } from '../config/env';
import { AuthService, SESSION_COOKIE, SESSION_TTL_SECONDS } from './auth.service';
import { SessionGuard } from './session.guard';

@Controller('auth')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Step 1: returns a SEP-10 challenge transaction for the wallet to sign. */
  @Post('challenge')
  @HttpCode(200)
  challenge(
    @Body(new ZodPipe(authChallengeRequestSchema))
    body: z.output<typeof authChallengeRequestSchema>,
  ) {
    return this.auth.createChallenge(body.account);
  }

  /** Step 2: verifies the signed challenge and sets an httpOnly session cookie. */
  @Post('token')
  @HttpCode(200)
  async token(
    @Body(new ZodPipe(authTokenRequestSchema)) body: z.output<typeof authTokenRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, userId } = await this.auth.verifyChallenge(body.transaction);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_SECONDS * 1000,
    });
    return { userId };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}
