import {
  BadRequestException,
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  FeeBumpTransaction,
  type Transaction,
  TransactionBuilder,
  scValToNative,
} from '@stellar/stellar-sdk';
import { toHex } from '@quittance/shared';
import { PrismaService } from '../prisma/prisma.service';
import {
  prepareContractCall,
  scAddress,
  scBytes32,
  scI128,
  sendAndConfirm,
  singleContractCall,
} from '../stellar/soroban';
import { StellarService } from '../stellar/stellar.service';
import type { InvoiceWithItems } from './invoice.mapper';
import { InvoicesService } from './invoices.service';

/**
 * Registers an issued invoice in the settlement contract. The API builds and simulates the
 * transaction; the freelancer signs it in their wallet; the API submits it and then reads the
 * contract state back before marking the invoice as anchored (the client is never trusted).
 */
@Injectable()
export class AnchorService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
  ) {}

  async prepare(
    ownerId: string,
    id: string,
  ): Promise<{ transaction: string; networkPassphrase: string }> {
    const { invoice, issuer, contractId, hash } = await this.anchorable(ownerId, id);
    let tx: Transaction;
    try {
      tx = await prepareContractCall(
        this.stellar.rpc,
        this.stellar.networkPassphrase,
        issuer,
        contractId,
        'create_invoice',
        [
          scAddress(issuer),
          scBytes32(hash),
          scAddress(invoice.payeeAccount),
          scAddress(
            this.stellar.tokenContractId({ code: invoice.assetCode, issuer: invoice.assetIssuer }),
          ),
          scI128(invoice.total),
        ],
      );
    } catch (error) {
      throw new BadRequestException(
        `could not prepare anchor transaction: ${(error as Error).message}`,
      );
    }
    return { transaction: tx.toXDR(), networkPassphrase: this.stellar.networkPassphrase };
  }

  async confirm(ownerId: string, id: string, signedXdr: string): Promise<InvoiceWithItems> {
    const { invoice, issuer, contractId, hash } = await this.anchorable(ownerId, id);
    const tx = this.parse(signedXdr);
    const call = singleContractCall(tx);
    const idArg = call?.args[1];
    const matches =
      tx.source === issuer &&
      call?.contractId === contractId &&
      call.functionName === 'create_invoice' &&
      idArg !== undefined &&
      toHex(scValToNative(idArg) as Uint8Array) === hash;
    if (!matches) {
      throw new BadRequestException('transaction is not the anchor transaction for this invoice');
    }
    let txHash: string;
    try {
      txHash = await sendAndConfirm(this.stellar.rpc, tx);
    } catch (error) {
      throw new BadGatewayException(`anchor transaction failed: ${(error as Error).message}`);
    }
    const onChain = await this.stellar.readOnChainInvoice(issuer, hash);
    const token = this.stellar.tokenContractId({
      code: invoice.assetCode,
      issuer: invoice.assetIssuer,
    });
    if (
      !onChain ||
      onChain.payee !== invoice.payeeAccount ||
      onChain.token !== token ||
      onChain.amount !== invoice.total
    ) {
      throw new BadGatewayException('on-chain invoice does not match; not marking as anchored');
    }
    await this.prisma.invoice.update({
      where: { id },
      data: {
        anchoredAt: new Date(),
        anchorTxHash: txHash,
        events: { create: { type: 'ANCHORED', actor: issuer, data: { txHash } } },
      },
    });
    return this.invoices.get(ownerId, id);
  }

  private parse(signedXdr: string): Transaction {
    let parsed: Transaction | FeeBumpTransaction;
    try {
      parsed = TransactionBuilder.fromXDR(signedXdr, this.stellar.networkPassphrase);
    } catch {
      throw new BadRequestException('transaction is not valid XDR for this network');
    }
    if (parsed instanceof FeeBumpTransaction) {
      throw new BadRequestException('fee-bump transactions are not accepted');
    }
    return parsed;
  }

  private async anchorable(ownerId: string, id: string) {
    const contractId = this.stellar.settlementContractId;
    if (!contractId) {
      throw new ConflictException('on-chain settlement is not configured on this server');
    }
    const invoice = await this.invoices.get(ownerId, id);
    if (invoice.anchoredAt) throw new ConflictException('invoice is already anchored');
    if (invoice.status !== 'OPEN' || invoice.amountPaid > 0n || !invoice.contentHash) {
      throw new ConflictException('only issued invoices without payments can be anchored');
    }
    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    return { invoice, issuer: owner.account, contractId, hash: toHex(invoice.contentHash) };
  }
}
