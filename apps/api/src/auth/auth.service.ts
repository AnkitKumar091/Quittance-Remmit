import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import { toHex } from '@quittance/shared';
import { SignJWT, jwtVerify } from 'jose';
import { ENV, type Env } from '../config/env';
import { IngestCursorService } from '../stellar/ingest-cursor.service';
import { PrismaService } from '../prisma/prisma.service';
import { StellarService } from '../stellar/stellar.service';

export const SESSION_COOKIE = 'quittance_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const CHALLENGE_TTL_SECONDS = 300;

export interface SessionClaims {
  userId: string;
  account: string;
}

/**
 * Wallet sign-in following SEP-10: the server signs a challenge transaction with a key that
 * holds no funds, the wallet co-signs it, and the server verifies both signatures. Each
 * challenge is single-use (its hash is stored as a nonce) and expires after five minutes.
 */
@Injectable()
export class AuthService {
  private readonly secret: Uint8Array;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(IngestCursorService) private readonly cursors: IngestCursorService,
  ) {
    this.secret = new TextEncoder().encode(env.JWT_SECRET);
  }

  async createChallenge(
    account: string,
  ): Promise<{ transaction: string; networkPassphrase: string }> {
    if (!this.stellar.isAccountId(account)) {
      throw new BadRequestException('account is not a valid Stellar public key');
    }
    const transaction = WebAuth.buildChallengeTx(
      this.stellar.authKeypair,
      account,
      this.env.HOME_DOMAIN,
      CHALLENGE_TTL_SECONDS,
      this.stellar.networkPassphrase,
      this.env.HOME_DOMAIN,
    );
    const hash = toHex(
      TransactionBuilder.fromXDR(transaction, this.stellar.networkPassphrase).hash(),
    );
    await this.prisma.authNonce.create({
      data: {
        id: hash,
        account,
        expiresAt: new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000),
      },
    });
    // Opportunistic cleanup keeps the table bounded.
    await this.prisma.authNonce.deleteMany({
      where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    });
    return { transaction, networkPassphrase: this.stellar.networkPassphrase };
  }

  /** Verifies a signed challenge and returns a session token for the signing account. */
  async verifyChallenge(signedTransaction: string): Promise<{ token: string; userId: string }> {
    const serverAccount = this.stellar.authKeypair.publicKey();
    let account: string;
    let hash: string;
    try {
      const challenge = WebAuth.readChallengeTx(
        signedTransaction,
        serverAccount,
        this.stellar.networkPassphrase,
        this.env.HOME_DOMAIN,
        this.env.HOME_DOMAIN,
      );
      account = challenge.clientAccountID;
      WebAuth.verifyChallengeTxSigners(
        signedTransaction,
        serverAccount,
        this.stellar.networkPassphrase,
        [account],
        this.env.HOME_DOMAIN,
        this.env.HOME_DOMAIN,
      );
      hash = toHex(challenge.tx.hash());
    } catch (error) {
      throw new UnauthorizedException(
        `invalid sign-in challenge: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }

    const now = new Date();
    const claimed = await this.prisma.authNonce.updateMany({
      where: { id: hash, account, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) {
      throw new UnauthorizedException('sign-in challenge expired or already used');
    }

    const user = await this.prisma.user.upsert({
      where: { account },
      create: { account, payoutAccount: account },
      update: {},
    });
    await this.cursors.ensureHorizonCursor(user.payoutAccount);

    const token = await new SignJWT({ acc: account })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
      .sign(this.secret);
    return { token, userId: user.id };
  }

  async verifySession(token: string): Promise<SessionClaims> {
    try {
      const { payload } = await jwtVerify(token, this.secret, { algorithms: ['HS256'] });
      if (typeof payload.sub !== 'string' || typeof payload.acc !== 'string') {
        throw new Error('malformed claims');
      }
      return { userId: payload.sub, account: payload.acc };
    } catch {
      throw new UnauthorizedException('session is invalid or expired');
    }
  }
}
