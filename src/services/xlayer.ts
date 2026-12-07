import { createConfig, http } from 'wagmi';
import { injected, walletConnect } from 'wagmi/connectors';
import {
  decodeEventLog,
  defineChain,
  formatEther,
  isAddress,
  keccak256,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
} from 'viem';

export const XLAYER_TESTNET_CHAIN_ID = 1952;
export const XLAYER_MAINNET_CHAIN_ID = 196;

const testnetRpcUrl =
  (import.meta.env?.VITE_XLAYER_RPC_URL as string | undefined)?.trim() ||
  'https://testrpc.xlayer.tech/terigon';

export const xLayerTestnet = defineChain({
  id: XLAYER_TESTNET_CHAIN_ID,
  name: 'X Layer Testnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: {
      http: [testnetRpcUrl, 'https://xlayertestrpc.okx.com/terigon'],
    },
  },
  blockExplorers: {
    default: {
      name: 'OKLink X Layer Testnet',
      url: 'https://www.oklink.com/xlayer-test',
    },
    okx: {
      name: 'OKX Web3 Explorer',
      url: 'https://www.okx.com/web3/explorer/xlayer-test',
    },
  },
  testnet: true,
});

export const xLayerMainnet = defineChain({
  id: XLAYER_MAINNET_CHAIN_ID,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'],
    },
  },
  blockExplorers: {
    default: {
      name: 'OKLink X Layer',
      url: 'https://www.oklink.com/xlayer',
    },
  },
  testnet: false,
});

const walletConnectProjectId = (
  import.meta.env?.VITE_WALLETCONNECT_PROJECT_ID as string | undefined
)?.trim();

const metaMaskConnector = injected({ target: 'metaMask', shimDisconnect: true });

const okxWalletConnector = injected({
  shimDisconnect: true,
  target: () => ({
    id: 'okxWallet',
    name: 'OKX Wallet',
    provider: (win) => {
      if (!win) return undefined;
      const w = win as unknown as {
        okxwallet?: { request: (...args: unknown[]) => Promise<unknown> };
        ethereum?: { isOkxWallet?: boolean; request: (...args: unknown[]) => Promise<unknown> };
      };
      if (w.okxwallet) return w.okxwallet as never;
      if (w.ethereum?.isOkxWallet) return w.ethereum as never;
      return undefined;
    },
  }),
});

const browserInjectedConnector = injected({ shimDisconnect: true });

const connectors = walletConnectProjectId
  ? [
      metaMaskConnector,
      okxWalletConnector,
      browserInjectedConnector,
      walletConnect({
        projectId: walletConnectProjectId,
        metadata: {
          name: 'KOVA',
          description: 'KOVA Programmable Agreement & Escrow on X Layer',
          url: typeof window !== 'undefined' ? window.location.origin : 'https://kova.app',
          icons: [],
        },
      }),
    ]
  : [metaMaskConnector, okxWalletConnector, browserInjectedConnector];

export const wagmiConfig = createConfig({
  chains: [xLayerTestnet, xLayerMainnet],
  connectors,
  multiInjectedProviderDiscovery: true,
  transports: {
    [xLayerTestnet.id]: http(testnetRpcUrl),
    [xLayerMainnet.id]: http('https://rpc.xlayer.tech'),
  },
});

export interface ConnectorLike {
  id: string;
  uid: string;
  name: string;
  type?: string;
}

/**
 * Deduplicate connectors by normalized name, preferring EIP-6963 announced
 * providers (whose id contains a reverse-DNS dot such as "io.metamask" or
 * "com.okex.wallet") over legacy window.ethereum fallback connectors.
 */
export function dedupeAndOrderConnectors<T extends ConnectorLike>(list: readonly T[]): T[] {
  const byName = new Map<string, T>();
  for (const item of list) {
    const key = item.name.trim().toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, item);
      continue;
    }
    const itemIsEip6963 = item.id.includes('.');
    const existingIsEip6963 = existing.id.includes('.');
    if (itemIsEip6963 && !existingIsEip6963) {
      byName.set(key, item);
    }
  }
  const priority = (name: string): number => {
    const n = name.toLowerCase();
    if (n.includes('metamask')) return 0;
    if (n.includes('okx')) return 1;
    if (n.includes('walletconnect')) return 2;
    return 3;
  };
  return Array.from(byName.values()).sort((a, b) => priority(a.name) - priority(b.name));
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isMetaMaskPortError(err: unknown): boolean {
  const text =
    err instanceof Error
      ? `${err.message} ${err.stack ?? ''}`
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');
  return (
    text.includes('Failed to connect to MetaMask') ||
    text.includes('nkbihfbeogaeaoehlefnkodbefgpgknn')
  );
}

