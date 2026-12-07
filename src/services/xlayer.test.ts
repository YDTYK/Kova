import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, keccak256, stringToHex, type Hex } from 'viem';
import {
  assertSuccessfulReceipt,
  bytes32FromVerificationHash,
  computeEscrowFundingWei,
  computeOnchainAgreementIds,
  dedupeAndOrderConnectors,
  deriveOnchainStepStates,
  extractTapeoutVerifiedFromLogs,
  formatOkbAmount,
  formatOnchainTxError,
  formatWalletConnectionError,
  getConfiguredContractAddresses,
  getOkxExplorerTxUrl,
  getXLayerExplorerAddressUrl,
  getXLayerExplorerTxUrl,
  isMetaMaskPortError,
  isUnknownAgreementError,
  isValidTxHash,
  OnchainTxRevertedError,
  resolveActiveMilestoneIndex,
  resolveClientReleaseFunction,
  resolveOnchainSignerMismatch,
  usdToTestnetOkbWei,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_TESTNET_CHAIN_ID,
  XLAYER_TESTNET_DEFAULT_ESCROW_ADDRESS,
  XLAYER_TESTNET_DEFAULT_POLICY_ADDRESS,
} from './xlayer';

test('usdToTestnetOkbWei deterministically maps 1 USD to 0.0001 OKB', () => {
  assert.equal(usdToTestnetOkbWei(1), 100_000_000_000_000n);
  assert.equal(usdToTestnetOkbWei(5000), 500_000_000_000_000_000n);
  assert.equal(formatOkbAmount(usdToTestnetOkbWei(5000)), '0.5000 OKB');
  assert.throws(() => usdToTestnetOkbWei(0));
  assert.throws(() => usdToTestnetOkbWei(-25));
});

test('computeOnchainAgreementIds yields deterministic 32-byte keccak hashes', () => {
  const first = computeOnchainAgreementIds({
    agreementCode: 'AGR-2026-101',
    projectTitle: 'KOVA Protocol Audit',
    totalValue: 12000,
    milestoneTitles: ['Architecture Review', 'Security Verification'],
  });
  const second = computeOnchainAgreementIds({
    agreementCode: ' AGR-2026-101 ',
    projectTitle: 'KOVA Protocol Audit',
    totalValue: 12000,
    milestoneTitles: ['Architecture Review', 'Security Verification'],
  });
  assert.equal(first.agreementId, second.agreementId);
  assert.equal(first.agreementHash, second.agreementHash);
  assert.match(first.agreementId, /^0x[0-9a-f]{64}$/);
  assert.match(first.agreementHash, /^0x[0-9a-f]{64}$/);
});

test('bytes32FromVerificationHash preserves valid SHA-256 hex or hashes non-hex strings', () => {
  const rawHex = 'a'.repeat(64);
  assert.equal(bytes32FromVerificationHash(`sha256:${rawHex}`), `0x${rawHex}`);
  assert.equal(bytes32FromVerificationHash(`0x${rawHex}`), `0x${rawHex}`);
  const hashed = bytes32FromVerificationHash('repo://kova/release-v1');
  assert.match(hashed, /^0x[0-9a-f]{64}$/);
});

test('X Layer explorer URLs validate tx hashes and addresses safely', () => {
  const txHash = `0x${'ab'.repeat(32)}`;
  const addr = '0x1f09DAeFA827f02CBb40967cc91b259763760761';

  assert.equal(isValidTxHash(txHash), true);
  assert.equal(isValidTxHash('javascript:alert(1)'), false);
  assert.equal(
    getXLayerExplorerTxUrl(txHash, XLAYER_TESTNET_CHAIN_ID),
    `https://www.oklink.com/xlayer-test/tx/${txHash}`
  );
  assert.equal(
    getOkxExplorerTxUrl(txHash, XLAYER_TESTNET_CHAIN_ID),
    `https://www.okx.com/web3/explorer/xlayer-test/tx/${txHash}`
  );
  assert.equal(
    getXLayerExplorerTxUrl('invalid-hash', XLAYER_TESTNET_CHAIN_ID),
    'https://www.oklink.com/xlayer-test'
  );
  assert.equal(
    getXLayerExplorerAddressUrl(addr, XLAYER_MAINNET_CHAIN_ID),
    `https://www.oklink.com/xlayer/address/${addr}`
  );
  assert.equal(
    getXLayerExplorerAddressUrl('not-an-address', XLAYER_TESTNET_CHAIN_ID),
    'https://www.oklink.com/xlayer-test'
  );
});

test('dedupeAndOrderConnectors prefers EIP-6963 providers over legacy injected fallbacks', () => {
  const ordered = dedupeAndOrderConnectors([
    { id: 'injected', uid: 'u1', name: 'Injected' },
    { id: 'metaMask', uid: 'u2', name: 'MetaMask' },
    { id: 'okxWallet', uid: 'u3', name: 'OKX Wallet' },
    { id: 'io.metamask', uid: 'u4', name: 'MetaMask' },
    { id: 'com.okex.wallet', uid: 'u5', name: 'OKX Wallet' },
  ]);

  assert.equal(ordered.length, 3);
  assert.equal(ordered[0].id, 'io.metamask');
  assert.equal(ordered[1].id, 'com.okex.wallet');
  assert.equal(ordered[2].id, 'injected');
});

