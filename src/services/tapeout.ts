import { createPublicClient, defineChain, http, type Address, type Hex } from 'viem';
import {
  TAPE_OUT_FACTORY_ABI,
  TAPE_OUT_OPENER_ABI,
  TAPE_OUT_PROCESSOR_ABI,
} from '../contracts/kovaArtifacts';

/**
 * Official TapeOut Ecosystem References (Verified from TapeOutProtocol/TAPs & TapeKit)
 * -------------------------------------------------------------------------------------
 * - TAP-02: Circuit Netlist Format & Evaluation Semantics (0x00 NAND, 0x01 LATCH, 0x02 REF)
 * - TAP-10: DeWEB Access & TapeSend Messaging Layers (chainId 196 X Layer, area code 2)
 * - TAP-12: Sealed Commitments & Verdicts over TapeSend
 * - TapeKit: Open-source on-chain website kernel (ProcessorFactory -> ContainerOpener -> SiteRegistry)
 * - TapeCode: AI text-to-app deployment targeting TapeOut DeWEB containers
 * - FabX: Community NAND/LATCH circuit miner operating on X Layer
 */
export const TAPEOUT_ECOSYSTEM_REFS = {
  specs: {
    tap02: 'https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md',
    tap10: 'https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md',
    tap12: 'https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-12.md',
    tapekit: 'https://github.com/TapeOutProtocol/TapeKit',
  },
  xlayerMainnet: {
    chainId: 196,
    areaCode: 2,
    shortName: 'xlayer',
    rpcUrl: 'https://rpc.xlayer.tech',
    processorFactory: '0x1f09DAeFA827f02CBb40967cc91b259763760761' as Address,
    circuitImplementation: '0x977f217887E085D298Cb3819cDAD5A0ee35F29B2' as Address,
    containerOpener: '0x536adD8F30f03b69f6fbF29d425A816A0dC50106' as Address,
    siteRegistry: '0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6' as Address,
    domainBinding: '0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9' as Address,
    deWebHubProxy: '0xe61A9C7213a6Aa616C246a2B569e555B417b25ee' as Address,
    deWebHubV3Impl: '0xdCC57797089eBD9f26e686379A4323f353a3F9C6' as Address,
  },
} as const;

export const KOVA_POLICY_NETLIST_GATES = [
  { bit: 0, signal: 2, name: 'agreementActive', description: 'Agreement registered and active on X Layer' },
  { bit: 1, signal: 3, name: 'escrowFunded', description: 'Available escrow covers milestone payout' },
  { bit: 2, signal: 4, name: 'deliverableApproved', description: 'Deliverable hash recorded & approved by client' },
  { bit: 3, signal: 5, name: 'disputeFree', description: 'Zero active disputes locking milestone escrow' },
] as const;

/**
 * Exact 42-byte TAP-02 NAND netlist matching TapeOutPolicyCircuit.sol Circuit #1:
 *   sig 6  = NAND(2, 3)   -> !(in0 & in1)
 *   sig 7  = NAND(6, 6)   -> in0 & in1
 *   sig 8  = NAND(4, 5)   -> !(in2 & in3)
 *   sig 9  = NAND(8, 8)   -> in2 & in3
 *   sig 10 = NAND(7, 9)   -> !((in0 & in1) & (in2 & in3))
 *   sig 11 = NAND(10, 10) -> in0 & in1 & in2 & in3
 */
export const KOVA_TAP02_POLICY_NETLIST_HEX: Hex =
  '0x00000002000003000000060000060000000400000500000008000008000000070000090000000a00000a';

export interface DecodedTap02Gate {
  opcode: 'NAND' | 'LATCH';
  a: number;
  b?: number;
}