export function formatWalletConnectionError(err: unknown, embeddedInIframe = isEmbeddedIframe()): string {
  if (isMetaMaskPortError(err)) {
    return embeddedInIframe
      ? 'MetaMask could not connect inside this embedded preview iframe. Open KOVA in a new browser tab, unlock MetaMask, and retry (or select OKX Wallet).'
      : 'MetaMask failed to respond. Unlock or refresh the MetaMask extension, reload this page, and retry.';
  }
  const msg = err instanceof Error ? err.message : String(err ?? 'Wallet connection failed.');
  if (msg.includes('User rejected') || msg.includes('UserRejectedRequestError') || msg.includes('4001')) {
    return 'Connection or network switch request was rejected in your wallet.';
  }
  if (msg.includes('Provider not found') || msg.includes('ConnectorNotFoundError')) {
    return 'Wallet extension not detected. Enable MetaMask or OKX Wallet in this browser tab and retry.';
  }
  return msg;
}

const RUNTIME_CONTRACTS_STORAGE_KEY = 'kova_xlayer_testnet_contracts_v1';

export const XLAYER_TESTNET_DEFAULT_POLICY_ADDRESS: Address =
  '0x9746d5c20abd79f744756b988895abd2ce27eef8';
export const XLAYER_TESTNET_DEFAULT_ESCROW_ADDRESS: Address =
  '0x886cadad687d2d65fb190f8834cd7ab6394c3d29';

export interface DeployedKovaContracts {
  chainId: number;
  policyCircuitAddress: Address | null;
  escrowAddress: Address | null;
  source: 'env' | 'runtime_wallet_deploy' | 'xlayer_testnet_default' | 'unconfigured';
}

export function getConfiguredContractAddresses(): DeployedKovaContracts {
  const envEscrow = (import.meta.env?.VITE_KOVA_ESCROW_ADDRESS as string | undefined)?.trim();
  const envPolicy = (import.meta.env?.VITE_TAPEOUT_POLICY_ADDRESS as string | undefined)?.trim();

  if (envEscrow && isAddress(envEscrow) && envPolicy && isAddress(envPolicy)) {
    return {
      chainId: XLAYER_TESTNET_CHAIN_ID,
      policyCircuitAddress: envPolicy,
      escrowAddress: envEscrow,
      source: 'env',
    };
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(RUNTIME_CONTRACTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          chainId?: number;
          policyCircuitAddress?: string;
          escrowAddress?: string;
        };
        if (
          parsed.escrowAddress &&
          isAddress(parsed.escrowAddress) &&
          parsed.policyCircuitAddress &&
          isAddress(parsed.policyCircuitAddress)
        ) {
          return {
            chainId: parsed.chainId ?? XLAYER_TESTNET_CHAIN_ID,
            policyCircuitAddress: parsed.policyCircuitAddress,
            escrowAddress: parsed.escrowAddress,
            source: 'runtime_wallet_deploy',
          };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  return {
    chainId: XLAYER_TESTNET_CHAIN_ID,
    policyCircuitAddress:
      envPolicy && isAddress(envPolicy) ? envPolicy : XLAYER_TESTNET_DEFAULT_POLICY_ADDRESS,
    escrowAddress:
      envEscrow && isAddress(envEscrow) ? envEscrow : XLAYER_TESTNET_DEFAULT_ESCROW_ADDRESS,
    source: 'xlayer_testnet_default',
  };
}

export function saveRuntimeDeployedContracts(params: {
  policyCircuitAddress: Address;
  escrowAddress: Address;
  chainId?: number;
}) {
  if (typeof window === 'undefined') return;
  if (!isAddress(params.policyCircuitAddress) || !isAddress(params.escrowAddress)) {
    throw new Error('Invalid contract address provided.');
  }
  window.localStorage.setItem(
    RUNTIME_CONTRACTS_STORAGE_KEY,
    JSON.stringify({
      chainId: params.chainId ?? XLAYER_TESTNET_CHAIN_ID,
      policyCircuitAddress: params.policyCircuitAddress,
      escrowAddress: params.escrowAddress,
    })
  );
}

export function clearRuntimeDeployedContracts() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(RUNTIME_CONTRACTS_STORAGE_KEY);
}

export function isValidTxHash(hash?: string | null): hash is Hex {
  return Boolean(hash && /^0x[0-9a-fA-F]{64}$/.test(hash));
}

export function getXLayerExplorerTxUrl(txHash: string, chainId = XLAYER_TESTNET_CHAIN_ID): string {
  if (!isValidTxHash(txHash)) return 'https://www.oklink.com/xlayer-test';
  const base =
    chainId === XLAYER_MAINNET_CHAIN_ID
      ? 'https://www.oklink.com/xlayer'
      : 'https://www.oklink.com/xlayer-test';
  return `${base}/tx/${txHash}`;
}

export function getOkxExplorerTxUrl(txHash: string, chainId = XLAYER_TESTNET_CHAIN_ID): string {
  if (!isValidTxHash(txHash)) return 'https://www.okx.com/web3/explorer/xlayer-test';
  const base =
    chainId === XLAYER_MAINNET_CHAIN_ID
      ? 'https://www.okx.com/web3/explorer/xlayer'
      : 'https://www.okx.com/web3/explorer/xlayer-test';
  return `${base}/tx/${txHash}`;
}

export function getXLayerExplorerAddressUrl(
  address: string,
  chainId = XLAYER_TESTNET_CHAIN_ID
): string {
  if (!isAddress(address)) return 'https://www.oklink.com/xlayer-test';
  const base =
    chainId === XLAYER_MAINNET_CHAIN_ID
      ? 'https://www.oklink.com/xlayer'
      : 'https://www.oklink.com/xlayer-test';
  return `${base}/address/${address}`;
}

/**
 * Deterministic X Layer Testnet escrow mapping: 1 USD = 0.0001 OKB
 * Keeps testnet OKB faucet balances realistic for multi-milestone agreements
 * (e.g., $5,000 milestone = 0.5000 OKB on Chain 1952).
 */
export function usdToTestnetOkbWei(usdAmount: number): bigint {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0) {
    throw new Error('Milestone or escrow amount must be greater than zero.');
  }
  const cents = Math.max(1, Math.round(usdAmount * 100));
  // 1 USD (100 cents) = 0.0001 OKB -> 1 cent = 0.000001 OKB = 10^12 wei
  return BigInt(cents) * 1_000_000_000_000n;
}

