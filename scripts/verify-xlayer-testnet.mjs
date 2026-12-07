import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createPublicClient, defineChain, http, isAddress } from 'viem';
import {
  KOVA_AGREEMENT_ESCROW_ARTIFACT,
  TAPE_OUT_FACTORY_ABI,
  TAPE_OUT_POLICY_CIRCUIT_ARTIFACT,
  TAPE_OUT_PROCESSOR_ABI,
} from '../src/contracts/kovaArtifacts.ts';
import {
  evaluateTap02Netlist,
  inspectXLayerMainnetTapeOut,
  KOVA_TAP02_POLICY_NETLIST_HEX,
  TAPEOUT_ECOSYSTEM_REFS,
} from '../src/services/tapeout.ts';

function parseEnvFile(filepath) {
  const raw = fs.existsSync(filepath) ? fs.readFileSync(filepath, 'utf8') : '';
  const map = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const idx = trimmed.indexOf('=');
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (val) map[key] = val;
  }
  return map;
}

function loadEnv() {
  const exampleEnv = parseEnvFile('.env.example');
  const dotEnv = parseEnvFile('.env');
  const fromDotEnvOrProcess = Boolean(
    (process.env.VITE_TAPEOUT_POLICY_ADDRESS || dotEnv.VITE_TAPEOUT_POLICY_ADDRESS) &&
      (process.env.VITE_KOVA_ESCROW_ADDRESS || dotEnv.VITE_KOVA_ESCROW_ADDRESS)
  );
  return {
    merged: {
      ...exampleEnv,
      ...dotEnv,
      ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => Boolean(v))),
    },
    addressSource: fromDotEnvOrProcess ? 'env' : 'env_example_default',
  };
}