export function packPolicyBitsLSB(bits: {
  agreementActive: boolean;
  escrowFunded: boolean;
  deliverableApproved: boolean;
  disputeFree: boolean;
}): Hex {
  let mask = 0;
  if (bits.agreementActive) mask |= 0x01;
  if (bits.escrowFunded) mask |= 0x02;
  if (bits.deliverableApproved) mask |= 0x04;
  if (bits.disputeFree) mask |= 0x08;
  return `0x${mask.toString(16).padStart(2, '0')}` as Hex;
}

export function decodeTap02Netlist(netlistHex: Hex, nIn: number, nOut: number): DecodedTap02Gate[] {
  const clean = netlistHex.startsWith('0x') ? netlistHex.slice(2) : netlistHex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid TAP-02 netlist hex encoding');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }

  const gates: DecodedTap02Gate[] = [];
  let cursor = 0;
  let totalSignals = 2 + nIn;

  const readU24 = (off: number) => (bytes[off] << 16) | (bytes[off + 1] << 8) | bytes[off + 2];

  while (cursor < bytes.length) {
    const opcode = bytes[cursor];
    if (opcode === 0x00) {
      if (cursor + 7 > bytes.length) throw new Error('Truncated TAP-02 NAND record');
      const a = readU24(cursor + 1);
      const b = readU24(cursor + 4);
      if (a >= totalSignals || b >= totalSignals) throw new Error('NAND: future signal');
      gates.push({ opcode: 'NAND', a, b });
      totalSignals += 1;
      cursor += 7;
    } else if (opcode === 0x01) {
      if (cursor + 4 > bytes.length) throw new Error('Truncated TAP-02 LATCH record');
      const d = readU24(cursor + 1);
      gates.push({ opcode: 'LATCH', a: d });
      totalSignals += 1;
      cursor += 4;
    } else {
      throw new Error(`Unsupported TAP-02 opcode: 0x${opcode.toString(16)}`);
    }
  }

  if (nOut < 1 || 2 + nIn + nOut > totalSignals) {
    throw new Error('TAP-02 netlist has too few signals for declared outputs');
  }

  return gates;
}

export function evaluateTap02Netlist(
  netlistHex: Hex,
  nIn: number,
  nOut: number,
  packedInputsHex: Hex
): Hex {
  const gates = decodeTap02Netlist(netlistHex, nIn, nOut);
  const inputClean = packedInputsHex.startsWith('0x') ? packedInputsHex.slice(2) : packedInputsHex;
  const inputBytes = new Uint8Array(inputClean.length / 2);
  for (let i = 0; i < inputBytes.length; i += 1) {
    inputBytes[i] = parseInt(inputClean.slice(i * 2, i * 2 + 2), 16);
  }

  const signals: boolean[] = [false, true];
  for (let i = 0; i < nIn; i += 1) {
    const byteIdx = Math.floor(i / 8);
    const bitVal = byteIdx < inputBytes.length ? ((inputBytes[byteIdx] >> (i % 8)) & 1) === 1 : false;
    signals.push(bitVal);
  }

  for (const gate of gates) {
    if (gate.opcode === 'LATCH') {
      throw new Error('has latch: use step');
    }
    const aVal = signals[gate.a];
    const bVal = signals[gate.b!];
    signals.push(!(aVal && bVal));
  }

  const outBytes = new Uint8Array(Math.ceil(nOut / 8));
  const outStart = signals.length - nOut;
  for (let o = 0; o < nOut; o += 1) {
    if (signals[outStart + o]) {
      outBytes[Math.floor(o / 8)] |= 1 << (o % 8);
    }
  }

  return (
    '0x' +
    Array.from(outBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  ) as Hex;
}

export interface TapeOutMainnetSnapshot {
  chainId: 196;
  processorFactory: Address;
  cpuCount: number;
  cpuIndex: number;
  cpuAddress: Address;
  nextCircuitId: number;
  sampleCircuitId: number;
  sampleCircuitInfo?: {
    nIn: number;
    nOut: number;
    nState: number;
    gateCount: number;
  };
  sampleContainerAddress?: Address;
  dewebName: string;
}

const xlayerMainnetChain = defineChain({
  id: 196,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: [TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.rpcUrl] },
  },
});