export function formatOkbAmount(wei: bigint): string {
  const formatted = Number(formatEther(wei));
  return `${formatted.toFixed(4)} OKB`;
}

export function computeOnchainAgreementIds(params: {
  agreementCode: string;
  projectTitle: string;
  totalValue: number;
  milestoneTitles: string[];
}): { agreementId: Hex; agreementHash: Hex } {
  const agreementId = keccak256(stringToHex(params.agreementCode.trim()));
  const canonicalPayload = JSON.stringify({
    code: params.agreementCode.trim(),
    title: params.projectTitle.trim(),
    totalValue: params.totalValue,
    milestones: params.milestoneTitles.map((t) => t.trim()),
  });
  const agreementHash = keccak256(stringToHex(canonicalPayload));
  return { agreementId, agreementHash };
}

export function bytes32FromVerificationHash(verificationHash: string): Hex {
  const trimmed = verificationHash.trim();
  const stripped = trimmed.startsWith('sha256:') ? trimmed.slice(7) : trimmed;
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(stripped)) {
    return (stripped.startsWith('0x') ? stripped : `0x${stripped}`) as Hex;
  }
  return keccak256(stringToHex(trimmed || 'kova-deliverable'));
}

export interface XLayerReadinessStatus {
  walletAdapterConfigured: boolean;
  chainConfigured: boolean;
  contractsDeployed: boolean;
  escrowAddress: Address | null;
  policyCircuitAddress: Address | null;
  rpcUrl: string;
  chainId: number;
  missingVars: string[];
  plannedCapabilities: readonly string[];
}

