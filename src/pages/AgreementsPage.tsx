import React, { useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, ExternalLink, ShieldCheck } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { AgreementStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { formatCurrency, formatDate } from '../lib/utils';
import { getXLayerExplorerTxUrl, isValidTxHash, XLAYER_TESTNET_CHAIN_ID } from '../services';

export function AgreementsPage() {
  const { agreements, navigate } = useKova();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleDetails = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <AppShell breadcrumb={['Workspace', 'Agreements']}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Agreements</h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Active work agreements, milestone conditions, and payout verification status.
          </p>
        </div>

        {agreements.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#14161A]">No active agreements yet</p>
              <p className="text-xs text-[#6B6E76]">
                Accept a proposal to generate an enforceable work agreement.
              </p>
              <Button variant="outline" size="sm" onClick={() => navigate('/proposals')}>
                View Proposals
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {agreements.map((agr) => {
              const showTech = Boolean(expandedIds[agr.id]);
              return (
                <Card key={agr.id}>
                  <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#6B6E76]">
                        <span className="font-mono font-medium">{agr.agreementCode}</span>
                        <span>·</span>
                        <AgreementStatusDisplay status={agr.status} />
                        <span>·</span>
                        <span className="font-mono">Effective {formatDate(agr.effectiveDate)}</span>
                      </div>
                      <CardTitle className="text-base">{agr.projectTitle}</CardTitle>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <p className="font-mono text-base font-semibold tabular-nums text-[#14161A]">
                          {formatCurrency(agr.totalValue)}
                        </p>
                        <p className="text-xs text-[#6B6E76]">{agr.milestoneCount} milestones</p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => navigate(`/projects/${agr.projectId}`)}
                      >
                        <span>Open Project</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div>
                        <p className="text-[#6B6E76]">Client</p>
                        <p className="mt-1 font-medium text-[#14161A]">{agr.clientName}</p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76]">Service Provider</p>
                        <p className="mt-1 font-medium text-[#14161A]">{agr.providerName}</p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76]">Policy Windows</p>
                        <p className="mt-1 font-medium text-[#14161A]">
                          {agr.revisionWindowDays}d revision · {agr.disputeWindowDays}d dispute
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-[#EAE8E2] pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs">
                        <ShieldCheck
                          className={
                            agr.tapeoutPolicyState === 'verified_tap02'
                              ? 'h-4 w-4 text-[#15803D] shrink-0'
                              : 'h-4 w-4 text-[#3D5BFF] shrink-0'
                          }
                        />
                        <span className="font-medium text-[#14161A]">
                          {agr.tapeoutPolicyState === 'verified_tap02'
                            ? 'TapeOut Policy Verified'
                            : 'TapeOut Policy Configured'}
                        </span>
                        <span className="text-[#6B6E76]">
                          ·{' '}
                          {agr.xlayerRegistryState === 'anchored_testnet'
                            ? 'Confirmed on X Layer'
                            : 'Ready for X Layer confirmation'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleDetails(agr.id)}
                        aria-expanded={showTech}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#6B6E76] hover:text-[#14161A] cursor-pointer"
                      >
                        <span>{showTech ? 'Hide details' : 'Terms & technical details'}</span>
                        {showTech ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {showTech && (
                      <div className="border-t border-[#EAE8E2] pt-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        <div>
                          <p className="font-medium text-[#6B6E76] mb-1.5">Agreement Conditions</p>
                          <ul className="space-y-1 text-[#3A3D44]">
                            {agr.policyConditions.map((cond, idx) => (
                              <li key={idx}>• {cond}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="space-y-1.5">
                          <p className="font-medium text-[#6B6E76]">On-Chain Reference</p>
                          {isValidTxHash(agr.xlayerRegistryTxHash) ? (
                            <a
                              href={getXLayerExplorerTxUrl(
                                agr.xlayerRegistryTxHash,
                                XLAYER_TESTNET_CHAIN_ID
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#3D5BFF] hover:underline"
                            >
                              <span>
                                Registry Tx {agr.xlayerRegistryTxHash.slice(0, 10)}…
                                {agr.xlayerRegistryTxHash.slice(-6)}
                              </span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <p className="text-[#6B6E76]">
                              Not anchored on-chain yet. Open project Payments tab to register.
                            </p>
                          )}
                          {agr.tapeoutCircuitRef && (
                            <p className="font-mono text-[11px] text-[#6B6E76] break-all">
                              Processor: {agr.tapeoutCircuitRef}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
