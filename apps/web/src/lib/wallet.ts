'use client';

import {
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from '@stellar/freighter-api';
import { TESTNET_PASSPHRASE } from '@quittance/shared';

export class WalletError extends Error {
  override readonly name = 'WalletError';
}

function fail(error: { message?: string } | string | undefined, fallback: string): never {
  const message = typeof error === 'string' ? error : error?.message;
  throw new WalletError(message || fallback);
}

/** Asks Freighter for access and returns the selected account. Requires the testnet network. */
export async function connectWallet(): Promise<string> {
  const connection = await isConnected();
  if (!connection.isConnected) {
    throw new WalletError(
      'Freighter is not installed. Get it at freighter.app, then reload this page.',
    );
  }
  const access = await requestAccess();
  if (access.error || !access.address) fail(access.error, 'Wallet access was denied');
  const network = await getNetworkDetails();
  if (!network.error && network.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new WalletError('Switch Freighter to the Stellar Testnet and try again.');
  }
  return access.address;
}

/** Signs a transaction XDR with the connected Freighter account. */
export async function signWithWallet(
  xdr: string,
  address: string,
  networkPassphrase: string,
): Promise<string> {
  const result = await signTransaction(xdr, { networkPassphrase, address });
  if (result.error || !result.signedTxXdr) fail(result.error, 'Signing was cancelled');
  return result.signedTxXdr;
}

export function shortAccount(account: string): string {
  return `${account.slice(0, 4)}…${account.slice(-4)}`;
}
