import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Lock,
  Rocket,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  useAccount,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import { getPublicClient, getWalletClient } from 'wagmi/actions';
import { isAddress, type Abi, type Address, type Hex, type TransactionReceipt } from 'viem';
import {
  KOVA_AGREEMENT_ESCROW_ARTIFACT,
  TAPE_OUT_POLICY_CIRCUIT_ARTIFACT,
} from '../../contracts/kovaArtifacts';
import {
  assertSuccessfulReceipt,
  bytes32FromVerificationHash,
  computeEscrowFundingWei,
  computeOnchainAgreementIds,
  deriveOnchainStepStates,
  extractTapeoutVerifiedFromLogs,
  formatOkbAmount,
  formatOnchainTxError,
  formatWalletConnectionError,
  getConfiguredContractAddresses,
  getOkxExplorerTxUrl,
  getXLayerExplorerAddressUrl,
  getXLayerExplorerTxUrl,
  isUnknownAgreementError,
  KOVA_POLICY_NETLIST_GATES,
  OnchainTxRevertedError,
  packPolicyBitsLSB,
  resolveActiveMilestoneIndex,
  resolveClientReleaseFunction,
  resolveOnchainSignerMismatch,
  saveRuntimeDeployedContracts,
  usdToTestnetOkbWei,
  wagmiConfig,
  XLAYER_TESTNET_CHAIN_ID,
  xLayerTestnet,
} from '../../services';
import { useKova } from '../../context/KovaContext';
import { resolveProjectParticipantRole } from '../../lib/kova-rules';
import { cn, formatCurrency } from '../../lib/utils';
import type { Agreement, Milestone, Project, UserRole } from '../../types/kova';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input, Label } from '../ui/input';
import { StatusLabel } from '../ui/primitives';

interface OnchainAgreementView {
  agreementId: Hex;
  agreementHash: Hex;
  client: Address;
  provider: Address;
  arbiter: Address;
  totalValue: bigint;
  escrowFunded: bigint;
  escrowReleased: bigint;
  revisionWindowDays: number;
  disputeWindowDays: number;
  disputedCount: number;
  lifecycle: number;
  policyProcessor: Address;
  policyCircuitId: bigint;
  exists: boolean;
}

interface StageRow {
  num: number;
  title: string;
  description: string;
  roleHint: string | null;
  done: boolean;
  primary: boolean;
  statusText?: string;
  button?: {
    label: string;
    disabled: boolean;
    onClick: () => void;
    icon?: React.ComponentType<{ className?: string }>;
  };
}

