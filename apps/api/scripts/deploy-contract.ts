/**
 * Deploys the invoice_settlement WASM to Stellar testnet using only Node (no Stellar CLI).
 *
 *   pnpm --filter @quittance/api exec tsx scripts/deploy-contract.ts <path/to/invoice_settlement.wasm>
 *
 * DEPLOYER_SECRET (optional): secret seed of a funded testnet account. Without it a throwaway
 * account is created and funded with Friendbot. Prints the contract id to put in
 * SETTLEMENT_CONTRACT_ID.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  type xdr,
} from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE } from '@quittance/shared';

const RPC_URL = process.env.SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';

async function submit(
  server: rpc.Server,
  deployer: Keypair,
  operation: xdr.Operation,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const account = await server.getAccount(deployer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(300)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(deployer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`transaction rejected: ${sent.status}`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (final.status !== 'SUCCESS') throw new Error(`transaction ${sent.hash} ${final.status}`);
  return final as rpc.Api.GetSuccessfulTransactionResponse;
}

async function main(): Promise<void> {
  const wasmPath = process.argv[2];
  if (!wasmPath) throw new Error('usage: deploy-contract.ts <path/to/invoice_settlement.wasm>');
  const wasm = readFileSync(wasmPath);
  const server = new rpc.Server(RPC_URL);

  let deployer: Keypair;
  if (process.env.DEPLOYER_SECRET) {
    deployer = Keypair.fromSecret(process.env.DEPLOYER_SECRET);
  } else {
    deployer = Keypair.random();
    console.log(`Funding throwaway deployer ${deployer.publicKey()} with Friendbot…`);
    const res = await fetch(`https://friendbot.stellar.org?addr=${deployer.publicKey()}`);
    if (!res.ok) throw new Error(`friendbot failed: ${res.status}`);
  }

  console.log(`Uploading ${wasm.length} bytes of WASM…`);
  await submit(server, deployer, Operation.uploadContractWasm({ wasm }));
  const wasmHash = createHash('sha256').update(wasm).digest();

  console.log('Creating contract instance…');
  const created = await submit(
    server,
    deployer,
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash,
      salt: randomBytes(32),
    }),
  );
  if (!created.returnValue) throw new Error('deployment returned no contract address');
  const contractId = Address.fromScVal(created.returnValue).toString();

  console.log(`\nDeployed invoice_settlement: ${contractId}`);
  console.log(`SETTLEMENT_CONTRACT_ID=${contractId}`);
  console.log(`https://stellar.expert/explorer/testnet/contract/${contractId}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `Deployed \`invoice_settlement\`: \`${contractId}\`\n`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(`Deployment failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
