import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  type Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE } from '@quittance/shared';
import { describe, expect, it } from 'vitest';
import { textMemo } from './soroban';

function build(memo: Memo): Transaction {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '1'), {
    fee: '100',
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: '1',
      }),
    )
    .addMemo(memo)
    .setTimeout(300)
    .build();
  // Round-trip through XDR, exactly like a signed transaction received from a wallet.
  return TransactionBuilder.fromXDR(tx.toXDR(), TESTNET_PASSPHRASE) as Transaction;
}

describe('textMemo', () => {
  it('decodes a text memo from a parsed transaction', () => {
    expect(textMemo(build(Memo.text('QEN0SNTKVKFE')))).toBe('QEN0SNTKVKFE');
  });

  it('returns null for non-text memos', () => {
    expect(textMemo(build(Memo.id('42')))).toBeNull();
    expect(textMemo(build(Memo.none()))).toBeNull();
  });
});