export function getXLayerReadinessStatus(): XLayerReadinessStatus {
  const contracts = getConfiguredContractAddresses();
  const missingVars: string[] = [];

  if (!contracts.escrowAddress) missingVars.push('VITE_KOVA_ESCROW_ADDRESS');
  if (!contracts.policyCircuitAddress) missingVars.push('VITE_TAPEOUT_POLICY_ADDRESS');

  return {
    walletAdapterConfigured: true,
    chainConfigured: true,
    contractsDeployed: Boolean(contracts.escrowAddress && contracts.policyCircuitAddress),
    escrowAddress: contracts.escrowAddress,
    policyCircuitAddress: contracts.policyCircuitAddress,
    rpcUrl: testnetRpcUrl,
    chainId: XLAYER_TESTNET_CHAIN_ID,
    missingVars,
    plannedCapabilities: [
      'Agreement Registry anchoring (KovaAgreementEscrow)',
      'Programmable Escrow OKB deposits & refunds',
      'Milestone delivery verification & TAP-02 policy execution',
      'Dispute escrow freeze & arbiter settlement',
    ],
  };
}

export class OnchainTxRevertedError extends Error {
  readonly txHash?: string;

  constructor(message: string, txHash?: string) {
    super(message);
    this.name = 'OnchainTxRevertedError';
    this.txHash = txHash;
  }
}

export interface ReceiptStatusLike {
  status?: string | number | null;
  transactionHash?: string;
}

/**
 * Viem's waitForTransactionReceipt resolves normally when a transaction is mined
 * with status === 'reverted'. Always verify receipt.status === 'success' before
 * marking UI steps confirmed or persisting records.
 */
export function assertSuccessfulReceipt<T extends ReceiptStatusLike>(
  receipt: T | null | undefined,
  actionLabel = 'Transaction'
): T {
  const txHash = receipt?.transactionHash;
  const shortHash = txHash ? `${txHash.slice(0, 10)}…${txHash.slice(-6)}` : 'unknown hash';
  if (!receipt) {
    throw new OnchainTxRevertedError(
      `${actionLabel} did not return a receipt on X Layer Testnet.`,
      txHash
    );
  }
  const normalizedStatus =
    typeof receipt.status === 'string' ? receipt.status.toLowerCase() : receipt.status;
  if (normalizedStatus !== 'success' && normalizedStatus !== 1) {
    throw new OnchainTxRevertedError(
      `${actionLabel} failed on X Layer Testnet (reverted on-chain, tx ${shortHash}). No escrow balance or status was changed.`,
      txHash
    );
  }
  return receipt;
}

function collectErrorText(err: unknown, depth = 0): string {
  if (err == null || depth > 5) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) {
    const anyErr = err as Error & {
      shortMessage?: string;
      details?: string;
      cause?: unknown;
      metaMessages?: string[];
    };
    const parts = [
      anyErr.message,
      anyErr.shortMessage,
      anyErr.details,
      ...(Array.isArray(anyErr.metaMessages) ? anyErr.metaMessages : []),
      collectErrorText(anyErr.cause, depth + 1),
    ].filter(Boolean);
    return parts.join(' | ');
  }
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    const parts = [
      typeof obj.message === 'string' ? obj.message : '',
      typeof obj.shortMessage === 'string' ? obj.shortMessage : '',
      typeof obj.details === 'string' ? obj.details : '',
      collectErrorText(obj.cause, depth + 1),
    ].filter(Boolean);
    return parts.join(' | ');
  }
  return String(err);
}

export function isUnknownAgreementError(err: unknown): boolean {
  const text = collectErrorText(err).toLowerCase();
  return text.includes('unknown agreement');
}

