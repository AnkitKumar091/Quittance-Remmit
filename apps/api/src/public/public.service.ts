import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  FeeBumpTransaction,
  Memo,
  Operation,
  type Transaction,
  TransactionBuilder,
  scValToNative,
} from '@stellar/stellar-sdk';
import {
  type PaymentRail,
  buildPayUri,
  checkReference,
  formatAmount,
  toHex,
} from '@quittance/shared';
import { HorizonIngesterService } from '../ingest/horizon-ingester.service';
import { SorobanIngesterService } from '../ingest/soroban-ingester.service';
import {
  type InvoiceDto,
  type InvoiceWithItems,
  remainingOf,
  toInvoiceDto,
} from '../invoices/invoice.mapper';
import { PrismaService } from '../prisma/prisma.service';
import {
  prepareContractCall,
  scAddress,
  scBytes32,
  scI128,
  sendAndConfirm,
  singleContractCall,
  textMemo,
} from '../stellar/soroban';
import { StellarService } from '../stellar/stellar.service';

export type PublicInvoiceDto = Omit<
  InvoiceDto,
  'id' | 'clientId' | 'billToEmail' | 'createdAt' | 'updatedAt'
> & {
  issuer: string;
  payUri: string | null;
  networkPassphrase: string;
  contract: { contractId: string; tokenContractId: string } | null;
  payments: { amount: string; closedAt: string; txHash: string; source: string }[];
};

const PAYABLE = new Set(['OPEN', 'PARTIALLY_PAID']);

/** Everything the public pay page needs. No authentication: the reference is the capability. */
@Injectable()
export class PublicService {
  private readonly logger = new Logger(PublicService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(HorizonIngesterService) private readonly horizonIngester: HorizonIngesterService,
    @Inject(SorobanIngesterService) private readonly sorobanIngester: SorobanIngesterService,
  ) {}

  async findByReference(input: string): Promise<InvoiceWithItems & { owner: { account: string } }> {
    const check = checkReference(input);
    if (!check.ok) throw new NotFoundException('invoice not found');
    const invoice = await this.prisma.invoice.findUnique({
      where: { reference: check.reference },
      include: { lineItems: true, owner: { select: { account: true } } },
    });
    if (!invoice || invoice.status === 'DRAFT') throw new NotFoundException('invoice not found');
    return invoice;
  }

  async view(reference: string): Promise<PublicInvoiceDto> {
    const invoice = await this.findByReference(reference);
    const {
      id: _id,
      clientId: _c,
      billToEmail: _e,
      createdAt: _ca,
      updatedAt: _ua,
      ...dto
    } = toInvoiceDto(invoice);
    const remaining = remainingOf(invoice);
    const asset = { code: invoice.assetCode, issuer: invoice.assetIssuer };
    const payments = await this.prisma.payment.findMany({
      where: { invoiceId: invoice.id, matchStatus: { in: ['MATCHED', 'MANUAL'] } },
      orderBy: { closedAt: 'asc' },
    });
    const contractId = this.stellar.settlementContractId;
    return {
      ...dto,
      issuer: invoice.owner.account,
      networkPassphrase: this.stellar.networkPassphrase,
      payUri:
        PAYABLE.has(invoice.status) && remaining > 0n && invoice.reference
          ? buildPayUri({
              destination: invoice.payeeAccount,
              amount: remaining,
              asset,
              memo: invoice.reference,
              networkPassphrase: this.stellar.networkPassphrase,
              message: `Invoice ${invoice.number}${invoice.fromName ? ` from ${invoice.fromName}` : ''}`,
            })
          : null,
      contract:
        invoice.anchoredAt && contractId
          ? { contractId, tokenContractId: this.stellar.tokenContractId(asset) }
          : null,
      payments: payments.map((payment) => ({
        amount: formatAmount(payment.amount),
        closedAt: payment.closedAt.toISOString(),
        txHash: payment.txHash,
        source: payment.source,
      })),
    };
  }

  /** Builds an unsigned payment transaction for the payer's wallet to sign. */
  async buildPaymentTx(
    reference: string,
    payer: string,
    rail: PaymentRail,
    requested?: bigint,
  ): Promise<{ transaction: string; networkPassphrase: string; amount: string }> {
    if (!this.stellar.isAccountId(payer))
      throw new BadRequestException('payer is not a valid account');
    const invoice = await this.findByReference(reference);
    if (!PAYABLE.has(invoice.status)) throw new ConflictException(`invoice is ${invoice.status}`);
    if (payer === invoice.payeeAccount)
      throw new BadRequestException('payer and payee are the same account');
    const remaining = remainingOf(invoice);
    const amount = requested ?? remaining;
    if (amount <= 0n || amount > remaining) {
      throw new BadRequestException(
        `amount must be between 0.0000001 and ${formatAmount(remaining)}`,
      );
    }
    const tx =
      rail === 'classic'
        ? await this.classicTx(invoice, payer, amount)
        : await this.contractTx(invoice, payer, amount);
    return {
      transaction: tx.toXDR(),
      networkPassphrase: this.stellar.networkPassphrase,
      amount: formatAmount(amount),
    };
  }