async function main() {
  const { merged: env, addressSource } = loadEnv();
  const rpcUrl = env.VITE_XLAYER_RPC_URL || 'https://testrpc.xlayer.tech/terigon';
  const policyAddr = env.VITE_TAPEOUT_POLICY_ADDRESS;
  const escrowAddr = env.VITE_KOVA_ESCROW_ADDRESS;

  assert.ok(policyAddr && isAddress(policyAddr), 'Missing valid VITE_TAPEOUT_POLICY_ADDRESS');
  assert.ok(escrowAddr && isAddress(escrowAddr), 'Missing valid VITE_KOVA_ESCROW_ADDRESS');

  const xLayerTestnet = defineChain({
    id: 1952,
    name: 'X Layer Testnet',
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

  const client = createPublicClient({ chain: xLayerTestnet, transport: http(rpcUrl) });
  const chainId = await client.getChainId();
  assert.equal(chainId, 1952, 'Expected X Layer Testnet chainId 1952');

  const blockNumber = await client.getBlockNumber();
  const [policyCode, escrowCode] = await Promise.all([
    client.getBytecode({ address: policyAddr }),
    client.getBytecode({ address: escrowAddr }),
  ]);
  assert.ok(policyCode && policyCode.length > 2, 'No deployed bytecode at VITE_TAPEOUT_POLICY_ADDRESS');
  assert.ok(escrowCode && escrowCode.length > 2, 'No deployed bytecode at VITE_KOVA_ESCROW_ADDRESS');

  const [nextId, circuitInfo, netlistHex] = await Promise.all([
    client.readContract({
      address: policyAddr,
      abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
      functionName: 'nextId',
    }),
    client.readContract({
      address: policyAddr,
      abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
      functionName: 'circuitInfo',
      args: [1n],
    }),
    client.readContract({
      address: policyAddr,
      abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
      functionName: 'netlist',
      args: [1n],
    }),
  ]);

  assert.ok(nextId >= 2n, 'Expected Circuit #1 registered on TapeOutPolicyCircuit');
  assert.deepEqual(circuitInfo, [4, 1, 0, 6], 'Expected 4-in/1-out/0-state/6-NAND circuitInfo');
  assert.equal(netlistHex.toLowerCase(), KOVA_TAP02_POLICY_NETLIST_HEX.toLowerCase());

  // Evaluate all 16 input vectors directly on deployed X Layer Testnet Chain 1952 contract
  const evalResults = await Promise.all(
    Array.from({ length: 16 }, async (_, mask) => {
      const inp = `0x${mask.toString(16).padStart(2, '0')}`;
      const out = await client.readContract({
        address: policyAddr,
        abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
        functionName: 'eval',
        args: [1n, inp],
      });
      const expected = mask === 0x0f ? '0x01' : '0x00';
      assert.equal(out, expected, `Chain 1952 eval mismatch for ${inp}: got ${out}, expected ${expected}`);
      return { input: inp, output: out };
    })
  );

  const [defaultProcessor, defaultCircuitId, escrowBalance] = await Promise.all([
    client.readContract({
      address: escrowAddr,
      abi: KOVA_AGREEMENT_ESCROW_ARTIFACT.abi,
      functionName: 'defaultPolicyProcessor',
    }),
    client.readContract({
      address: escrowAddr,
      abi: KOVA_AGREEMENT_ESCROW_ARTIFACT.abi,
      functionName: 'defaultPolicyCircuitId',
    }),
    client.getBalance({ address: escrowAddr }),
  ]);

  assert.equal(defaultProcessor.toLowerCase(), policyAddr.toLowerCase());
  assert.equal(defaultCircuitId, 1n);

  // Confirm official Mainnet TapeKit contracts are absent on Testnet 1952
  const officialTestnetBytecodes = await Promise.all([
    client.getBytecode({ address: TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.processorFactory }),
    client.getBytecode({ address: TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.containerOpener }),
    client.getBytecode({ address: TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.siteRegistry }),
  ]);
  const officialPresentOnTestnet = officialTestnetBytecodes.some((c) => Boolean(c && c.length > 2));

  // Verify live official TapeOut Mainnet (196) ProcessorFactory & CPU #0 TAP-02 semantic compatibility
  const xLayerMainnet = defineChain({
    id: 196,
    name: 'X Layer',
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: { default: { http: [TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.rpcUrl] } },
  });
  const mainnetClient = createPublicClient({
    chain: xLayerMainnet,
    transport: http(TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.rpcUrl),
  });
  const mainnetSnap = await inspectXLayerMainnetTapeOut(0, 1);
  const mainnetCpu = mainnetSnap.cpuAddress;
  const [mainnetIsCpu, mainnetNetlist, mainnetEvals] = await Promise.all([
    mainnetClient.readContract({
      address: TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.processorFactory,
      abi: TAPE_OUT_FACTORY_ABI,
      functionName: 'isCPU',
      args: [mainnetCpu],
    }),
    mainnetClient.readContract({
      address: mainnetCpu,
      abi: TAPE_OUT_PROCESSOR_ABI,
      functionName: 'netlist',
      args: [1n],
    }),
    Promise.all(
      ['0x00', '0x01', '0x02', '0x03'].map((inp) =>
        mainnetClient.readContract({
          address: mainnetCpu,
          abi: TAPE_OUT_PROCESSOR_ABI,
          functionName: 'eval',
          args: [1n, inp],
        })
      )
    ),
  ]);
  assert.equal(mainnetIsCpu, true, 'Expected Mainnet CPU #0 isCPU == true');
  const expectedLocalFromMainnetNetlist = ['0x00', '0x01', '0x02', '0x03'].map((inp) =>
    evaluateTap02Netlist(
      mainnetNetlist,
      mainnetSnap.sampleCircuitInfo.nIn,
      mainnetSnap.sampleCircuitInfo.nOut,
      inp
    )
  );
  assert.deepEqual(mainnetEvals, expectedLocalFromMainnetNetlist);

  console.log(
    JSON.stringify(
      {
        chainId,
        addressSource,
        blockNumber: blockNumber.toString(),
        policyContract: {
          address: policyAddr,
          type: 'custom_tap02_testnet_evaluator',
          bytecodeBytes: (policyCode.length - 2) / 2,
          nextId: nextId.toString(),
          circuitInfo,
          truthTableVerified16of16: evalResults.length === 16,
          passingVector: '0x0f -> 0x01',
        },
        escrowContract: {
          address: escrowAddr,
          bytecodeBytes: (escrowCode.length - 2) / 2,
          defaultPolicyProcessor: defaultProcessor,
          defaultPolicyCircuitId: defaultCircuitId.toString(),
          vaultBalanceWei: escrowBalance.toString(),
        },
        officialTapeKitFactoryOnTestnet1952: officialPresentOnTestnet
          ? 'present'
          : 'absent (custom TAP-02 Testnet evaluator active)',
        officialMainnet196Verification: {
          processorFactory: mainnetSnap.processorFactory,
          cpuCount: mainnetSnap.cpuCount,
          cpu0: mainnetSnap.cpuAddress,
          nextCircuitId: mainnetSnap.nextCircuitId,
          circuit1Info: mainnetSnap.sampleCircuitInfo,
          dewebName: mainnetSnap.dewebName,
          tap02SemanticMatchVerified: true,
        },
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
