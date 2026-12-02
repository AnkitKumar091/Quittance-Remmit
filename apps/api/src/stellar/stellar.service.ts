import { Inject, Injectable } from '@nestjs/common';
import {
  Address,
  Asset,
  Horizon,
  Keypair,
  StrKey,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { type AssetCode, type AssetRef, TESTNET_PASSPHRASE, assetFor } from '@quittance/shared';
import { ENV, type Env } from '../config/env';

/** On-chain state of an anchored invoice, read straight from contract storage. */
export interface OnChainInvoice {
  payee: string;
  token: string;
  amount: bigint;
  paid: bigint;
  status: 'Open' | 'Paid' | 'Voided';
}

const STATUS_NAMES = ['Open', 'Paid', 'Voided'] as const;

@Injectable()
export class StellarService {
  readonly networkPassphrase = TESTNET_PASSPHRASE;
  readonly horizon: Horizon.Server;
  readonly rpc: rpc.Server;
  readonly authKeypair: Keypair;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.horizon = new Horizon.Server(env.HORIZON_URL, {
      allowHttp: env.HORIZON_URL.startsWith('http://'),
    });
    this.rpc = new rpc.Server(env.SOROBAN_RPC_URL, {
      allowHttp: env.SOROBAN_RPC_URL.startsWith('http://'),
    });
    this.authKeypair = Keypair.fromSecret(env.AUTH_SIGNING_SECRET);
  }

  get settlementContractId(): string | undefined {
    return this.env.SETTLEMENT_CONTRACT_ID;
  }

  assetRef(code: AssetCode): AssetRef {
    return assetFor(code, this.env.USDC_ISSUER);
  }

  toAsset(ref: AssetRef): Asset {
    return ref.issuer ? new Asset(ref.code, ref.issuer) : Asset.native();
  }

  /** Contract id of the Stellar Asset Contract wrapping a classic asset. */
  tokenContractId(ref: AssetRef): string {
    return this.toAsset(ref).contractId(this.networkPassphrase);
  }

  isAccountId(value: string): boolean {
    return StrKey.isValidEd25519PublicKey(value);
  }

  /** ScVal storage key of `DataKey::Invoice(issuer, id)` in the settlement contract. */
  invoiceStorageKey(issuer: string, contentHashHex: string): xdr.ScVal {
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol('Invoice'),
      new Address(issuer).toScVal(),
      xdr.ScVal.scvBytes(Buffer.from(contentHashHex, 'hex')),
    ]);
  }

  /** Reads an anchored invoice from contract storage, or null if it is not registered. */
  async readOnChainInvoice(issuer: string, contentHashHex: string): Promise<OnChainInvoice | null> {
    const contractId = this.settlementContractId;
    if (!contractId) return null;
    let entry: rpc.Api.LedgerEntryResult;
    try {
      entry = await this.rpc.getContractData(
        contractId,
        this.invoiceStorageKey(issuer, contentHashHex),
        rpc.Durability.Persistent,
      );
    } catch (error) {
      if (error instanceof Error && /not found/i.test(error.message)) return null;
      throw error;
    }
    if (entry.val.type !== 'contractData') return null;
    const value = scValToNative(entry.val.contractData.val) as {
      payee: string;
      token: string;
      amount: bigint;
      paid: bigint;
      status: number;
    };
    return {
      payee: value.payee,
      token: value.token,
      amount: BigInt(value.amount),
      paid: BigInt(value.paid),
      status: STATUS_NAMES[value.status] ?? 'Open',
    };
  }
}
