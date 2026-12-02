import {
  Address,
  BASE_FEE,
  Contract,
  type Transaction,
  TransactionBuilder,
  nativeToScVal,
  type rpc,
  xdr,
} from '@stellar/stellar-sdk';

export interface ContractCall {
  contractId: string;
  functionName: string;
  args: xdr.ScVal[];
}

/**
 * The text memo of a transaction as a string, or null. Decoded transactions expose text memos
 * as raw bytes, so `String(value)` would yield "81,69,…" rather than the memo.
 */
export function textMemo(tx: Transaction): string | null {
  if (tx.memo.type !== 'text') return null;
  const value: unknown = tx.memo.value;
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return new TextDecoder().decode(value);
  return null;
}

/** Extracts the single contract invocation of a transaction, or null if it is anything else. */
export function singleContractCall(tx: Transaction): ContractCall | null {
  if (tx.operations.length !== 1) return null;
  const op = tx.operations[0];
  if (!op || op.type !== 'invokeHostFunction') return null;
  const fn = op.func;
  if (fn.type !== 'hostFunctionTypeInvokeContract') return null;
  const call = fn.invokeContract;
  return {
    contractId: Address.fromScAddress(call.contractAddress).toString(),
    functionName: call.functionName.toString(),
    args: call.args,
  };
}

export const scAddress = (account: string): xdr.ScVal => new Address(account).toScVal();
export const scBytes32 = (hex: string): xdr.ScVal => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
export const scI128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' });

/** Builds and simulates a contract call with `source` as the transaction source account. */
export async function prepareContractCall(
  server: rpc.Server,
  networkPassphrase: string,
  source: string,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Transaction> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(300)
    .build();
  return server.prepareTransaction(tx);
}

/** Sends a signed Soroban transaction and waits for it to land. Returns its hash. */
export async function sendAndConfirm(server: rpc.Server, tx: Transaction): Promise<string> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`transaction rejected (${sent.status})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== 'SUCCESS') {
    throw new Error(`transaction ${final.status.toLowerCase()}`);
  }
  return sent.hash;
}
