'use client';

import { type CanonicalInvoiceInput, invoiceContentHash, parseAmount } from '@quittance/shared';
import { SOROBAN_RPC_URL } from './config';
import type { PublicInvoice } from './types';

export type Verification =
  | { state: 'verified'; detail: string }
  | { state: 'hash-only'; detail: string }
  | { state: 'mismatch'; detail: string }
  | { state: 'error'; detail: string };

/** Rebuilds the canonical invoice from what the page displays. */
export function canonicalFromPublic(invoice: PublicInvoice): CanonicalInvoiceInput {
  if (!invoice.reference || !invoice.number || !invoice.issueDate) {
    throw new Error('invoice is not issued');
  }
  return {
    issuer: invoice.issuer,
    payee: invoice.payeeAccount,
    fromName: invoice.fromName,
    number: invoice.number,
    reference: invoice.reference,
    asset: invoice.asset,
    billTo: invoice.billTo,
    items: invoice.items.map((item) => ({
      description: item.description,
      quantityMilli: item.quantityMilli,
      unitPrice: parseAmount(item.unitPrice),
      amount: parseAmount(item.amount),
    })),
    subtotal: parseAmount(invoice.subtotal),
    discount: parseAmount(invoice.discount),
    taxBps: invoice.taxBps,
    taxAmount: parseAmount(invoice.taxAmount),
    total: parseAmount(invoice.total),
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    notes: invoice.notes,
  };
}

/**
 * Recomputes the invoice hash in the browser and, for anchored invoices, reads the contract
 * storage directly from Soroban RPC (not through the Quittance API).
 */
export async function verifyInvoice(invoice: PublicInvoice): Promise<Verification> {
  try {
    const hash = await invoiceContentHash(canonicalFromPublic(invoice));
    if (hash !== invoice.contentHash) {
      return {
        state: 'mismatch',
        detail:
          'The invoice shown here does not match the fingerprint recorded when it was issued.',
      };
    }
    if (!invoice.contract) {
      return {
        state: 'hash-only',
        detail: 'Fingerprint matches the issued invoice. It is not anchored on-chain.',
      };
    }
    const { Address, rpc, scValToNative, xdr } = await import('@stellar/stellar-sdk');
    const server = new rpc.Server(SOROBAN_RPC_URL);
    const key = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol('Invoice'),
      new Address(invoice.issuer).toScVal(),
      xdr.ScVal.scvBytes(
        Uint8Array.from(hash.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16)),
      ),
    ]);
    const entry = await server.getContractData(
      invoice.contract.contractId,
      key,
      rpc.Durability.Persistent,
    );
    if (entry.val.type !== 'contractData') throw new Error('unexpected ledger entry');
    const onChain = scValToNative(entry.val.contractData.val) as {
      payee: string;
      token: string;
      amount: bigint;
    };
    const matches =
      onChain.payee === invoice.payeeAccount &&
      onChain.token === invoice.contract.tokenContractId &&
      BigInt(onChain.amount) === parseAmount(invoice.total);
    return matches
      ? {
          state: 'verified',
          detail: 'Verified on Stellar: payee, amount and asset match the anchored invoice.',
        }
      : {
          state: 'mismatch',
          detail:
            'The on-chain record does not match this invoice. Do not pay; contact the sender.',
        };
  } catch (error) {
    return {
      state: 'error',
      detail: `Could not verify: ${error instanceof Error ? error.message : 'unknown error'}`,
    };
  }
}