export async function inspectXLayerMainnetTapeOut(
  cpuIndex = 0,
  sampleCircuitId = 1
): Promise<TapeOutMainnetSnapshot> {
  const client = createPublicClient({
    chain: xlayerMainnetChain,
    transport: http(TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.rpcUrl),
  });

  const factory = TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.processorFactory;
  const opener = TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.containerOpener;

  const count = await client.readContract({
    address: factory,
    abi: TAPE_OUT_FACTORY_ABI,
    functionName: 'cpuCount',
  });

  const safeCpuIdx = count > BigInt(cpuIndex) ? BigInt(cpuIndex) : 0n;
  const cpuAddress = await client.readContract({
    address: factory,
    abi: TAPE_OUT_FACTORY_ABI,
    functionName: 'cpuAt',
    args: [safeCpuIdx],
  });

  const nextId = await client.readContract({
    address: cpuAddress,
    abi: TAPE_OUT_PROCESSOR_ABI,
    functionName: 'nextId',
  });

  let sampleCircuitInfo: TapeOutMainnetSnapshot['sampleCircuitInfo'];
  let sampleContainerAddress: Address | undefined;

  if (nextId > BigInt(sampleCircuitId)) {
    const [nIn, nOut, nState, gateCount] = await client.readContract({
      address: cpuAddress,
      abi: TAPE_OUT_PROCESSOR_ABI,
      functionName: 'circuitInfo',
      args: [BigInt(sampleCircuitId)],
    });
    sampleCircuitInfo = {
      nIn: Number(nIn),
      nOut: Number(nOut),
      nState: Number(nState),
      gateCount: Number(gateCount),
    };
    sampleContainerAddress = await client.readContract({
      address: opener,
      abi: TAPE_OUT_OPENER_ABI,
      functionName: 'accountOf',
      args: [cpuAddress, BigInt(sampleCircuitId)],
    });
  }

  return {
    chainId: 196,
    processorFactory: factory,
    cpuCount: Number(count),
    cpuIndex: Number(safeCpuIdx),
    cpuAddress,
    nextCircuitId: Number(nextId),
    sampleCircuitId,
    sampleCircuitInfo,
    sampleContainerAddress,
    dewebName: `${sampleCircuitId}.${Number(safeCpuIdx)}.${TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.areaCode}.tape`,
  };
}

export interface TapeOutPolicyArchitecture {
  integrationStage: 'active_tap02';
  standardRef: string;
  testnetEvaluatorMode: string;
  mainnetEcosystemNote: string;
  evaluationRole: string;
  requiredPreconditions: readonly string[];
}

export const tapeOutArchitectureSpec: TapeOutPolicyArchitecture = {
  integrationStage: 'active_tap02',
  standardRef: 'TAP-02 (NAND Netlist VM) + TAP-10 (X Layer DeWEB)',
  testnetEvaluatorMode:
    'Custom TAP-02-compatible Solidity evaluator (TapeOutPolicyCircuit, Circuit #1) deployed on X Layer Testnet (Chain 1952).',
  mainnetEcosystemNote:
    'Official TapeOut/TapeKit ProcessorFactory (0x1f09...761) is deployed on X Layer Mainnet (Chain 196) and absent on Testnet (1952).',
  evaluationRole:
    'KovaAgreementEscrow.releaseMilestonePayment enforces ITapeOutProcessor.eval(policyCircuitId, packedInputs) == 0x01 on-chain before releasing milestone funds.',
  requiredPreconditions: [
    'Agreement hash registered on KovaAgreementEscrow (X Layer Testnet)',
    'Escrow funded to cover target milestone allocation',
    'Deliverable SHA-256 verification hash submitted and approved by client',
    'No active dispute freeze on agreement or target milestone',
  ],
};