test('isMetaMaskPortError and formatWalletConnectionError handle extension port failures clearly', () => {
  const extensionErr = new Error(
    'i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:5361)'
  );
  assert.equal(isMetaMaskPortError(extensionErr), true);
  assert.equal(isMetaMaskPortError(new Error('Network timeout')), false);

  const iframeMsg = formatWalletConnectionError(extensionErr, true);
  assert.match(iframeMsg, /embedded preview iframe/i);
  assert.match(iframeMsg, /new browser tab/i);

  const tabMsg = formatWalletConnectionError(extensionErr, false);
  assert.match(tabMsg, /Unlock or refresh the MetaMask extension/i);

  const rejectedMsg = formatWalletConnectionError(new Error('User rejected the request.'));
  assert.match(rejectedMsg, /rejected/i);
});

test('getConfiguredContractAddresses falls back to verified Chain 1952 defaults and supports runtime overrides', () => {
  const originalWindow = globalThis.window;
  try {
    const store = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    };

    const defaults = getConfiguredContractAddresses();
    assert.equal(defaults.chainId, XLAYER_TESTNET_CHAIN_ID);
    assert.equal(defaults.source, 'xlayer_testnet_default');
    assert.equal(defaults.escrowAddress, XLAYER_TESTNET_DEFAULT_ESCROW_ADDRESS);
    assert.equal(defaults.policyCircuitAddress, XLAYER_TESTNET_DEFAULT_POLICY_ADDRESS);

    // Runtime wallet deploy override takes precedence when set in localStorage
    const customPolicy = '0x1111111111111111111111111111111111111111';
    const customEscrow = '0x2222222222222222222222222222222222222222';
    store.set(
      'kova_xlayer_testnet_contracts_v1',
      JSON.stringify({
        chainId: XLAYER_TESTNET_CHAIN_ID,
        policyCircuitAddress: customPolicy,
        escrowAddress: customEscrow,
      })
    );
    const runtimeOverride = getConfiguredContractAddresses();
    assert.equal(runtimeOverride.source, 'runtime_wallet_deploy');
    assert.equal(runtimeOverride.policyCircuitAddress, customPolicy);
    assert.equal(runtimeOverride.escrowAddress, customEscrow);
  } finally {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  }
});

test('assertSuccessfulReceipt throws OnchainTxRevertedError on reverted or missing receipts', () => {
  const hash = `0x${'cd'.repeat(32)}`;
  const ok = assertSuccessfulReceipt({ status: 'success', transactionHash: hash }, 'Escrow funding');
  assert.equal(ok.transactionHash, hash);

  assert.throws(
    () => assertSuccessfulReceipt({ status: 'reverted', transactionHash: hash }, 'Escrow funding'),
    (err: unknown) =>
      err instanceof OnchainTxRevertedError &&
      err.txHash === hash &&
      /reverted on-chain/i.test(err.message)
  );

  assert.throws(
    () => assertSuccessfulReceipt({ status: 0, transactionHash: hash }, 'Release'),
    OnchainTxRevertedError
  );

  assert.throws(() => assertSuccessfulReceipt(null, 'Confirm Agreement'), OnchainTxRevertedError);
});

test('formatOnchainTxError and isUnknownAgreementError decode Solidity and wallet errors cleanly', () => {
  assert.equal(
    isUnknownAgreementError(new Error('The contract function "getAgreement" reverted with: unknown agreement')),
    true
  );
  assert.equal(isUnknownAgreementError(new Error('ETIMEDOUT network error')), false);

  assert.match(formatOnchainTxError(new Error('execution reverted: only provider')), /Service Provider wallet/i);
  assert.match(formatOnchainTxError(new Error('execution reverted: only client')), /Client wallet/i);
  assert.match(formatOnchainTxError(new Error('execution reverted: deliverable not submitted')), /Step 3/i);
  assert.match(formatOnchainTxError(new Error('execution reverted: TapeOutPolicyRejected')), /TapeOut TAP-02/i);
  assert.match(formatOnchainTxError(new Error('insufficient funds for gas * price + value')), /Insufficient OKB balance/i);
  assert.match(formatOnchainTxError(new Error('ChainMismatchError: chain does not match the target chain')), /X Layer Testnet \(Chain 1952\)/i);
  assert.match(formatOnchainTxError(new Error('User rejected the request.')), /cancelled/i);
});

test('computeEscrowFundingWei avoids overfunding when already funded', () => {
  assert.equal(computeEscrowFundingWei(1_000_000n, 0n), 1_000_000n);
  assert.equal(computeEscrowFundingWei(1_000_000n, 400_000n), 600_000n);
  assert.equal(computeEscrowFundingWei(1_000_000n, 1_000_000n), 0n);
  assert.equal(computeEscrowFundingWei(1_000_000n, 1_500_000n), 0n);
});

