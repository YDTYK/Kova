import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  KOVA_AGREEMENT_ESCROW_ARTIFACT,
  TAPE_OUT_POLICY_CIRCUIT_ARTIFACT,
} from '../src/contracts/kovaArtifacts.ts';

const privateKeyRaw = process.env.XLAYER_DEPLOYER_PRIVATE_KEY?.trim();
if (!privateKeyRaw) {
  console.error(
    'Missing XLAYER_DEPLOYER_PRIVATE_KEY. Export an X Layer Testnet OKB-funded private key (0x...) and re-run.'
  );
  process.exit(1);
}

const privateKey = privateKeyRaw.startsWith('0x') ? privateKeyRaw : `0x${privateKeyRaw}`;
const rpcUrl = process.env.VITE_XLAYER_RPC_URL?.trim() || 'https://testrpc.xlayer.tech/terigon';

const xLayerTestnet = defineChain({
  id: 1952,
  name: 'X Layer Testnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: [rpcUrl] },
  },
  blockExplorers: {
    default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer-test' },
  },
  testnet: true,
});

async function main() {
  const account = privateKeyToAccount(privateKey);
  const publicClient = createPublicClient({ chain: xLayerTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({
    account,
    chain: xLayerTestnet,
    transport: http(rpcUrl),
  });

  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Deployer: ${account.address}`);
  console.log(`Chain ID: ${await publicClient.getChainId()} | Balance: ${balance} wei`);
  if (balance === 0n) {
    console.error('Deployer account has 0 OKB on X Layer Testnet. Fund via OKX faucet first.');
    process.exit(1);
  }

  console.log('1/2 Deploying TapeOutPolicyCircuit (TAP-02)...');
  const policyTx = await walletClient.deployContract({
    abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
    bytecode: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.bytecode,
  });
  const policyReceipt = await publicClient.waitForTransactionReceipt({ hash: policyTx });
  const policyAddress = policyReceipt.contractAddress;
  console.log(`TapeOutPolicyCircuit deployed at: ${policyAddress}`);
  console.log(`Tx: https://www.oklink.com/xlayer-test/tx/${policyTx}`);

  console.log('2/2 Deploying KovaAgreementEscrow...');
  const escrowTx = await walletClient.deployContract({
    abi: KOVA_AGREEMENT_ESCROW_ARTIFACT.abi,
    bytecode: KOVA_AGREEMENT_ESCROW_ARTIFACT.bytecode,
    args: [policyAddress, 1n],
  });
  const escrowReceipt = await publicClient.waitForTransactionReceipt({ hash: escrowTx });
  const escrowAddress = escrowReceipt.contractAddress;
  console.log(`KovaAgreementEscrow deployed at: ${escrowAddress}`);
  console.log(`Tx: https://www.oklink.com/xlayer-test/tx/${escrowTx}`);

  const deploymentRecord = {
    network: 'xlayer-testnet',
    chainId: 1952,
    rpcUrl,
    deployedAt: new Date().toISOString(),
    deployer: account.address,
    contracts: {
      TapeOutPolicyCircuit: {
        address: policyAddress,
        txHash: policyTx,
        defaultCircuitId: 1,
      },
      KovaAgreementEscrow: {
        address: escrowAddress,
        txHash: escrowTx,
      },
    },
  };

  fs.writeFileSync(
    path.join(process.cwd(), 'contracts', 'deployment.xlayer-testnet.json'),
    JSON.stringify(deploymentRecord, null, 2),
    'utf8'
  );

  console.log('\nAdd these variables to .env:');
  console.log(`VITE_XLAYER_CHAIN_ID="1952"`);
  console.log(`VITE_XLAYER_RPC_URL="${rpcUrl}"`);
  console.log(`VITE_TAPEOUT_POLICY_ADDRESS="${policyAddress}"`);
  console.log(`VITE_KOVA_ESCROW_ADDRESS="${escrowAddress}"`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