export function OnChainEscrowPanel({
  project,
  agreement,
  viewerRole,
}: {
  project: Project;
  agreement?: Agreement;
  viewerRole?: UserRole;
}) {
  const { recordOnchainEvent, profile, activeRole, dataSource } = useKova();
  const { address, chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: XLAYER_TESTNET_CHAIN_ID });
  const { data: walletClient } = useWalletClient({ chainId: XLAYER_TESTNET_CHAIN_ID });

  const resolvedRole: UserRole =
    viewerRole ??
    resolveProjectParticipantRole({
      dataSource,
      profileId: profile.id,
      clientId: project.client.id,
      providerId: project.provider.id,
      activeRole,
    });
  const isClientView = resolvedRole === 'client';

  const [contracts, setContracts] = useState(getConfiguredContractAddresses);
  const [providerAddressInput, setProviderAddressInput] = useState('');
  const [arbiterAddressInput, setArbiterAddressInput] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingTxHash, setPendingTxHash] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [failedTxHash, setFailedTxHash] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [tapeoutCheckResult, setTapeoutCheckResult] = useState<{
    milestoneIndex: number;
    authorized: boolean;
    packedInputs: string;
    circuitOutputs: string;
  } | null>(null);

  const agreementCode = agreement?.agreementCode ?? project.referenceCode;
  const { agreementId, agreementHash } = useMemo(
    () =>
      computeOnchainAgreementIds({
        agreementCode,
        projectTitle: project.title,
        totalValue: project.totalBudget,
        milestoneTitles: project.milestones.map((m) => m.title),
      }),
    [agreementCode, project.title, project.totalBudget, project.milestones]
  );

  const totalEscrowWei = useMemo(
    () => project.milestones.reduce((acc, m) => acc + usdToTestnetOkbWei(m.amount), 0n),
    [project.milestones]
  );

  const escrowAbi = KOVA_AGREEMENT_ESCROW_ARTIFACT.abi as unknown as Abi;
  const {
    data: onchainAgreementRaw,
    error: agreementReadError,
    isLoading: agreementReadLoading,
    refetch: refetchAgreement,
  } = useReadContract({
    address: contracts.escrowAddress ?? undefined,
    abi: escrowAbi,
    functionName: 'getAgreement',
    args: [agreementId],
    chainId: XLAYER_TESTNET_CHAIN_ID,
    query: { enabled: Boolean(contracts.escrowAddress), retry: false },
  });

  const onchainAgreement = onchainAgreementRaw as OnchainAgreementView | undefined;
  const isRegisteredOnChain = Boolean(onchainAgreement?.exists);
  const isEscrowFundedOnChain = Boolean(
    onchainAgreement &&
      onchainAgreement.exists &&
      onchainAgreement.escrowFunded >= onchainAgreement.totalValue
  );

  const { data: onchainMilestonesRaw, refetch: refetchMilestones } = useReadContract({
    address: contracts.escrowAddress ?? undefined,
    abi: escrowAbi,
    functionName: 'getMilestones',
    args: [agreementId],
    chainId: XLAYER_TESTNET_CHAIN_ID,
    query: { enabled: Boolean(contracts.escrowAddress && isRegisteredOnChain) },
  });

  const onchainMilestones = useMemo(
    () =>
      (onchainMilestonesRaw as
        | Array<{
            amount: bigint;
            submitted: boolean;
            approved: boolean;
            released: boolean;
            disputed: boolean;
            verificationHash: Hex;
            artifactUri: string;
          }>
        | undefined) ?? [],
    [onchainMilestonesRaw]
  );

  const activeMilestoneIdx = useMemo(
    () => resolveActiveMilestoneIndex(project.milestones, onchainMilestones, isRegisteredOnChain),
    [project.milestones, onchainMilestones, isRegisteredOnChain]
  );

  const activeMilestone: Milestone | undefined = project.milestones[activeMilestoneIdx];
  const activeOnchainMs = onchainMilestones[activeMilestoneIdx];

  const policyAbi = TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi as unknown as Abi;

  const tap02PreviewBits = useMemo(() => {
    if (contracts.escrowAddress) {
      const availableEscrow =
        onchainAgreement && onchainAgreement.escrowFunded > onchainAgreement.escrowReleased
          ? onchainAgreement.escrowFunded - onchainAgreement.escrowReleased
          : 0n;
      const requiredMilestoneWei =
        activeOnchainMs?.amount ?? (activeMilestone ? usdToTestnetOkbWei(activeMilestone.amount) : 0n);

      const agreementActive = Boolean(isRegisteredOnChain && onchainAgreement?.lifecycle === 1);
      const funded = Boolean(
        isRegisteredOnChain &&
          activeOnchainMs &&
          availableEscrow >= requiredMilestoneWei &&
          requiredMilestoneWei > 0n
      );
      const approved = Boolean(
        isRegisteredOnChain && activeOnchainMs?.submitted && activeOnchainMs?.approved
      );
      const disputeFree = Boolean(
        isRegisteredOnChain &&
          !activeOnchainMs?.disputed &&
          (onchainAgreement?.disputedCount ?? 0) === 0 &&
          !activeOnchainMs?.released
      );

      const packedInputs = packPolicyBitsLSB({
        agreementActive,
        escrowFunded: funded,
        deliverableApproved: approved,
        disputeFree,
      });
      return {
        agreementActive,
        funded,
        approved,
        disputeFree,
        packedInputs,
      };
    }

    const funded = project.escrowFunded - project.escrowReleased >= (activeMilestone?.amount ?? 0);
    const approved =
      activeMilestone?.status === 'approved' || activeMilestone?.status === 'released';
    const disputeFree =
      activeMilestone?.status !== 'disputed' && project.status !== 'disputed';
    const agreementActive = agreement?.status === 'active';

    const packedInputs = packPolicyBitsLSB({
      agreementActive,
      escrowFunded: funded,
      deliverableApproved: approved,
      disputeFree,
    });
    return {
      agreementActive,
      funded,
      approved,
      disputeFree,
      packedInputs,
    };
  }, [
    contracts.escrowAddress,
    isRegisteredOnChain,
    onchainAgreement,
    activeOnchainMs,
    project,
    agreement,
    activeMilestone,
  ]);

  const {
    data: livePolicyEvalRaw,
    isLoading: livePolicyEvalLoading,
    isError: livePolicyEvalError,
    refetch: refetchPolicyEval,
  } = useReadContract({
    address: contracts.policyCircuitAddress ?? undefined,
    abi: policyAbi,
    functionName: 'eval',
    args: [1n, tap02PreviewBits.packedInputs],
    chainId: XLAYER_TESTNET_CHAIN_ID,
    query: { enabled: Boolean(contracts.policyCircuitAddress) },
  });

  const livePolicyEvalHex = (livePolicyEvalRaw as Hex | undefined) ?? null;
  const livePolicyAuthorized = livePolicyEvalHex === '0x01';

  const ensureReadyWallet = async () => {
    if (!isConnected || !address) {
      throw new Error(
        'Connect MetaMask or OKX Wallet via "Connect Wallet" in the top bar first.'
      );
    }
    if (chainId !== XLAYER_TESTNET_CHAIN_ID) {
      try {
        await switchChainAsync({ chainId: XLAYER_TESTNET_CHAIN_ID });
      } catch (err) {
        throw new Error(formatWalletConnectionError(err));
      }
    }

    const freshWalletClient =
      (await getWalletClient(wagmiConfig, { chainId: XLAYER_TESTNET_CHAIN_ID }).catch(
        () => undefined
      )) ?? walletClient;
    const pc =
      publicClient ?? getPublicClient(wagmiConfig, { chainId: XLAYER_TESTNET_CHAIN_ID });

    if (!freshWalletClient || !pc) {
      throw new Error('Wallet client is still initializing. Retry in a moment.');
    }

    const activeChainId = await freshWalletClient.getChainId().catch(() => chainId);
    if (activeChainId !== XLAYER_TESTNET_CHAIN_ID) {
      throw new Error(
        'Wallet is still connected to another network. Confirm the switch to X Layer Testnet (Chain 1952) in your wallet and retry.'
      );
    }

    const signerAddress = freshWalletClient.account?.address ?? address;
    return { walletClient: freshWalletClient, publicClient: pc, account: signerAddress };
  };

  const runVerifiedContractWrite = async (params: {
    actionLabel: string;
    requiredRole?: 'client' | 'provider' | 'party';
    contractAddress: Address;
    abi: Abi;
    functionName: string;
    args: readonly unknown[];
    value?: bigint;
    clientAddressOverride?: Address;
    retryUnknownAgreement?: boolean;
  }): Promise<{ txHash: Hex; receipt: TransactionReceipt; account: Address }> => {
    const { walletClient: wc, publicClient: pc, account } = await ensureReadyWallet();

    const effectiveClient = onchainAgreement?.client ?? params.clientAddressOverride;
    if (params.requiredRole && (isRegisteredOnChain || effectiveClient)) {
      const roleCheck = resolveOnchainSignerMismatch({
        requiredRole: params.requiredRole,
        connectedAddress: account,
        clientAddress: effectiveClient,
        providerAddress: onchainAgreement?.provider,
      });
      if (roleCheck.mismatch) {
        throw new Error(roleCheck.message);
      }
    }

    let simulated: Awaited<ReturnType<typeof pc.simulateContract>> | null = null;
    const maxAttempts = params.retryUnknownAgreement ? 3 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        simulated = await pc.simulateContract({
          account,
          address: params.contractAddress,
          abi: params.abi,
          functionName: params.functionName,
          args: params.args,
          value: params.value,
          chain: xLayerTestnet,
        });
        break;
      } catch (simErr) {
        if (attempt < maxAttempts && isUnknownAgreementError(simErr)) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          continue;
        }
        throw simErr;
      }
    }

    if (!simulated) {
      throw new Error(`${params.actionLabel} simulation failed.`);
    }
    const { request } = simulated;

    let gasLimit = request.gas;
    try {
      const estimated = await pc.estimateContractGas({
        account,
        address: params.contractAddress,
        abi: params.abi,
        functionName: params.functionName,
        args: params.args,
        value: params.value,
      });
      gasLimit = (estimated * 120n) / 100n;
    } catch {
      // Keep simulated gas estimate if direct gas estimation is unavailable
    }

    try {
      const [balance, gasPrice] = await Promise.all([
        pc.getBalance({ address: account }),
        pc.getGasPrice(),
      ]);
      const requiredWei = (params.value ?? 0n) + (gasLimit ?? 250_000n) * gasPrice;
      if (balance < requiredWei) {
        throw new Error(
          `Insufficient OKB balance on X Layer Testnet (Chain 1952). Need at least ${formatOkbAmount(requiredWei)} (including gas); connected wallet holds ${formatOkbAmount(balance)}.`
        );
      }
    } catch (balErr) {
      if (balErr instanceof Error && balErr.message.includes('Insufficient OKB')) {
        throw balErr;
      }
    }

    const txHash = await wc.writeContract({
      ...request,
      account,
      chain: xLayerTestnet,
      ...(gasLimit ? { gas: gasLimit } : {}),
    });

    setPendingTxHash(txHash);
    const receipt = await pc.waitForTransactionReceipt({
      hash: txHash,
      confirmations: 1,
      timeout: 90_000,
    });
    assertSuccessfulReceipt(receipt, params.actionLabel);
    return { txHash, receipt, account };
  };

  const handleDeployContracts = async () => {
    if (!isClientView) return;
    setBusyAction('deploy');
    setPendingTxHash(null);
    setLastTxHash(null);
    setFailedTxHash(null);
    setTxError(null);
    try {
      const { walletClient: wc, publicClient: pc, account } = await ensureReadyWallet();
      const policyHash = await wc.deployContract({
        account,
        chain: xLayerTestnet,
        abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
        bytecode: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.bytecode,
      });
      setPendingTxHash(policyHash);
      const policyReceipt = assertSuccessfulReceipt(
        await pc.waitForTransactionReceipt({ hash: policyHash, confirmations: 1, timeout: 90_000 }),
        'TapeOut Policy Circuit deployment'
      );
      if (!policyReceipt.contractAddress) {
        throw new Error('TapeOutPolicyCircuit deployment did not return a contract address.');
      }

      const escrowHash = await wc.deployContract({
        account,
        chain: xLayerTestnet,
        abi: KOVA_AGREEMENT_ESCROW_ARTIFACT.abi,
        bytecode: KOVA_AGREEMENT_ESCROW_ARTIFACT.bytecode,
        args: [policyReceipt.contractAddress, 1n],
      });
      setPendingTxHash(escrowHash);
      const escrowReceipt = assertSuccessfulReceipt(
        await pc.waitForTransactionReceipt({ hash: escrowHash, confirmations: 1, timeout: 90_000 }),
        'KOVA Escrow Contract deployment'
      );
      if (!escrowReceipt.contractAddress) {
        throw new Error('KovaAgreementEscrow deployment did not return a contract address.');
      }

      saveRuntimeDeployedContracts({
        policyCircuitAddress: policyReceipt.contractAddress,
        escrowAddress: escrowReceipt.contractAddress,
        chainId: XLAYER_TESTNET_CHAIN_ID,
      });
      setContracts(getConfiguredContractAddresses());
      setLastTxHash(escrowHash);
    } catch (err) {
      if (err instanceof OnchainTxRevertedError && err.txHash) {
        setFailedTxHash(err.txHash);
      }
      setLastTxHash(null);
      setTxError(formatOnchainTxError(err, 'Unable to deploy contracts to X Layer.'));
    } finally {
      setPendingTxHash(null);
      setBusyAction(null);
    }
  };

  const remainingEscrowWei = useMemo(
    () =>
      computeEscrowFundingWei(
        onchainAgreement?.totalValue ?? totalEscrowWei,
        onchainAgreement?.escrowFunded ?? 0n
      ),
    [onchainAgreement?.totalValue, onchainAgreement?.escrowFunded, totalEscrowWei]
  );

  const handleConfirmAndFund = async () => {
    if (!isClientView) return;
    if (!contracts.escrowAddress || !contracts.policyCircuitAddress) return;

    const needsRegister = !isRegisteredOnChain;
    let resolvedClientAddress: Address | undefined = onchainAgreement?.client;

    if (needsRegister) {
      if (project.milestones.length === 0 || project.milestones.length > 50) {
        setTxError('Agreement must include between 1 and 50 milestones before registering on-chain.');
        return;
      }
      if (!isAddress(providerAddressInput.trim())) {
        setTxError('Enter a valid 0x Service Provider wallet address before registering on-chain.');
        return;
      }
      const resolvedArbiter = isAddress(arbiterAddressInput.trim())
        ? (arbiterAddressInput.trim() as Address)
        : address;
      if (!resolvedArbiter || !isAddress(resolvedArbiter)) {
        setTxError('Connect your wallet or provide a valid 0x Arbiter address.');
        return;
      }
      if (providerAddressInput.trim().toLowerCase() === address?.toLowerCase()) {
        setTxError('Service Provider address must differ from the Client signing address.');
        return;
      }
    }

    setBusyAction(needsRegister ? 'register' : 'fund');
    setPendingTxHash(null);
    setLastTxHash(null);
    setFailedTxHash(null);
    setTxError(null);

    try {
      if (needsRegister) {
        const resolvedArbiter = isAddress(arbiterAddressInput.trim())
          ? (arbiterAddressInput.trim() as Address)
          : address!;
        const amounts = project.milestones.map((m) => usdToTestnetOkbWei(m.amount));
        const dueTimestamps = project.milestones.map((m) => {
          const ts = Math.floor(new Date(m.dueDate).getTime() / 1000);
          return BigInt(
            Number.isFinite(ts) && ts > 0 ? ts : Math.floor(Date.now() / 1000) + 86400 * 14
          );
        });
        const revisionDays = Math.min(60, Math.max(1, Number(agreement?.revisionWindowDays ?? 5) || 5));
        const disputeDays = Math.min(60, Math.max(1, Number(agreement?.disputeWindowDays ?? 7) || 7));

        const regResult = await runVerifiedContractWrite({
          actionLabel: 'Agreement confirmation',
          contractAddress: contracts.escrowAddress,
          abi: escrowAbi,
          functionName: 'registerAgreement',
          args: [
            agreementId,
            agreementHash,
            providerAddressInput.trim() as Address,
            resolvedArbiter,
            amounts,
            dueTimestamps,
            revisionDays,
            disputeDays,
            contracts.policyCircuitAddress,
            1n,
          ],
        });

        resolvedClientAddress = regResult.account;
        setLastTxHash(regResult.txHash);
        await recordOnchainEvent({
          projectId: project.id,
          actionType: 'agreement_registered',
          txHash: regResult.txHash,
          contractAddress: contracts.escrowAddress,
          chainId: XLAYER_TESTNET_CHAIN_ID,
          tapeoutProcessor: contracts.policyCircuitAddress,
          tapeoutCircuitId: 1,
          agreementIdHex: agreementId,
          agreementHashHex: agreementHash,
        });
        await refetchAgreement();
        await refetchMilestones();
      }

      const targetTotal = needsRegister ? totalEscrowWei : onchainAgreement?.totalValue ?? totalEscrowWei;
      const alreadyFunded = needsRegister ? 0n : onchainAgreement?.escrowFunded ?? 0n;
      const needed = computeEscrowFundingWei(targetTotal, alreadyFunded);

      if (needed > 0n) {
        setBusyAction('fund');
        const fundResult = await runVerifiedContractWrite({
          actionLabel: 'Escrow funding',
          requiredRole: 'client',
          clientAddressOverride: resolvedClientAddress,
          retryUnknownAgreement: needsRegister,
          contractAddress: contracts.escrowAddress,
          abi: escrowAbi,
          functionName: 'fundEscrow',
          args: [agreementId],
          value: needed,
        });

        setLastTxHash(fundResult.txHash);
        await recordOnchainEvent({
          projectId: project.id,
          actionType: 'escrow_funded',
          txHash: fundResult.txHash,
          contractAddress: contracts.escrowAddress,
          chainId: XLAYER_TESTNET_CHAIN_ID,
          amountUsd: project.totalBudget,
          amountOkb: formatOkbAmount(needed),
        });
        await refetchAgreement();
        await refetchPolicyEval();
      }
    } catch (err) {
      if (err instanceof OnchainTxRevertedError && err.txHash) {
        setFailedTxHash(err.txHash);
      }
      setLastTxHash(null);
      setTxError(
        formatOnchainTxError(
          err,
          needsRegister ? 'Agreement confirmation or escrow funding failed.' : 'Escrow funding transaction failed.'
        )
      );
    } finally {
      setPendingTxHash(null);
      setBusyAction(null);
    }
  };

  const handleSubmitOnchainDeliverable = async () => {
    if (isClientView) return;
    if (!contracts.escrowAddress || !activeMilestone) return;
    setBusyAction('submit');
    setPendingTxHash(null);
    setLastTxHash(null);
    setFailedTxHash(null);
    setTxError(null);
    try {
      const proofBytes32 = bytes32FromVerificationHash(
        activeMilestone.submission?.verificationHash ??
          `${project.referenceCode}-M${activeMilestone.index}`
      );
      const artifactUri =
        activeMilestone.submission?.artifactReference ??
        `kova://${agreementCode}/milestone-${activeMilestone.index}`;

      const { txHash } = await runVerifiedContractWrite({
        actionLabel: 'Deliverable submission',
        requiredRole: 'provider',
        contractAddress: contracts.escrowAddress,
        abi: escrowAbi,
        functionName: 'submitDeliverable',
        args: [agreementId, BigInt(activeMilestoneIdx), proofBytes32, artifactUri],
      });

      setLastTxHash(txHash);
      await recordOnchainEvent({
        projectId: project.id,
        milestoneId: activeMilestone.id,
        actionType: 'deliverable_submitted',
        txHash,
        contractAddress: contracts.escrowAddress,
        chainId: XLAYER_TESTNET_CHAIN_ID,
      });
      await refetchMilestones();
      await refetchPolicyEval();
    } catch (err) {
      if (err instanceof OnchainTxRevertedError && err.txHash) {
        setFailedTxHash(err.txHash);
      }
      setLastTxHash(null);
      setTxError(formatOnchainTxError(err, 'On-chain deliverable submission failed.'));
    } finally {
      setPendingTxHash(null);
      setBusyAction(null);
    }
  };

  const handleApproveAndReleaseOnchain = async () => {
    if (!isClientView) return;
    if (!contracts.escrowAddress || !contracts.policyCircuitAddress || !activeMilestone) return;
    setBusyAction('release');
    setPendingTxHash(null);
    setLastTxHash(null);
    setFailedTxHash(null);
    setTxError(null);
    try {
      if (!activeOnchainMs?.submitted) {
        throw new Error(
          'Service Provider must submit the deliverable proof on X Layer first.'
        );
      }

      const fnName = resolveClientReleaseFunction({
        approvedOnChain: Boolean(activeOnchainMs?.approved),
      });

      const { txHash, receipt } = await runVerifiedContractWrite({
        actionLabel:
          fnName === 'approveAndReleaseMilestone'
            ? 'Approve & release milestone payment'
            : 'Milestone payment release',
        requiredRole: 'client',
        contractAddress: contracts.escrowAddress,
        abi: escrowAbi,
        functionName: fnName,
        args: [agreementId, BigInt(activeMilestoneIdx)],
      });

      const verifiedLog = extractTapeoutVerifiedFromLogs(
        receipt.logs as ReadonlyArray<{ data: Hex; topics: readonly Hex[] }>
      );
      const circuitOutputs = verifiedLog?.circuitOutput ?? '0x01';
      const packedInputs = verifiedLog?.packedInputs ?? '0x0f';

      setTapeoutCheckResult({
        milestoneIndex: activeMilestoneIdx,
        authorized: circuitOutputs === '0x01',
        packedInputs,
        circuitOutputs,
      });

      setLastTxHash(txHash);
      await recordOnchainEvent({
        projectId: project.id,
        milestoneId: activeMilestone.id,
        actionType: 'milestone_released',
        txHash,
        contractAddress: contracts.escrowAddress,
        chainId: XLAYER_TESTNET_CHAIN_ID,
        amountUsd: activeMilestone.amount,
        amountOkb: formatOkbAmount(usdToTestnetOkbWei(activeMilestone.amount)),
        tapeoutProcessor: contracts.policyCircuitAddress,
        tapeoutCircuitId: 1,
        tapeoutEvalOutput: circuitOutputs,
      });
      await refetchAgreement();
      await refetchMilestones();
      await refetchPolicyEval();
    } catch (err) {
      if (err instanceof OnchainTxRevertedError && err.txHash) {
        setFailedTxHash(err.txHash);
      }
      setLastTxHash(null);
      setTxError(formatOnchainTxError(err, 'Milestone approval and release transaction failed.'));
    } finally {
      setPendingTxHash(null);
      setBusyAction(null);
    }
  };

  const agreementReadFailedWithNetworkError = Boolean(
    agreementReadError && !isUnknownAgreementError(agreementReadError)
  );

  const {
    step1Done,
    step2Done,
    step3Done,
    step4Done,
    step5Done,
    step6Done,
    staleRecordMismatch,
  } = deriveOnchainStepStates({
    contractsConfigured: Boolean(contracts.escrowAddress),
    isRegisteredOnChain,
    isEscrowFundedOnChain,
    activeOnchainMs,
    agreementDbAnchored: agreement?.xlayerRegistryState === 'anchored_testnet',
    activeMilestoneDbHashes: {
      submitted: activeMilestone?.onchainSubmittedTxHash,
      approved: activeMilestone?.onchainApprovedTxHash,
      released: activeMilestone?.onchainReleasedTxHash,
    },
    tapeoutAuthorizedLive: Boolean(tapeoutCheckResult?.authorized || livePolicyAuthorized),
    agreementReadPending: agreementReadLoading,
    agreementReadFailedWithNetworkError,
  });

  const policyVerified = step5Done || step6Done;

  const clientRoleCheck = isRegisteredOnChain
    ? resolveOnchainSignerMismatch({
        requiredRole: 'client',
        connectedAddress: address,
        clientAddress: onchainAgreement?.client,
        providerAddress: onchainAgreement?.provider,
      })
    : { mismatch: false };
  const providerRoleCheck = isRegisteredOnChain
    ? resolveOnchainSignerMismatch({
        requiredRole: 'provider',
        connectedAddress: address,
        clientAddress: onchainAgreement?.client,
        providerAddress: onchainAgreement?.provider,
      })
    : { mismatch: false };

  const humanConditions = [
    { label: 'Agreement Confirmed', met: tap02PreviewBits.agreementActive },
    { label: 'Escrow Funded', met: tap02PreviewBits.funded },
    { label: 'Deliverable Approved', met: tap02PreviewBits.approved },
    { label: 'No Active Dispute', met: tap02PreviewBits.disputeFree },
  ];

  const fundButtonWei = remainingEscrowWei > 0n ? remainingEscrowWei : totalEscrowWei;
  const activeMilestoneLabel = activeMilestone ? `M${activeMilestone.index}` : 'M1';
  const activeMilestoneAmountLabel = activeMilestone
    ? `${formatCurrency(activeMilestone.amount)} (${formatOkbAmount(usdToTestnetOkbWei(activeMilestone.amount))})`
    : 'milestone payout';

  const stages: StageRow[] = isClientView
    ? [
        {
          num: 1,
          title: step1Done && !step2Done ? 'Fund Escrow Balance' : 'Confirm & Fund Escrow',
          description: step2Done
            ? `Agreement locked and ${formatCurrency(project.totalBudget)} (${formatOkbAmount(onchainAgreement?.escrowFunded ?? totalEscrowWei)}) funded in escrow.`
            : step1Done
            ? `Agreement confirmed. Deposit ${formatCurrency(project.totalBudget)} (${formatOkbAmount(fundButtonWei)}) into escrow (1 wallet confirmation).`
            : `Locks agreement terms & deposits ${formatCurrency(project.totalBudget)} (${formatOkbAmount(fundButtonWei)}) into escrow (2 wallet confirmations once per project; 0 for later milestones).`,
          roleHint:
            !step2Done && isRegisteredOnChain && clientRoleCheck.mismatch
              ? clientRoleCheck.message ?? null
              : null,
          done: step2Done,
          primary: !step2Done,
          button: {
            label:
              busyAction === 'register'
                ? '1/2 Confirming...'
                : busyAction === 'fund'
                ? step1Done
                  ? 'Funding...'
                  : '2/2 Funding...'
                : step2Done
                ? 'Funded'
                : step1Done
                ? `Fund ${formatOkbAmount(fundButtonWei)}`
                : 'Confirm & Fund Escrow',
            disabled:
              !contracts.escrowAddress ||
              step2Done ||
              busyAction === 'register' ||
              busyAction === 'fund',
            onClick: handleConfirmAndFund,
            icon: Lock,
          },
        },
        {
          num: 2,
          title: `Provider Deliverable Proof (${activeMilestoneLabel})`,
          description: step3Done
            ? 'Deliverable verification proof is anchored on X Layer Testnet.'
            : activeMilestone?.status === 'submitted'
            ? 'Deliverable uploaded in Milestones — awaiting Service Provider to anchor its proof on X Layer.'
            : 'Waiting for Service Provider to submit deliverable proof on X Layer Testnet.',
          roleHint: null,
          done: step3Done,
          primary: false,
          statusText: step3Done ? 'Submitted' : 'Awaiting Provider',
        },
        {
          num: 3,
          title: `Approve & Release Payment (${activeMilestoneLabel})`,
          description: step6Done
            ? `TapeOut TAP-02 policy verified (0x01) and ${activeMilestoneAmountLabel} released to the service provider.`
            : step4Done
            ? `Deliverable approved. Run TapeOut policy check and release ${activeMilestoneAmountLabel} to the service provider (1 transaction).`
            : `Approves deliverable, runs TapeOut TAP-02 policy verification, and releases ${activeMilestoneAmountLabel} in 1 transaction.`,
          roleHint:
            !step6Done && step3Done && isRegisteredOnChain && clientRoleCheck.mismatch
              ? clientRoleCheck.message ?? null
              : null,
          done: step6Done,
          primary: step2Done && step3Done && !step6Done,
          button: {
            label:
              busyAction === 'release'
                ? 'Releasing...'
                : step6Done
                ? 'Released'
                : step4Done
                ? 'Release Payment'
                : 'Approve & Release',
            disabled:
              !step2Done ||
              !step3Done ||
              step6Done ||
              Boolean(activeOnchainMs?.disputed) ||
              busyAction === 'release',
            onClick: handleApproveAndReleaseOnchain,
            icon: ShieldCheck,
          },
        },
      ]
    : [
        {
          num: 1,
          title: 'Client Agreement & Escrow Funding',
          description: step2Done
            ? `Client funded ${formatCurrency(project.totalBudget)} (${formatOkbAmount(onchainAgreement?.escrowFunded ?? totalEscrowWei)}) into X Layer escrow.`
            : step1Done
            ? 'Client confirmed the agreement on-chain and is completing the escrow deposit.'
            : 'Client initializes the agreement and deposits escrow balance on X Layer Testnet.',
          roleHint: null,
          done: step2Done,
          primary: false,
          statusText: step2Done ? 'Funded' : step1Done ? 'Awaiting Deposit' : 'Awaiting Client',
        },
        {
          num: 2,
          title: `Submit Deliverable (${activeMilestoneLabel})`,
          description:
            activeMilestone?.submission && !step3Done
              ? 'Deliverable saved in Milestones — anchor its SHA-256 verification proof on X Layer to unlock payment release.'
              : 'Record milestone deliverable verification proof on X Layer Testnet (signed by Service Provider).',
          roleHint:
            !step3Done && !step6Done && isRegisteredOnChain && providerRoleCheck.mismatch
              ? providerRoleCheck.message ?? null
              : null,
          done: step3Done,
          primary: step1Done && !step3Done && !step6Done,
          button: {
            label:
              busyAction === 'submit'
                ? 'Submitting...'
                : step6Done
                ? 'Settled'
                : step3Done
                ? 'Submitted'
                : 'Submit Deliverable',
            disabled:
              !isRegisteredOnChain ||
              step6Done ||
              (step3Done && activeMilestone?.status !== 'revision_requested') ||
              busyAction === 'submit',
            onClick: handleSubmitOnchainDeliverable,
          },
        },
        {
          num: 3,
          title: `Client Approval & Payout (${activeMilestoneLabel})`,
          description: step6Done
            ? `TapeOut policy verified (0x01) and ${activeMilestoneAmountLabel} settled to your wallet.`
            : step3Done
            ? `Awaiting Client to review and approve & release ${activeMilestoneAmountLabel} via TapeOut policy.`
            : `Unlocked after deliverable proof submission; Client approves and releases ${activeMilestoneAmountLabel}.`,
          roleHint: null,
          done: step6Done,
          primary: false,
          statusText: step6Done ? 'Released' : step4Done ? 'Releasing' : 'Awaiting Client',
        },
      ];

  return (
    <Card>
      <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle className="text-base">Escrow Settlement &amp; Payout Flow</CardTitle>
            <StatusLabel
              tone={policyVerified ? 'success' : contracts.escrowAddress ? 'cobalt' : 'neutral'}
              label={
                policyVerified
                  ? 'TapeOut Policy Verified'
                  : contracts.escrowAddress
                  ? 'X Layer Testnet Ready'
                  : 'Setup Required'
              }
            />
          </div>
          <CardDescription className="mt-0.5">
            {activeMilestone
              ? `Current milestone: ${activeMilestone.title} (${formatCurrency(activeMilestone.amount)})`
              : 'All milestones settled'}
            {onchainAgreement
              ? ` · Escrow funded: ${formatOkbAmount(onchainAgreement.escrowFunded)}`
              : ''}
          </CardDescription>
        </div>

        <button
          type="button"
          onClick={() => setShowTechnicalDetails((v) => !v)}
          aria-expanded={showTechnicalDetails}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B6E76] hover:text-[#14161A] cursor-pointer shrink-0"
        >
          <span>{showTechnicalDetails ? 'Hide Technical Details' : 'Technical Details'}</span>
          {showTechnicalDetails ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </CardHeader>

      <CardContent className="p-0">
        {!contracts.escrowAddress && isClientView && (
          <div className="px-5 py-4 border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#14161A]">
                Deploy Escrow &amp; Policy Contracts to X Layer Testnet
              </p>
              <p className="text-xs text-[#6B6E76]">
                Connect an X Layer Testnet wallet to deploy contracts for this workspace.
              </p>
            </div>
            <Button
              variant="cobalt"
              size="sm"
              disabled={busyAction === 'deploy'}
              onClick={handleDeployContracts}
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>{busyAction === 'deploy' ? 'Deploying...' : 'Deploy Contracts'}</span>
            </Button>
          </div>
        )}

        {!contracts.escrowAddress && !isClientView && (
          <div className="px-5 py-4 border-b border-[#E2E0DA] text-xs text-[#6B6E76]">
            Escrow contracts are not configured for this workspace yet. Awaiting Client setup.
          </div>
        )}

        {/* Bound Wallets or Setup Notices */}
        {contracts.escrowAddress && isRegisteredOnChain && onchainAgreement && (
          <div className="px-5 py-2.5 border-b border-[#E2E0DA] bg-[#F3F2EE]/50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B6E76]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
              <span>
                Client:{' '}
                <strong className="text-[#14161A]">
                  {onchainAgreement.client.slice(0, 6)}…{onchainAgreement.client.slice(-4)}
                </strong>
              </span>
              <span>
                Provider:{' '}
                <strong className="text-[#14161A]">
                  {onchainAgreement.provider.slice(0, 6)}…{onchainAgreement.provider.slice(-4)}
                </strong>
              </span>
            </div>
            {address && (
              <span className="font-mono">
                Connected:{' '}
                <strong className="text-[#14161A]">
                  {address.toLowerCase() === onchainAgreement.client.toLowerCase()
                    ? 'Client Wallet'
                    : address.toLowerCase() === onchainAgreement.provider.toLowerCase()
                    ? 'Provider Wallet'
                    : `${address.slice(0, 6)}…${address.slice(-4)} (Other)`}
                </strong>
              </span>
            )}
          </div>
        )}

        {contracts.escrowAddress && !isRegisteredOnChain && !isClientView && (
          <div className="px-5 py-3 border-b border-[#E2E0DA] bg-[#F3F2EE]/50 text-xs text-[#6B6E76]">
            The Client initializes the on-chain escrow agreement and funds the balance. Once
            funded, you can submit your milestone deliverable proof below.
          </div>
        )}

        {staleRecordMismatch && (
          <div
            role="status"
            className="px-5 py-3 border-b border-[#E2E0DA] bg-[#FEF3C7]/45 flex items-start gap-2.5 text-xs text-[#92400E]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Live X Layer Testnet contract state shows pending confirmation for this step.
              Previously recorded entries did not settle on the active contract — execute the
              pending step below to complete settlement on-chain.
            </span>
          </div>
        )}

        {agreementReadFailedWithNetworkError && (
          <div
            role="status"
            className="px-5 py-3 border-b border-[#E2E0DA] bg-[#FEF3C7]/45 flex items-start gap-2.5 text-xs text-[#92400E]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Unable to reach X Layer Testnet RPC to verify contract state right now. Retry in a
              moment before signing transactions.
            </span>
          </div>
        )}

        {/* Active Transaction Status / Error Banners */}
        {(pendingTxHash ||
          (lastTxHash && !pendingTxHash) ||
          (failedTxHash && !pendingTxHash) ||
          txError) && (
          <div className="border-b border-[#E2E0DA] px-5 py-3.5 space-y-2.5 bg-white/80">
            {pendingTxHash && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7]/45 px-3.5 py-2.5 text-xs">
                <span className="font-mono text-[#92400E]">
                  Transaction pending: {pendingTxHash.slice(0, 12)}…{pendingTxHash.slice(-6)}
                </span>
                <a
                  href={getXLayerExplorerTxUrl(pendingTxHash, XLAYER_TESTNET_CHAIN_ID)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#3D5BFF] hover:underline"
                >
                  <span>View on OKLink</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}

            {lastTxHash && !pendingTxHash && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#15803D]/30 bg-[#DCFCE7]/35 px-3.5 py-2.5 text-xs">
                <span className="font-mono text-[#166534]">
                  Confirmed: {lastTxHash.slice(0, 12)}…{lastTxHash.slice(-6)}
                </span>
                <div className="flex items-center gap-3">
                  <a
                    href={getXLayerExplorerTxUrl(lastTxHash, XLAYER_TESTNET_CHAIN_ID)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#3D5BFF] hover:underline"
                  >
                    <span>OKLink</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={getOkxExplorerTxUrl(lastTxHash, XLAYER_TESTNET_CHAIN_ID)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#3D5BFF] hover:underline"
                  >
                    <span>OKX Explorer</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}

            {failedTxHash && !pendingTxHash && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#991B1B]/30 bg-[#FEE2E2]/45 px-3.5 py-2.5 text-xs">
                <span className="font-mono text-[#991B1B]">
                  Reverted on X Layer: {failedTxHash.slice(0, 12)}…{failedTxHash.slice(-6)}
                </span>
                <div className="flex items-center gap-3">
                  <a
                    href={getXLayerExplorerTxUrl(failedTxHash, XLAYER_TESTNET_CHAIN_ID)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#991B1B] hover:underline"
                  >
                    <span>OKLink</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={getOkxExplorerTxUrl(failedTxHash, XLAYER_TESTNET_CHAIN_ID)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#991B1B] hover:underline"
                  >
                    <span>OKX Explorer</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}

            {txError && (
              <div
                role="alert"
                className="rounded-md border border-[#991B1B]/25 bg-[#FEE2E2]/45 px-3.5 py-2.5 text-xs font-medium text-[#991B1B]"
              >
                {txError}
              </div>
            )}
          </div>
        )}

        {/* Party Wallet Binding (Client-only before agreement registration) */}
        {contracts.escrowAddress && !isRegisteredOnChain && isClientView && (
          <div className="px-5 py-4 border-b border-[#E2E0DA] grid grid-cols-1 md:grid-cols-2 gap-4 bg-white/70">
            <div>
              <Label htmlFor="xlayer-provider-addr">Service Provider Wallet Address</Label>
              <Input
                id="xlayer-provider-addr"
                value={providerAddressInput}
                onChange={(e) => setProviderAddressInput(e.target.value)}
                placeholder="0x... (payout recipient)"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <Label htmlFor="xlayer-arbiter-addr">Dispute Arbiter Wallet (Optional)</Label>
              <Input
                id="xlayer-arbiter-addr"
                value={arbiterAddressInput}
                onChange={(e) => setArbiterAddressInput(e.target.value)}
                placeholder={address ?? 'Defaults to connected wallet'}
                className="font-mono text-xs"
              />
            </div>
          </div>
        )}

        {/* Role-Gated 3-Stage Settlement Flow */}
        <div className="divide-y divide-[#EAE8E2]">
          {stages.map((stage) => {
            const StageIcon = stage.button?.icon;
            return (
              <div
                key={stage.num}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={cn(
                      'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-semibold',
                      stage.done
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : stage.primary
                        ? 'bg-[#3D5BFF] text-white'
                        : 'bg-[#EAE8E2] text-[#3A3D44]'
                    )}
                  >
                    {stage.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : stage.num}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#14161A]">{stage.title}</p>
                    <p className="text-xs text-[#6B6E76]">{stage.description}</p>
                    {stage.roleHint && (
                      <p className="mt-1 text-[11px] font-medium text-[#92400E]">
                        {stage.roleHint}
                      </p>
                    )}
                  </div>
                </div>

                {stage.button ? (
                  <Button
                    variant={stage.done ? 'outline' : stage.primary ? 'cobalt' : 'outline'}
                    size="sm"
                    disabled={stage.button.disabled}
                    onClick={stage.button.onClick}
                    className="shrink-0"
                  >
                    {StageIcon && <StageIcon className="h-3.5 w-3.5" />}
                    <span>{stage.button.label}</span>
                  </Button>
                ) : (
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 text-xs font-medium shrink-0 px-2.5 py-1 rounded border',
                      stage.done
                        ? 'border-[#15803D]/25 bg-[#DCFCE7]/50 text-[#15803D]'
                        : 'border-[#E2E0DA] bg-[#F3F2EE]/60 text-[#6B6E76]'
                    )}
                  >
                    {stage.done && <CheckCircle2 className="h-3.5 w-3.5" />}
                    <span>{stage.statusText}</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Plain-Language TapeOut Verification Indicator (Read-only status for both roles) */}
        <div className="border-t border-[#E2E0DA] px-5 py-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={cn(
                  'h-4 w-4 shrink-0',
                  policyVerified ? 'text-[#15803D]' : 'text-[#3D5BFF]'
                )}
              />
              <span className="text-xs font-semibold text-[#14161A]">
                TapeOut Release Policy Check
              </span>
            </div>
            <span
              className={cn(
                'text-xs font-medium',
                livePolicyEvalError
                  ? 'text-[#991B1B]'
                  : policyVerified
                  ? 'text-[#15803D]'
                  : 'text-[#6B6E76]'
              )}
            >
              {livePolicyEvalError
                ? 'Unable to verify on X Layer Testnet'
                : livePolicyEvalLoading
                ? 'Checking policy conditions...'
                : policyVerified
                ? 'All release conditions met — payment authorized'
                : step3Done && !step4Done
                ? isClientView
                  ? 'Approval & TAP-02 verification run automatically when you click Approve & Release'
                  : 'Awaiting Client Approve & Release (runs TAP-02 check automatically)'
                : 'Waiting for remaining release conditions'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {humanConditions.map((cond) => (
              <div
                key={cond.label}
                className={cn(
                  'flex items-center gap-2',
                  cond.met ? 'text-[#14161A] font-medium' : 'text-[#6B6E76]'
                )}
              >
                {cond.met ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0 text-[#A3A7B2]" />
                )}
                <span>{cond.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Optional Expandable Technical Details */}
        {showTechnicalDetails && (
          <div className="border-t border-[#E2E0DA] bg-[#F3F2EE]/60 px-5 py-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <p className="text-[#6B6E76]">Agreement ID</p>
                <p className="font-mono text-[11px] text-[#14161A] break-all">{agreementId}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[#6B6E76]">Canonical Agreement Hash</p>
                <p className="font-mono text-[11px] text-[#14161A] break-all">{agreementHash}</p>
              </div>
              {contracts.escrowAddress && (
                <div className="space-y-1">
                  <p className="text-[#6B6E76]">Escrow Contract (X Layer 1952)</p>
                  <a
                    href={getXLayerExplorerAddressUrl(
                      contracts.escrowAddress,
                      XLAYER_TESTNET_CHAIN_ID
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[#3D5BFF] hover:underline break-all"
                  >
                    <span>{contracts.escrowAddress}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              )}
              {contracts.policyCircuitAddress && (
                <div className="space-y-1">
                  <p className="text-[#6B6E76]">
                    TAP-02 Policy Evaluator (Testnet Custom Circuit #
                    {onchainAgreement ? String(onchainAgreement.policyCircuitId) : '1'})
                  </p>
                  <a
                    href={getXLayerExplorerAddressUrl(
                      contracts.policyCircuitAddress,
                      XLAYER_TESTNET_CHAIN_ID
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[#3D5BFF] hover:underline break-all"
                  >
                    <span>{contracts.policyCircuitAddress}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              )}
            </div>

            <div className="border-t border-[#E2E0DA] pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-[#14161A]">
                    TAP-02 6-NAND Circuit Evaluation (On-Chain Payout Gate)
                  </span>
                  <p className="text-[11px] text-[#6B6E76]">
                    Uses custom Testnet evaluator implementing ITapeOutProcessor.eval (official
                    TapeOut ProcessorFactory operates on X Layer Mainnet 196).
                  </p>
                </div>
                <span className="font-mono text-[11px] text-[#3A3D44]">
                  {tapeoutCheckResult
                    ? `verifyTapeOutPolicy(${tapeoutCheckResult.packedInputs}) → ${tapeoutCheckResult.circuitOutputs}`
                    : livePolicyEvalHex
                    ? `eval(${tap02PreviewBits.packedInputs}) → ${livePolicyEvalHex}`
                    : `packedInputs: ${tap02PreviewBits.packedInputs}`}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                {KOVA_POLICY_NETLIST_GATES.map((gate) => {
                  const bitActive =
                    gate.bit === 0
                      ? tap02PreviewBits.agreementActive
                      : gate.bit === 1
                      ? tap02PreviewBits.funded
                      : gate.bit === 2
                      ? tap02PreviewBits.approved
                      : tap02PreviewBits.disputeFree;
                  return (
                    <div
                      key={gate.bit}
                      className="rounded border border-[#E2E0DA] bg-white px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-[#6B6E76]">
                          bit[{gate.bit}] · sig {gate.signal}
                        </span>
                        <span
                          className={
                            bitActive ? 'font-semibold text-[#15803D]' : 'text-[#8A8D95]'
                          }
                        >
                          {bitActive ? '1' : '0'}
                        </span>
                      </div>
                      <p className="mt-1 font-medium text-[#14161A]">{gate.name}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {!isConnected && (
          <div className="border-t border-[#E2E0DA] px-5 py-3.5 flex items-center gap-2 text-xs text-[#6B6E76]">
            <Wallet className="h-3.5 w-3.5 text-[#3D5BFF] shrink-0" />
            <span>Connect your wallet in the top bar to sign escrow transactions.</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