test('resolveOnchainSignerMismatch catches wrong Client/Provider signer wallets case-insensitively', () => {
  const client = '0x1111111111111111111111111111111111111111';
  const provider = '0x2222222222222222222222222222222222222222';
  const outsider = '0x3333333333333333333333333333333333333333';

  assert.equal(
    resolveOnchainSignerMismatch({
      requiredRole: 'client',
      connectedAddress: client.toUpperCase(),
      clientAddress: client,
      providerAddress: provider,
    }).mismatch,
    false
  );

  const clientOnProviderStep = resolveOnchainSignerMismatch({
    requiredRole: 'provider',
    connectedAddress: client,
    clientAddress: client,
    providerAddress: provider,
  });
  assert.equal(clientOnProviderStep.mismatch, true);
  assert.match(clientOnProviderStep.message ?? '', /Service Provider wallet/i);

  const providerOnClientStep = resolveOnchainSignerMismatch({
    requiredRole: 'client',
    connectedAddress: provider,
    clientAddress: client,
    providerAddress: provider,
  });
  assert.equal(providerOnClientStep.mismatch, true);
  assert.match(providerOnClientStep.message ?? '', /Client wallet/i);

  assert.equal(
    resolveOnchainSignerMismatch({
      requiredRole: 'party',
      connectedAddress: outsider,
      clientAddress: client,
      providerAddress: provider,
    }).mismatch,
    true
  );
});

test('resolveActiveMilestoneIndex and deriveOnchainStepStates never falsely confirm steps from stale DB records', () => {
  const milestones = [{ status: 'released' }, { status: 'in_progress' }];
  const onchainMilestones = [{ released: false }, { released: false }];

  // Prefers live on-chain milestone 0 because on-chain it is not released yet
  assert.equal(resolveActiveMilestoneIndex(milestones, onchainMilestones, true), 0);
  // Falls back to off-chain index when not registered on-chain
  assert.equal(resolveActiveMilestoneIndex(milestones, [], false), 1);

  // Stale DB says anchored + submitted + released, but live contract says unregistered -> nothing marked Done
  const staleUnregistered = deriveOnchainStepStates({
    contractsConfigured: true,
    isRegisteredOnChain: false,
    isEscrowFundedOnChain: false,
    agreementDbAnchored: true,
    activeMilestoneDbHashes: {
      submitted: '0x1111',
      approved: '0x2222',
      released: '0x3333',
    },
    tapeoutAuthorizedLive: true,
    agreementReadPending: false,
    agreementReadFailedWithNetworkError: false,
  });
  assert.equal(staleUnregistered.step1Done, false);
  assert.equal(staleUnregistered.step2Done, false);
  assert.equal(staleUnregistered.step3Done, false);
  assert.equal(staleUnregistered.step4Done, false);
  assert.equal(staleUnregistered.step5Done, false);
  assert.equal(staleUnregistered.step6Done, false);
  assert.equal(staleUnregistered.staleRecordMismatch, true);

  // Valid live on-chain state marks steps accurately
  const liveReady = deriveOnchainStepStates({
    contractsConfigured: true,
    isRegisteredOnChain: true,
    isEscrowFundedOnChain: true,
    activeOnchainMs: {
      submitted: true,
      approved: true,
      released: false,
      disputed: false,
    },
    agreementDbAnchored: true,
    activeMilestoneDbHashes: {
      submitted: '0x1111',
      approved: '0x2222',
    },
    tapeoutAuthorizedLive: true,
    agreementReadPending: false,
    agreementReadFailedWithNetworkError: false,
  });
  assert.equal(liveReady.step1Done, true);
  assert.equal(liveReady.step2Done, true);
  assert.equal(liveReady.step3Done, true);
  assert.equal(liveReady.step4Done, true);
  assert.equal(liveReady.step5Done, true);
  assert.equal(liveReady.step6Done, false);
  assert.equal(liveReady.staleRecordMismatch, false);
});

test('resolveClientReleaseFunction uses single-tx approveAndReleaseMilestone unless already approved', () => {
  assert.equal(resolveClientReleaseFunction({ approvedOnChain: false }), 'approveAndReleaseMilestone');
  assert.equal(resolveClientReleaseFunction({ approvedOnChain: true }), 'releaseMilestonePayment');
});

test('extractTapeoutVerifiedFromLogs decodes TapeOutPolicyVerified event from transaction receipt logs', () => {
  const abi = [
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

  const topics = encodeEventTopics({
    abi,
    eventName: 'TapeOutPolicyVerified',
    args: {
      agreementId: keccak256(stringToHex('KOVA-AGR-1')),
      milestoneIndex: 0n,
      processor: XLAYER_TESTNET_DEFAULT_POLICY_ADDRESS,
    },
  }) as Hex[];

  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'bytes' }, { type: 'bytes' }],
    [1n, '0x0f', '0x01']
  );

  const decoded = extractTapeoutVerifiedFromLogs([
    { data: '0x', topics: [`0x${'11'.repeat(32)}`] },
    { data, topics },
  ]);
  assert.deepEqual(decoded, { packedInputs: '0x0f', circuitOutput: '0x01' });
  assert.equal(extractTapeoutVerifiedFromLogs([]), null);
});