export function formatOnchainTxError(
  err: unknown,
  fallback = 'X Layer transaction failed.'
): string {
  if (err instanceof OnchainTxRevertedError) {
    return err.message;
  }
  if (isMetaMaskPortError(err)) {
    return formatWalletConnectionError(err);
  }
  const raw = collectErrorText(err);
  const lower = raw.toLowerCase();

  if (!raw) return fallback;
  if (
    lower.includes('user rejected') ||
    lower.includes('userrejectedrequesterror') ||
    lower.includes('action_rejected') ||
    lower.includes('4001')
  ) {
    return 'Transaction cancelled in your wallet.';
  }
  if (lower.includes('chainmismatcherror') || lower.includes('does not match the target chain')) {
    return 'Connected wallet is on the wrong network. Switch to X Layer Testnet (Chain 1952) and retry.';
  }
  if (lower.includes('insufficient funds') || lower.includes('exceeds the balance')) {
    return 'Insufficient OKB balance on X Layer Testnet (Chain 1952) to cover the deposit and gas.';
  }
  if (lower.includes('only provider')) {
    return 'This step must be signed by the Service Provider wallet address registered on this agreement.';
  }
  if (lower.includes('only client')) {
    return 'This step must be signed by the Client wallet address that registered this agreement.';
  }
  if (lower.includes('only agreement party')) {
    return 'Connect either the Client or Service Provider wallet registered on this agreement.';
  }
  if (lower.includes('agreement exists')) {
    return 'This agreement is already registered on the active X Layer escrow contract.';
  }
  if (lower.includes('unknown agreement')) {
    return 'Agreement is not registered on the active X Layer escrow contract yet. Complete Step 1 first.';
  }
  if (lower.includes('deliverable not submitted')) {
    return 'Deliverable has not been submitted on-chain yet. Complete Step 3 with the Provider wallet first.';
  }
  if (lower.includes('already released')) {
    return 'This milestone payment has already been released on-chain.';
  }
  if (lower.includes('milestone locked')) {
    return 'This milestone is currently locked due to release or an active dispute.';
  }
  if (lower.includes('exceeds total value')) {
    return 'Deposit amount exceeds the remaining unfunded agreement escrow balance.';
  }
  if (lower.includes('tapeoutpolicyrejected')) {
    return 'TapeOut TAP-02 policy rejected payment release. Verify escrow funding, deliverable approval, and dispute status.';
  }
  if (lower.includes('invalid revision window') || lower.includes('invalid dispute window')) {
    return 'Revision and dispute policy windows must be between 1 and 60 days.';
  }
  if (err instanceof Error && err.message.trim()) {
    const anyErr = err as Error & { shortMessage?: string };
    return anyErr.shortMessage?.trim() || err.message.trim();
  }
  return fallback;
}

export function computeEscrowFundingWei(targetTotalWei: bigint, alreadyFundedWei: bigint): bigint {
  if (targetTotalWei <= 0n || alreadyFundedWei >= targetTotalWei) return 0n;
  return targetTotalWei - alreadyFundedWei;
}

export type OnchainRequiredRole = 'client' | 'provider' | 'party';

export interface OnchainSignerCheckResult {
  mismatch: boolean;
  expectedAddress?: string;
  message?: string;
}

function shortAddr(addr?: string | null): string {
  if (!addr) return '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function resolveOnchainSignerMismatch(params: {
  requiredRole: OnchainRequiredRole;
  connectedAddress?: string | null;
  clientAddress?: string | null;
  providerAddress?: string | null;
}): OnchainSignerCheckResult {
  const connected = params.connectedAddress?.trim().toLowerCase();
  const client = params.clientAddress?.trim();
  const provider = params.providerAddress?.trim();

  if (!connected) {
    return {
      mismatch: true,
      message: 'Connect your wallet in the top bar before signing this step.',
    };
  }

  if (params.requiredRole === 'client' && client) {
    if (connected !== client.toLowerCase()) {
      return {
        mismatch: true,
        expectedAddress: client,
        message: `Connected wallet (${shortAddr(params.connectedAddress)}) is not the Client wallet (${shortAddr(client)}). Switch accounts in your wallet and retry.`,
      };
    }
  }

  if (params.requiredRole === 'provider' && provider) {
    if (connected !== provider.toLowerCase()) {
      return {
        mismatch: true,
        expectedAddress: provider,
        message: `Connected wallet (${shortAddr(params.connectedAddress)}) is not the Service Provider wallet (${shortAddr(provider)}). Switch to the Provider account and retry.`,
      };
    }
  }

  if (params.requiredRole === 'party' && client && provider) {
    if (connected !== client.toLowerCase() && connected !== provider.toLowerCase()) {
      return {
        mismatch: true,
        expectedAddress: client,
        message: `Connected wallet (${shortAddr(params.connectedAddress)}) is neither the Client (${shortAddr(client)}) nor Provider (${shortAddr(provider)}) on this agreement.`,
      };
    }
  }

  return { mismatch: false };
}

export function resolveActiveMilestoneIndex(
  milestones: ReadonlyArray<{ status: string }>,
  onchainMilestones: ReadonlyArray<{ released: boolean }>,
  isRegisteredOnChain: boolean
): number {
  if (milestones.length === 0) return 0;
  if (isRegisteredOnChain && onchainMilestones.length === milestones.length) {
    const idx = onchainMilestones.findIndex((m) => !m.released);
    return idx >= 0 ? idx : milestones.length - 1;
  }
  const offchainIdx = milestones.findIndex((m) => m.status !== 'released');
  return offchainIdx >= 0 ? offchainIdx : milestones.length - 1;
}

