import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  RefreshCw,
  Rocket,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  useAccount,
  usePublicClient,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import { getPublicClient, getWalletClient } from 'wagmi/actions';
import { isAddress, type Address } from 'viem';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label, Select } from '../components/ui/input';
import { StatusLabel, Switch } from '../components/ui/primitives';
import { useKova } from '../context/KovaContext';
import {
  KOVA_AGREEMENT_ESCROW_ARTIFACT,
  TAPE_OUT_POLICY_CIRCUIT_ARTIFACT,
} from '../contracts/kovaArtifacts';
import {
  assertSuccessfulReceipt,
  clearRuntimeDeployedContracts,
  formatOnchainTxError,
  formatWalletConnectionError,
  getConfiguredContractAddresses,
  getSupabaseConfigStatus,
  getXLayerExplorerAddressUrl,
  getXLayerExplorerTxUrl,
  getXLayerReadinessStatus,
  inspectXLayerMainnetTapeOut,
  saveRuntimeDeployedContracts,
  TAPEOUT_ECOSYSTEM_REFS,
  wagmiConfig,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_TESTNET_CHAIN_ID,
  xLayerTestnet,
  type TapeOutMainnetSnapshot,
} from '../services';

export function SettingsPage() {
  const { settings, updateSettings, resetDemoWorkspace, dataSource } = useKova();
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [showNetworkTechnical, setShowNetworkTechnical] = useState(false);

  const { address, chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: XLAYER_TESTNET_CHAIN_ID });
  const { data: walletClient } = useWalletClient({ chainId: XLAYER_TESTNET_CHAIN_ID });

  const [contracts, setContracts] = useState(getConfiguredContractAddresses);
  const [deploying, setDeploying] = useState(false);
  const [deployTxHash, setDeployTxHash] = useState<string | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [manualPolicyAddr, setManualPolicyAddr] = useState('');
  const [manualEscrowAddr, setManualEscrowAddr] = useState('');

  const [mainnetLoading, setMainnetLoading] = useState(false);
  const [mainnetError, setMainnetError] = useState<string | null>(null);
  const [mainnetSnapshot, setMainnetSnapshot] = useState<TapeOutMainnetSnapshot | null>(null);

  const supabaseStatus = getSupabaseConfigStatus();
  const xlayerStatus = getXLayerReadinessStatus();

  const handleReset = () => {
    resetDemoWorkspace();
    setResetNotice('Workspace demonstration records restored.');
    window.setTimeout(() => setResetNotice(null), 3500);
  };

  const handleWalletDeploy = async () => {
    setDeployError(null);
    setDeployTxHash(null);
    try {
      if (!isConnected || !address) {
        throw new Error('Connect MetaMask or OKX Wallet in the top bar first.');
      }
      if (chainId !== XLAYER_TESTNET_CHAIN_ID) {
        try {
          await switchChainAsync({ chainId: XLAYER_TESTNET_CHAIN_ID });
        } catch (switchErr) {
          throw new Error(formatWalletConnectionError(switchErr));
        }
      }
      const wc =
        (await getWalletClient(wagmiConfig, { chainId: XLAYER_TESTNET_CHAIN_ID }).catch(
          () => undefined
        )) ?? walletClient;
      const pc =
        publicClient ?? getPublicClient(wagmiConfig, { chainId: XLAYER_TESTNET_CHAIN_ID });

      if (!wc || !pc) {
        throw new Error('Wallet client is still initializing. Try again.');
      }
      const signerAddress = wc.account?.address ?? address;

      setDeploying(true);
      const policyHash = await wc.deployContract({
        account: signerAddress,
        chain: xLayerTestnet,
        abi: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi,
        bytecode: TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.bytecode,
      });
      const policyReceipt = assertSuccessfulReceipt(
        await pc.waitForTransactionReceipt({ hash: policyHash, confirmations: 1, timeout: 90_000 }),
        'TapeOut Policy Circuit deployment'
      );
      if (!policyReceipt.contractAddress) {
        throw new Error('TapeOutPolicyCircuit deployment returned no contract address.');
      }

      const escrowHash = await wc.deployContract({
        account: signerAddress,
        chain: xLayerTestnet,
        abi: KOVA_AGREEMENT_ESCROW_ARTIFACT.abi,
        bytecode: KOVA_AGREEMENT_ESCROW_ARTIFACT.bytecode,
        args: [policyReceipt.contractAddress, 1n],
      });
      const escrowReceipt = assertSuccessfulReceipt(
        await pc.waitForTransactionReceipt({ hash: escrowHash, confirmations: 1, timeout: 90_000 }),
        'KOVA Escrow Contract deployment'
      );
      if (!escrowReceipt.contractAddress) {
        throw new Error('KovaAgreementEscrow deployment returned no contract address.');
      }

      saveRuntimeDeployedContracts({
        policyCircuitAddress: policyReceipt.contractAddress,
        escrowAddress: escrowReceipt.contractAddress,
        chainId: XLAYER_TESTNET_CHAIN_ID,
      });
      setContracts(getConfiguredContractAddresses());
      setDeployTxHash(escrowHash);
    } catch (err) {
      setDeployError(formatOnchainTxError(err, 'X Layer contract deployment failed.'));
    } finally {
      setDeploying(false);
    }
  };

  const handleSaveManualContracts = (e: React.FormEvent) => {
    e.preventDefault();
    setDeployError(null);
    const p = manualPolicyAddr.trim();
    const es = manualEscrowAddr.trim();
    if (!isAddress(p) || !isAddress(es)) {
      setDeployError('Both contract addresses must be valid 0x addresses.');
      return;
    }
    saveRuntimeDeployedContracts({
      policyCircuitAddress: p as Address,
      escrowAddress: es as Address,
      chainId: XLAYER_TESTNET_CHAIN_ID,
    });
    setContracts(getConfiguredContractAddresses());
    setManualPolicyAddr('');
    setManualEscrowAddr('');
  };

  const handleClearRuntimeContracts = () => {
    clearRuntimeDeployedContracts();
    setContracts(getConfiguredContractAddresses());
    setDeployTxHash(null);
  };

  const handleInspectMainnet = async () => {
    setMainnetLoading(true);
    setMainnetError(null);
    try {
      const snap = await inspectXLayerMainnetTapeOut(0, 1);
      setMainnetSnapshot(snap);
    } catch (err) {
      setMainnetError(
        err instanceof Error ? err.message : 'Failed to query X Layer Mainnet (196).'
      );
    } finally {
      setMainnetLoading(false);
    }
  };

  return (
    <AppShell breadcrumb={['Account', 'Settings']}>
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Settings</h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Notification preferences, default agreement terms, and optional network configuration.
          </p>
        </div>

        {/* Notifications */}
        <Card>
          <CardHeader className="border-b border-[#E2E0DA]">
            <CardTitle>Notification Preferences</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-[#EAE8E2] py-1">
            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#14161A]">Counteroffer Alerts</p>
                <p className="text-xs text-[#6B6E76]">
                  Notify when a counterparty submits a new proposal revision.
                </p>
              </div>
              <Switch
                ariaLabel="Toggle counteroffer alerts"
                checked={settings.counterofferAlerts}
                onCheckedChange={(v) => updateSettings({ counterofferAlerts: v })}
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#14161A]">Milestone Delivery Alerts</p>
                <p className="text-xs text-[#6B6E76]">
                  Notify when deliverables are submitted or payments are released.
                </p>
              </div>
              <Switch
                ariaLabel="Toggle milestone alerts"
                checked={settings.milestoneAlerts}
                onCheckedChange={(v) => updateSettings({ milestoneAlerts: v })}
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#14161A]">Dispute Alerts</p>
                <p className="text-xs text-[#6B6E76]">
                  Notify immediately when a milestone enters dispute hold.
                </p>
              </div>
              <Switch
                ariaLabel="Toggle dispute alerts"
                checked={settings.disputeAlerts}
                onCheckedChange={(v) => updateSettings({ disputeAlerts: v })}
              />
            </div>
          </CardContent>
        </Card>

        {/* Agreement Defaults */}
        <Card>
          <CardHeader className="border-b border-[#E2E0DA]">
            <CardTitle>Default Agreement Terms</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="set-rev-days">Revision Window (Days)</Label>
              <Input
                id="set-rev-days"
                type="number"
                min={1}
                max={60}
                value={settings.defaultRevisionDays}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  const clamped = Number.isFinite(raw) ? Math.min(60, Math.max(1, Math.round(raw))) : 5;
                  updateSettings({ defaultRevisionDays: clamped });
                }}
              />
            </div>
            <div>
              <Label htmlFor="set-dsp-days">Dispute Window (Days)</Label>
              <Input
                id="set-dsp-days"
                type="number"
                min={1}
                max={60}
                value={settings.defaultDisputeDays}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  const clamped = Number.isFinite(raw) ? Math.min(60, Math.max(1, Math.round(raw))) : 7;
                  updateSettings({ defaultDisputeDays: clamped });
                }}
              />
            </div>
            <div>
              <Label htmlFor="set-currency">Display Currency</Label>
              <Select
                id="set-currency"
                value={settings.defaultCurrency}
                onChange={(e) =>
                  updateSettings({ defaultCurrency: e.target.value as 'USD' | 'USDC' })
                }
              >
                <option value="USD">USD</option>
                <option value="USDC">USDC</option>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Workspace & Settlement Connections (Technical details tucked cleanly behind disclosure) */}
        <Card>
          <CardHeader className="border-b border-[#E2E0DA] flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Settlement &amp; Network Configuration</CardTitle>
              <CardDescription>
                Workspace persistence and X Layer Testnet contract settings.
              </CardDescription>
            </div>
            <button
              type="button"
              onClick={() => setShowNetworkTechnical((v) => !v)}
              aria-expanded={showNetworkTechnical}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer shrink-0"
            >
              <span>{showNetworkTechnical ? 'Hide Technical Details' : 'Configure & Inspect'}</span>
              {showNetworkTechnical ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </CardHeader>

          <CardContent className="divide-y divide-[#EAE8E2] py-1">
            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#14161A]">Account &amp; Data Storage</p>
                <p className="text-xs text-[#6B6E76]">
                  {dataSource === 'supabase'
                    ? 'Synced with your authenticated database session.'
                    : supabaseStatus.configured
                    ? 'Configured and ready upon sign in.'
                    : 'Using local preview storage.'}
                </p>
              </div>
              <StatusLabel
                tone={
                  dataSource === 'supabase'
                    ? 'success'
                    : supabaseStatus.configured
                    ? 'cobalt'
                    : 'neutral'
                }
                label={dataSource === 'supabase' ? 'Connected' : 'Ready'}
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#14161A]">
                  Escrow Settlement &amp; TapeOut Policy
                </p>
                <p className="text-xs text-[#6B6E76]">
                  {contracts.escrowAddress
                    ? 'X Layer Testnet contracts configured for milestone escrow releases.'
                    : 'Contracts can be deployed or linked below.'}
                </p>
              </div>
              <StatusLabel
                tone={contracts.escrowAddress ? 'success' : 'cobalt'}
                label={contracts.escrowAddress ? 'Configured' : 'Setup Needed'}
              />
            </div>

            {showNetworkTechnical && (
              <div className="py-4 space-y-5 text-xs">
                {/* Contract Addresses or Deploy */}
                {contracts.escrowAddress && contracts.policyCircuitAddress ? (
                  <div className="space-y-2 rounded-md border border-[#E2E0DA] bg-[#F3F2EE]/50 p-3.5">
                    <p className="font-medium text-[#14161A]">
                      X Layer Testnet (Chain {XLAYER_TESTNET_CHAIN_ID}) · RPC:{' '}
                      <span className="font-mono font-normal text-[#6B6E76]">
                        {xlayerStatus.rpcUrl}
                      </span>
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#6B6E76]">KovaAgreementEscrow:</span>
                      <a
                        href={getXLayerExplorerAddressUrl(
                          contracts.escrowAddress,
                          XLAYER_TESTNET_CHAIN_ID
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#3D5BFF] hover:underline"
                      >
                        <span>{contracts.escrowAddress}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#6B6E76]">TapeOutPolicyCircuit (Testnet TAP-02 Evaluator):</span>
                      <a
                        href={getXLayerExplorerAddressUrl(
                          contracts.policyCircuitAddress,
                          XLAYER_TESTNET_CHAIN_ID
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#3D5BFF] hover:underline"
                      >
                        <span>{contracts.policyCircuitAddress}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    {contracts.source === 'runtime_wallet_deploy' && (
                      <div className="pt-1 flex justify-end">
                        <Button variant="ghost" size="sm" onClick={handleClearRuntimeContracts}>
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Clear Runtime Addresses</span>
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE]/60 p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-[#3A3D44]">
                        Deploy KOVA contracts with your X Layer Testnet wallet or enter existing
                        addresses below.
                      </p>
                      <Button
                        variant="cobalt"
                        size="sm"
                        disabled={deploying}
                        onClick={handleWalletDeploy}
                      >
                        <Rocket className="h-3.5 w-3.5" />
                        <span>{deploying ? 'Deploying...' : 'Deploy Contracts (1952)'}</span>
                      </Button>
                    </div>

                    <form
                      onSubmit={handleSaveManualContracts}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#E2E0DA]"
                    >
                      <Input
                        value={manualPolicyAddr}
                        onChange={(e) => setManualPolicyAddr(e.target.value)}
                        placeholder="TapeOutPolicyCircuit 0x..."
                        className="font-mono text-xs"
                      />
                      <Input
                        value={manualEscrowAddr}
                        onChange={(e) => setManualEscrowAddr(e.target.value)}
                        placeholder="KovaAgreementEscrow 0x..."
                        className="font-mono text-xs"
                      />
                      <Button type="submit" variant="outline" size="sm">
                        Save Addresses
                      </Button>
                    </form>
                  </div>
                )}

                {deployTxHash && (
                  <a
                    href={getXLayerExplorerTxUrl(deployTxHash, XLAYER_TESTNET_CHAIN_ID)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-[#15803D] hover:underline"
                  >
                    <span>Deployed: {deployTxHash}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {deployError && (
                  <p role="alert" className="font-medium text-[#991B1B]">
                    {deployError}
                  </p>
                )}

                {/* Mainnet TapeOut Protocol Inspector */}
                <div className="border-t border-[#EAE8E2] pt-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4 text-[#3D5BFF]" />
                        <span className="font-medium text-[#14161A]">
                          TapeOut X Layer Mainnet (196) Official Registry Inspector
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6B6E76]">
                        Official TapeKit contracts are deployed on Mainnet (196); Testnet (1952) uses the custom TAP-02 evaluator above.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={mainnetLoading}
                      onClick={handleInspectMainnet}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${mainnetLoading ? 'animate-spin' : ''}`}
                      />
                      <span>{mainnetLoading ? 'Querying...' : 'Inspect Live Protocol'}</span>
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    <div>
                      <p className="text-[#6B6E76]">TapeKit ProcessorFactory (Chain 196)</p>
                      <a
                        href={getXLayerExplorerAddressUrl(
                          TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.processorFactory,
                          XLAYER_MAINNET_CHAIN_ID
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#3D5BFF] hover:underline"
                      >
                        <span>{TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.processorFactory}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div>
                      <p className="text-[#6B6E76]">ContainerOpener (ERC-6551)</p>
                      <p className="font-mono text-[#14161A] truncate">
                        {TAPEOUT_ECOSYSTEM_REFS.xlayerMainnet.containerOpener}
                      </p>
                    </div>
                  </div>

                  {mainnetSnapshot && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-md border border-[#15803D]/30 bg-[#DCFCE7]/30 p-3 font-mono text-[11px]">
                      <div>
                        <p className="text-[#6B6E76] font-sans">Deployed CPUs</p>
                        <p className="mt-0.5 text-sm font-semibold text-[#14161A]">
                          {mainnetSnapshot.cpuCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76] font-sans">CPU #0 Circuits</p>
                        <p className="mt-0.5 text-sm font-semibold text-[#14161A]">
                          {mainnetSnapshot.nextCircuitId - 1}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76] font-sans">Circuit #1 Gates</p>
                        <p className="mt-0.5 text-sm font-semibold text-[#14161A]">
                          {mainnetSnapshot.sampleCircuitInfo
                            ? `${mainnetSnapshot.sampleCircuitInfo.gateCount} (${mainnetSnapshot.sampleCircuitInfo.nIn}in/${mainnetSnapshot.sampleCircuitInfo.nOut}out)`
                            : 'N/A'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76] font-sans">DeWEB Domain</p>
                        <p className="mt-0.5 text-sm font-semibold text-[#3D5BFF]">
                          {mainnetSnapshot.dewebName}
                        </p>
                      </div>
                    </div>
                  )}

                  {mainnetError && (
                    <p role="alert" className="font-medium text-[#991B1B]">
                      {mainnetError}
                    </p>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {dataSource !== 'supabase' && (
          <Card>
            <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[#14161A]">Reset Demonstration Data</p>
                <p className="text-xs text-[#6B6E76]">
                  Restore preview proposals, projects, transactions, and disputes to initial values.
                </p>
                {resetNotice && (
                  <p role="status" className="mt-1 text-xs font-medium text-[#15803D]">
                    {resetNotice}
                  </p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={handleReset}>
                <RotateCcw className="h-4 w-4" />
                <span>Reset Workspace</span>
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