  /** Validates that a signed transaction pays this invoice, submits it, and reconciles at once. */
  async submit(reference: string, rail: PaymentRail, signedXdr: string): Promise<{ hash: string }> {
    const invoice = await this.findByReference(reference);
    const tx = this.parse(signedXdr);
    if (rail === 'classic') {
      this.assertClassicPayment(tx, invoice);
      let hash: string;
      try {
        hash = (await this.stellar.horizon.submitTransaction(tx)).hash;
      } catch (error) {
        throw new BadRequestException(`payment failed: ${horizonErrorCodes(error)}`);
      }
      await this.horizonIngester
        .ingestAccount(invoice.payeeAccount)
        .catch((error: unknown) => this.logger.warn(`post-submit ingest failed: ${String(error)}`));
      return { hash };
    }
    this.assertContractPayment(tx, invoice);
    let hash: string;
    try {
      hash = await sendAndConfirm(this.stellar.rpc, tx);
    } catch (error) {
      throw new BadGatewayException(`payment failed: ${(error as Error).message}`);
    }
    await this.sorobanIngester.runOnce();
    return { hash };
  }

  private async classicTx(
    invoice: InvoiceWithItems,
    payer: string,
    amount: bigint,
  ): Promise<Transaction> {
    const asset = { code: invoice.assetCode, issuer: invoice.assetIssuer };
    const [payerAccount, payeeAccount] = await Promise.all([
      this.stellar.horizon.loadAccount(payer).catch(() => null),
      this.stellar.horizon.loadAccount(invoice.payeeAccount).catch(() => null),
    ]);
    if (!payerAccount)
      throw new BadRequestException('your account is not funded on the Stellar test network');
    if (!payeeAccount)
      throw new ConflictException('the payee account does not exist on the network yet');
    if (asset.issuer) {
      const trusts = (account: typeof payerAccount) =>
        account.balances.some(
          (b) =>
            'asset_code' in b &&
            b.asset_code === asset.code &&
            'asset_issuer' in b &&
            b.asset_issuer === asset.issuer,
        );
      if (!trusts(payerAccount))
        throw new BadRequestException(`add a ${asset.code} trustline to your account first`);
      if (!trusts(payeeAccount))
        throw new ConflictException(`the payee cannot receive ${asset.code} yet (no trustline)`);
    }
    const fee = await this.stellar.horizon.fetchBaseFee();
    return new TransactionBuilder(payerAccount, {
      fee: String(fee),
      networkPassphrase: this.stellar.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: invoice.payeeAccount,
          asset: this.stellar.toAsset(asset),
          amount: formatAmount(amount),
        }),
      )
      .addMemo(Memo.text(invoice.reference ?? ''))
      .setTimeout(300)
      .build();
  }

  private async contractTx(
    invoice: InvoiceWithItems & { owner: { account: string } },
    payer: string,
    amount: bigint,
  ): Promise<Transaction> {
    const contractId = this.stellar.settlementContractId;
    if (!invoice.anchoredAt || !invoice.contentHash || !contractId) {
      throw new ConflictException('this invoice is not anchored on-chain');
    }
    const hash = toHex(invoice.contentHash);
    const onChain = await this.stellar.readOnChainInvoice(invoice.owner.account, hash);
    if (!onChain || onChain.status !== 'Open')
      throw new ConflictException('on-chain invoice is not open');
    if (amount > onChain.amount - onChain.paid) {
      throw new BadRequestException(
        `at most ${formatAmount(onChain.amount - onChain.paid)} can be paid on-chain`,
      );
    }
    try {
      return await prepareContractCall(
        this.stellar.rpc,
        this.stellar.networkPassphrase,
        payer,
        contractId,
        'pay',
        [scAddress(payer), scAddress(invoice.owner.account), scBytes32(hash), scI128(amount)],
      );
    } catch (error) {
      throw new BadRequestException(`could not prepare payment: ${(error as Error).message}`);
    }
  }

  private parse(signedXdr: string): Transaction {
    let parsed: Transaction | FeeBumpTransaction;
    try {
      parsed = TransactionBuilder.fromXDR(signedXdr, this.stellar.networkPassphrase);
    } catch {
      throw new BadRequestException('transaction is not valid XDR for this network');
    }
    if (parsed instanceof FeeBumpTransaction)
      throw new BadRequestException('fee-bump transactions are not accepted');
    return parsed;
  }

  /** Only relays a single payment of the right asset to this invoice's payee, with its memo. */
  private assertClassicPayment(tx: Transaction, invoice: InvoiceWithItems): void {
    const op = tx.operations[0];
    const memo = textMemo(tx);
    const asset = this.stellar.toAsset({ code: invoice.assetCode, issuer: invoice.assetIssuer });
    const ok =
      tx.operations.length === 1 &&
      op?.type === 'payment' &&
      op.destination === invoice.payeeAccount &&
      op.asset.equals(asset) &&
      memo === invoice.reference;
    if (!ok) throw new BadRequestException('transaction is not a payment for this invoice');
  }

  private assertContractPayment(tx: Transaction, invoice: InvoiceWithItems): void {
    const call = singleContractCall(tx);
    const idArg = call?.args[2];
    const ok =
      call !== null &&
      call.contractId === this.stellar.settlementContractId &&
      call.functionName === 'pay' &&
      idArg !== undefined &&
      invoice.contentHash !== null &&
      toHex(scValToNative(idArg) as Uint8Array) === toHex(invoice.contentHash);
    if (!ok)
      throw new BadRequestException('transaction is not a contract payment for this invoice');
  }
}

/** Extracts Horizon's result codes from a failed submission for a useful error message. */
export function horizonErrorCodes(error: unknown): string {
  const codes = (error as { response?: { data?: { extras?: { result_codes?: unknown } } } })
    ?.response?.data?.extras?.result_codes;
  if (codes) return JSON.stringify(codes);
  return error instanceof Error ? error.message : 'unknown error';
}