export interface OnchainStepStatesResult {
  step1Done: boolean;
  step2Done: boolean;
  step3Done: boolean;
  step4Done: boolean;
  step5Done: boolean;
  step6Done: boolean;
  staleRecordMismatch: boolean;
}

export function deriveOnchainStepStates(params: {
  contractsConfigured: boolean;
  isRegisteredOnChain: boolean;
  isEscrowFundedOnChain: boolean;
  activeOnchainMs?: {
    submitted: boolean;
    approved: boolean;
    released: boolean;
    disputed: boolean;
  };
  agreementDbAnchored: boolean;
  activeMilestoneDbHashes?: {
    submitted?: string;
    approved?: string;
    released?: string;
  };
  tapeoutAuthorizedLive: boolean;
  agreementReadPending: boolean;
  agreementReadFailedWithNetworkError: boolean;
}): OnchainStepStatesResult {
  if (params.contractsConfigured) {
    const step1Done = params.isRegisteredOnChain;
    const step2Done = params.isRegisteredOnChain && params.isEscrowFundedOnChain;
    const step3Done = Boolean(params.isRegisteredOnChain && params.activeOnchainMs?.submitted);
    const step4Done = Boolean(params.isRegisteredOnChain && params.activeOnchainMs?.approved);
    const step6Done = Boolean(params.isRegisteredOnChain && params.activeOnchainMs?.released);
    const step5Done = Boolean(
      params.isRegisteredOnChain &&
        params.tapeoutAuthorizedLive &&
        step2Done &&
        step4Done &&
        !params.activeOnchainMs?.disputed
    );

    const staleRecordMismatch =
      !params.agreementReadPending &&
      !params.agreementReadFailedWithNetworkError &&
      ((!params.isRegisteredOnChain && params.agreementDbAnchored) ||
        (params.isRegisteredOnChain &&
          Boolean(
            (params.activeMilestoneDbHashes?.submitted && !params.activeOnchainMs?.submitted) ||
              (params.activeMilestoneDbHashes?.approved && !params.activeOnchainMs?.approved) ||
              (params.activeMilestoneDbHashes?.released && !params.activeOnchainMs?.released)
          )));

    return {
      step1Done,
      step2Done,
      step3Done,
      step4Done,
      step5Done,
      step6Done,
      staleRecordMismatch,
    };
  }

  const step1Done = params.agreementDbAnchored;
  const step3Done = Boolean(params.activeMilestoneDbHashes?.submitted);
  const step4Done = Boolean(params.activeMilestoneDbHashes?.approved);
  const step6Done = Boolean(params.activeMilestoneDbHashes?.released);
  return {
    step1Done,
    step2Done: false,
    step3Done,
    step4Done,
    step5Done: params.tapeoutAuthorizedLive,
    step6Done,
    staleRecordMismatch: false,
  };
}

const TAPEOUT_POLICY_VERIFIED_EVENT_ABI = [
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'bytes32', name: 'agreementId', type: 'bytes32' },
      { indexed: true, internalType: 'uint256', name: 'milestoneIndex', type: 'uint256' },
      { indexed: true, internalType: 'address', name: 'processor', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'circuitId', type: 'uint256' },
      { indexed: false, internalType: 'bytes', name: 'packedInputs', type: 'bytes' },
      { indexed: false, internalType: 'bytes', name: 'circuitOutput', type: 'bytes' },
    ],
    name: 'TapeOutPolicyVerified',
    type: 'event',
  },
] as const;

export function extractTapeoutVerifiedFromLogs(
  logs: ReadonlyArray<{ data: Hex; topics: readonly Hex[] }>
): { packedInputs: Hex; circuitOutput: Hex } | null {
  for (const log of logs) {
    if (!log.topics || log.topics.length === 0) continue;
    try {
      const decoded = decodeEventLog({
        abi: TAPEOUT_POLICY_VERIFIED_EVENT_ABI,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
      if (decoded.eventName === 'TapeOutPolicyVerified') {
        return {
          packedInputs: decoded.args.packedInputs,
          circuitOutput: decoded.args.circuitOutput,
        };
      }
    } catch {
      // Ignore unrelated event logs
    }
  }
  return null;
}

export function resolveClientReleaseFunction(params: {
  approvedOnChain: boolean;
}): 'approveAndReleaseMilestone' | 'releaseMilestonePayment' {
  return params.approvedOnChain ? 'releaseMilestonePayment' : 'approveAndReleaseMilestone';
}


