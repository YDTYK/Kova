import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  ExternalLink,
  Paperclip,
  Scale,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { ModalDialog } from '../components/ui/dialog';
import { Input, Label, Select, Textarea } from '../components/ui/input';
import {
  AgreementStatusDisplay,
  DisputeStatusDisplay,
  MilestoneStatusDisplay,
  ProjectStatusDisplay,
  TransactionStatusDisplay,
  formatTransactionType,
} from '../components/ui/status-helpers';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { OnChainEscrowPanel } from '../components/web3/OnChainEscrowPanel';
import { useKova } from '../context/KovaContext';
import {
  calculateProjectProgress,
  canTransitionMilestone,
  evaluateMilestoneReleasePreview,
  resolveProjectParticipantRole,
} from '../lib/kova-rules';
import { cn, formatCurrency, formatDate, formatShortDate } from '../lib/utils';
import {
  getOkxExplorerTxUrl,
  getXLayerExplorerTxUrl,
  isValidTxHash,
  XLAYER_TESTNET_CHAIN_ID,
} from '../services';
import type { Dispute, Milestone } from '../types/kova';

type ProjectTab =
  | 'overview'
  | 'milestones'
  | 'deliverables'
  | 'agreement'
  | 'payments'
  | 'activity';

export function ProjectDetailsPage({ projectId }: { projectId: string }) {
  const {
    projects,
    agreements,
    transactions,
    activities,
    disputes,
    dataLoading,
    activeRole,
    profile,
    dataSource,
    navigate,
    submitMilestoneDelivery,
    approveMilestoneRelease,
    requestMilestoneRevision,
    openDispute,
    getDeliverableUrl,
  } = useKova();

  const project = projects.find((p) => p.id === projectId);
  const agreement = agreements.find((a) => a.projectId === projectId);

  const [activeTab, setActiveTab] = useState<ProjectTab>('overview');
  const [showAgreementTech, setShowAgreementTech] = useState(false);

  const [deliveryTarget, setDeliveryTarget] = useState<Milestone | null>(null);
  const [artifactRef, setArtifactRef] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [submittingDelivery, setSubmittingDelivery] = useState(false);

  const [revisionTarget, setRevisionTarget] = useState<Milestone | null>(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [submittingRevision, setSubmittingRevision] = useState(false);

  const [disputeTarget, setDisputeTarget] = useState<Milestone | null>(null);
  const [disputeReason, setDisputeReason] =
    useState<Dispute['reasonCategory']>('deliverable_mismatch');
  const [disputeStatement, setDisputeStatement] = useState('');
  const [disputeEvidence, setDisputeEvidence] = useState('');
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [submittingDispute, setSubmittingDispute] = useState(false);

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [milestoneActionError, setMilestoneActionError] = useState<string | null>(null);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [downloadingSubId, setDownloadingSubId] = useState<string | null>(null);

  const projectTransactions = useMemo(
    () => transactions.filter((tx) => tx.projectId === projectId),
    [transactions, projectId]
  );

  const projectDisputes = useMemo(
    () => disputes.filter((d) => d.projectId === projectId),
    [disputes, projectId]
  );

  const projectActivities = useMemo(() => {
    if (!project) return [];
    const titleLower = project.title.toLowerCase();
    return activities.filter(
      (ev) =>
        ev.targetPath.includes(project.id) ||
        ev.subject.toLowerCase().includes(titleLower)
    );
  }, [activities, project]);

  if (!project && dataLoading) {
    return (
      <AppShell breadcrumb={['Workspace', 'Projects', 'Loading']}>
        <Card>
          <CardContent className="p-8">
            <p className="text-sm text-[#6B6E76]">Loading project workspace...</p>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (!project) {
    return (
      <AppShell breadcrumb={['Workspace', 'Projects', 'Not Found']}>
        <Card>
          <CardContent className="p-8 space-y-4">
            <h1 className="text-lg font-semibold">Project not found</h1>
            <Button variant="outline" onClick={() => navigate('/projects')}>
              Back to Projects
            </Button>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const participantRole = resolveProjectParticipantRole({
    dataSource,
    profileId: profile.id,
    clientId: project.client.id,
    providerId: project.provider.id,
    activeRole,
  });

  const progress = calculateProjectProgress(project);
  const nextMilestone =
    project.milestones.find((m) => m.status !== 'released') ?? project.milestones[0];

  const submittedDeliverables = project.milestones.filter((m) => Boolean(m.submission));

  const nextActionInfo = (() => {
    const submittedForReview = project.milestones.find((m) => m.status === 'submitted');
    const deliverableDue = project.milestones.find(
      (m) =>
        m.status === 'in_progress' ||
        m.status === 'pending' ||
        m.status === 'revision_requested'
    );
    const disputedMs = project.milestones.find((m) => m.status === 'disputed');

    if (disputedMs) {
      return {
        label: `Dispute active on ${disputedMs.title} (${formatCurrency(disputedMs.amount)})`,
        cta: 'View Disputes',
        action: () => navigate('/disputes'),
      };
    }

    if (participantRole === 'client' && submittedForReview) {
      return {
        label: `Review submitted proof for ${submittedForReview.title} (${formatCurrency(submittedForReview.amount)})`,
        cta: 'Review Milestone',
        action: () => setActiveTab('milestones'),
      };
    }

    if (participantRole === 'provider' && deliverableDue) {
      return {
        label: `Submit deliverable for ${deliverableDue.title} (Due ${formatDate(deliverableDue.dueDate)})`,
        cta: 'Submit Deliverable',
        action: () => {
          setDeliveryTarget(deliverableDue);
          setDeliveryError(null);
        },
      };
    }

    if (submittedForReview) {
      return {
        label: `Awaiting client review for ${submittedForReview.title}`,
        cta: 'View Milestones',
        action: () => setActiveTab('milestones'),
      };
    }

    if (deliverableDue) {
      return {
        label: `In progress: ${deliverableDue.title} (Due ${formatDate(deliverableDue.dueDate)})`,
        cta: 'View Milestones',
        action: () => setActiveTab('milestones'),
      };
    }

    return null;
  })();

  const handleSubmitDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deliveryTarget) return;
    if (!artifactRef.trim() && !selectedFile) {
      setDeliveryError('Provide a deliverable reference URL/tag or attach a file.');
      return;
    }
    if (deliveryNotes.trim().length < 8) {
      setDeliveryError('Provide delivery notes summarizing completed criteria.');
      return;
    }
    setSubmittingDelivery(true);
    setDeliveryError(null);
    try {
      await submitMilestoneDelivery(
        project.id,
        deliveryTarget.id,
        artifactRef,
        deliveryNotes,
        selectedFile
      );
      setDeliveryTarget(null);
      setArtifactRef('');
      setSelectedFile(null);
      setDeliveryNotes('');
    } catch (err) {
      setDeliveryError(err instanceof Error ? err.message : 'Unable to submit deliverable.');
    } finally {
      setSubmittingDelivery(false);
    }
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisionTarget) return;
    if (revisionNote.trim().length < 8) {
      setRevisionError('Specify what requires adjustment (at least 8 characters).');
      return;
    }
    setSubmittingRevision(true);
    setRevisionError(null);
    try {
      await requestMilestoneRevision(project.id, revisionTarget.id, revisionNote);
      setRevisionTarget(null);
      setRevisionNote('');
    } catch (err) {
      setRevisionError(err instanceof Error ? err.message : 'Unable to request revision.');
    } finally {
      setSubmittingRevision(false);
    }
  };

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeTarget) return;
    if (disputeStatement.trim().length < 15) {
      setDisputeError('Provide a clear factual statement (at least 15 characters).');
      return;
    }
    setSubmittingDispute(true);
    setDisputeError(null);
    try {
      await openDispute({
        projectId: project.id,
        milestoneId: disputeTarget.id,
        reasonCategory: disputeReason,
        statement: disputeStatement,
        evidenceReference: disputeEvidence,
      });
      setDisputeTarget(null);
      setDisputeStatement('');
      setDisputeEvidence('');
    } catch (err) {
      setDisputeError(err instanceof Error ? err.message : 'Unable to open dispute.');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleApproveRelease = async (milestoneId: string) => {
    setApprovingId(milestoneId);
    setMilestoneActionError(null);
    try {
      await approveMilestoneRelease(project.id, milestoneId);
    } catch (err) {
      setMilestoneActionError(
        err instanceof Error ? err.message : 'Unable to approve milestone release.'
      );
    } finally {
      setApprovingId(null);
    }
  };

  const handleFetchDeliverableUrl = async (submissionId: string, storagePath: string) => {
    setDownloadingSubId(submissionId);
    setMilestoneActionError(null);
    try {
      const url = await getDeliverableUrl(storagePath);
      if (url) {
        setSignedUrls((prev) => ({ ...prev, [submissionId]: url }));
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
      } else {
        setMilestoneActionError('Signed file downloads require an active Supabase session.');
      }
    } catch (err) {
      setMilestoneActionError(
        err instanceof Error ? err.message : 'Unable to generate download link.'
      );
    } finally {
      setDownloadingSubId(null);
    }
  };

  const tabs: Array<{ id: ProjectTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'milestones', label: 'Milestones', count: project.milestones.length },
    { id: 'deliverables', label: 'Deliverables', count: submittedDeliverables.length },
    { id: 'agreement', label: 'Agreement' },
    { id: 'payments', label: 'Payments', count: projectTransactions.length },
    { id: 'activity', label: 'Activity', count: projectActivities.length },
  ];

  const anyPolicyVerified = Boolean(
    agreement?.tapeoutPolicyState === 'verified_tap02' ||
      project.milestones.some((m) => m.tapeoutEvalOutput === '0x01')
  );

  return (
    <AppShell
      breadcrumb={['Workspace', 'Projects', project.referenceCode]}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate('/projects')}>
          <ArrowLeft className="h-4 w-4" />
          <span>Projects</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Compact Project Summary Header */}
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#6B6E76]">
                  <span className="font-mono">{project.referenceCode}</span>
                  <span>·</span>
                  <ProjectStatusDisplay status={project.status} />
                  <span>·</span>
                  <span>Target {formatDate(project.targetEndDate)}</span>
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
                  {project.title}
                </h1>
              </div>

              {nextActionInfo && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#3D5BFF]/30 bg-[#3D5BFF]/5 px-4 py-2.5 shrink-0">
                  <span className="text-xs font-medium text-[#14161A]">
                    {nextActionInfo.label}
                  </span>
                  <Button variant="cobalt" size="sm" onClick={nextActionInfo.action}>
                    <span>{nextActionInfo.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border-t border-[#E2E0DA] pt-4">
              <div>
                <p className="text-xs text-[#6B6E76]">Total Budget</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {formatCurrency(project.totalBudget)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Released</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#15803D]">
                  {formatCurrency(progress.releasedAmount)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Remaining Escrow</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#3D5BFF]">
                  {formatCurrency(progress.lockedAmount)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Milestone Progress</p>
                <div className="mt-1.5 flex items-center gap-2.5">
                  <div className="h-1.5 flex-1 rounded-sm bg-[#EAE8E2] overflow-hidden">
                    <div
                      className="h-full bg-[#3D5BFF]"
                      style={{ width: `${progress.percentage}%` }}
                    />
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#14161A]">
                    {progress.completedCount}/{progress.totalCount}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="Project sections"
          className="flex items-center gap-1 border-b border-[#E2E0DA] overflow-x-auto"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'px-3.5 sm:px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap shrink-0',
                  active
                    ? 'border-[#3D5BFF] text-[#14161A]'
                    : 'border-transparent text-[#6B6E76] hover:text-[#14161A]'
                )}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className="ml-1.5 font-mono text-xs tabular-nums text-[#6B6E76]">
                    ({tab.count})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-6">
              <Card>
                <CardHeader className="border-b border-[#E2E0DA]">
                  <CardTitle>Project Scope &amp; Parties</CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <p className="text-sm text-[#3A3D44] leading-relaxed">{project.scopeSummary}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#EAE8E2] pt-4 text-xs">
                    <div>
                      <p className="text-[#6B6E76]">Client</p>
                      <p className="mt-1 text-sm font-medium text-[#14161A]">
                        {project.client.name}
                      </p>
                      <p className="text-[#6B6E76]">{project.client.organization}</p>
                    </div>
                    <div>
                      <p className="text-[#6B6E76]">Service Provider</p>
                      <p className="mt-1 text-sm font-medium text-[#14161A]">
                        {project.provider.name}
                      </p>
                      <p className="text-[#6B6E76]">{project.provider.organization}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="border-b border-[#E2E0DA] flex flex-row items-center justify-between space-y-0">
                  <CardTitle>Milestone Schedule</CardTitle>
                  <button
                    type="button"
                    onClick={() => setActiveTab('milestones')}
                    className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                  >
                    Manage milestones
                  </button>
                </CardHeader>
                <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                  {project.milestones.map((ms) => (
                    <div
                      key={ms.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#14161A]">
                          {ms.index}. {ms.title}
                        </p>
                        <p className="font-mono text-xs text-[#6B6E76]">
                          Due {formatDate(ms.dueDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <MilestoneStatusDisplay status={ms.status} />
                        <span className="font-mono text-sm font-semibold tabular-nums text-[#14161A]">
                          {formatCurrency(ms.amount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <Card>
                <CardHeader className="border-b border-[#E2E0DA]">
                  <CardTitle>Settlement &amp; Policy Status</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-start gap-3">
                    <ShieldCheck
                      className={cn(
                        'h-5 w-5 shrink-0 mt-0.5',
                        anyPolicyVerified ? 'text-[#15803D]' : 'text-[#3D5BFF]'
                      )}
                    />
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-[#14161A]">
                        {anyPolicyVerified
                          ? 'TapeOut Policy Verified'
                          : 'TapeOut Policy Protection Active'}
                      </p>
                      <p className="text-xs text-[#6B6E76] leading-relaxed">
                        Milestone payouts remain held in escrow until deliverables are submitted,
                        approved, and free of disputes.
                      </p>
                    </div>
                  </div>

                  {nextMilestone && (
                    <div className="border-t border-[#EAE8E2] pt-3 text-xs space-y-1">
                      <p className="text-[#6B6E76]">Active Milestone</p>
                      <p className="font-medium text-[#14161A]">
                        {nextMilestone.title} · {formatCurrency(nextMilestone.amount)}
                      </p>
                    </div>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => setActiveTab('payments')}
                  >
                    <span>Open Payments &amp; Escrow Flow</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* TAB: MILESTONES */}
        {activeTab === 'milestones' && (
          <div className="space-y-4">
            {milestoneActionError && (
              <div
                role="alert"
                className="rounded-md border border-[#991B1B]/30 bg-[#FEE2E2]/60 px-4 py-3 text-xs font-medium text-[#991B1B]"
              >
                {milestoneActionError}
              </div>
            )}

            {project.milestones.map((ms) => {
              const canSubmit = canTransitionMilestone(ms.status, participantRole, 'submit_delivery');
              const canApprove = canTransitionMilestone(ms.status, participantRole, 'approve_release');
              const canRevise = canTransitionMilestone(ms.status, participantRole, 'request_revision');
              const canDispute = canTransitionMilestone(ms.status, participantRole, 'open_dispute');
              const policyPreview = evaluateMilestoneReleasePreview(ms, project, agreement);

              return (
                <Card key={ms.id}>
                  <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#6B6E76]">
                        <span className="font-mono font-medium">Milestone {ms.index}</span>
                        <span>·</span>
                        <MilestoneStatusDisplay status={ms.status} />
                        <span>·</span>
                        <span className="font-mono">Due {formatDate(ms.dueDate)}</span>
                      </div>
                      <CardTitle className="text-base">{ms.title}</CardTitle>
                    </div>
                    <div className="text-left sm:text-right shrink-0">
                      <p className="font-mono text-base font-semibold tabular-nums text-[#14161A]">
                        {formatCurrency(ms.amount)}
                      </p>
                      {ms.releasedAt && (
                        <p className="text-xs text-[#15803D]">
                          Released {formatDate(ms.releasedAt)}
                        </p>
                      )}
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-xs font-medium text-[#6B6E76]">Deliverable Scope</p>
                        <p className="mt-1 text-[#14161A]">{ms.deliverableSummary}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#6B6E76]">Acceptance Criteria</p>
                        <p className="mt-1 text-[#14161A]">{ms.acceptanceCriteria}</p>
                      </div>
                    </div>

                    {ms.revisionNote && (
                      <div className="border-t border-[#EAE8E2] pt-3 text-xs text-[#92400E]">
                        <strong className="font-semibold">Revision Requested:</strong>{' '}
                        {ms.revisionNote}
                      </div>
                    )}

                    {ms.submission && (
                      <div className="border-t border-[#EAE8E2] pt-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#14161A]">Submitted Proof</span>
                          <span className="font-mono text-[#6B6E76]">
                            {formatDate(ms.submission.submittedAt)} by {ms.submission.submittedBy}
                          </span>
                        </div>
                        <p className="text-[#3A3D44]">{ms.submission.summaryNotes}</p>
                        <p className="font-mono text-[#6B6E76] break-all">
                          {ms.submission.artifactReference}
                        </p>

                        {ms.status === 'submitted' && (
                          <div className="pt-2 flex flex-wrap items-center gap-4">
                            {policyPreview.checks.map((chk) => (
                              <span
                                key={chk.label}
                                className={cn(
                                  'inline-flex items-center gap-1.5 text-xs',
                                  chk.satisfied ? 'text-[#14161A] font-medium' : 'text-[#6B6E76]'
                                )}
                              >
                                {chk.satisfied ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" />
                                ) : (
                                  <Circle className="h-3.5 w-3.5 text-[#A3A7B2]" />
                                )}
                                <span>{chk.label}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {ms.tapeoutEvalOutput === '0x01' && (
                      <div className="border-t border-[#EAE8E2] pt-3 flex items-center gap-2 text-xs font-medium text-[#15803D]">
                        <ShieldCheck className="h-4 w-4" />
                        <span>TapeOut Release Policy Verified</span>
                      </div>
                    )}

                    <div className="border-t border-[#EAE8E2] pt-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {canSubmit && (
                          <Button
                            variant="cobalt"
                            size="sm"
                            onClick={() => {
                              setDeliveryTarget(ms);
                              setDeliveryError(null);
                            }}
                          >
                            <UploadCloud className="h-4 w-4" />
                            <span>Submit Deliverable</span>
                          </Button>
                        )}

                        {canApprove && (
                          <Button
                            variant="cobalt"
                            size="sm"
                            disabled={approvingId === ms.id}
                            onClick={() => handleApproveRelease(ms.id)}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              {approvingId === ms.id
                                ? 'Releasing...'
                                : `Approve & Release ${formatCurrency(ms.amount)}`}
                            </span>
                          </Button>
                        )}

                        {canApprove && progress.lockedAmount < ms.amount && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('payments')}
                            className="text-xs font-medium text-[#92400E] hover:underline cursor-pointer"
                          >
                            Fund escrow in Payments before releasing ({formatCurrency(progress.lockedAmount)} available)
                          </button>
                        )}

                        {canRevise && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setRevisionTarget(ms);
                              setRevisionError(null);
                            }}
                          >
                            Request Revision
                          </Button>
                        )}
                      </div>

                      {canDispute && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-[#991B1B] hover:text-[#991B1B]"
                          onClick={() => {
                            setDisputeTarget(ms);
                            setDisputeError(null);
                          }}
                        >
                          <ShieldAlert className="h-4 w-4" />
                          <span>Open Dispute</span>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* TAB: DELIVERABLES */}
        {activeTab === 'deliverables' && (
          <Card>
            <CardHeader className="border-b border-[#E2E0DA]">
              <CardTitle>Submitted Deliverables ({submittedDeliverables.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {submittedDeliverables.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-[#14161A]">
                    No deliverables submitted yet
                  </p>
                  <p className="text-xs text-[#6B6E76]">
                    Submitted deliverable proofs and uploaded files appear here once the provider
                    submits a milestone.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#EAE8E2]">
                  {submittedDeliverables.map((ms) => {
                    const sub = ms.submission!;
                    return (
                      <div key={sub.id} className="p-5 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-sm font-semibold text-[#14161A]">
                              Milestone {ms.index}: {ms.title}
                            </span>
                            <MilestoneStatusDisplay status={ms.status} />
                          </div>
                          <span className="font-mono text-xs text-[#6B6E76]">
                            Submitted {formatDate(sub.submittedAt)} by {sub.submittedBy}
                          </span>
                        </div>

                        <p className="text-sm text-[#3A3D44]">{sub.summaryNotes}</p>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-mono text-[#6B6E76]">
                          <span className="truncate text-[#14161A]">
                            Reference: {sub.artifactReference}
                          </span>
                          <span className="shrink-0">Hash: {sub.verificationHash}</span>
                        </div>

                        {sub.storageObjectPath && (
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={downloadingSubId === sub.id}
                              onClick={() =>
                                handleFetchDeliverableUrl(sub.id, sub.storageObjectPath!)
                              }
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>
                                {downloadingSubId === sub.id
                                  ? 'Generating Link...'
                                  : 'Download File'}
                              </span>
                            </Button>
                            {signedUrls[sub.id] && (
                              <a
                                href={signedUrls[sub.id]}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-medium text-[#3D5BFF] hover:underline"
                              >
                                Open download link
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* TAB: AGREEMENT */}
        {activeTab === 'agreement' && (
          <Card>
            <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <CardTitle className="text-base">
                    {agreement?.agreementCode ?? project.referenceCode}
                  </CardTitle>
                  {agreement && <AgreementStatusDisplay status={agreement.status} />}
                </div>
                <p className="text-xs text-[#6B6E76]">
                  Effective {formatDate(agreement?.effectiveDate ?? project.startDate)}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => navigate('/agreements')}>
                View All Agreements
              </Button>
            </CardHeader>

            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <p className="text-[#6B6E76]">Client</p>
                  <p className="mt-1 text-sm font-medium text-[#14161A]">
                    {agreement?.clientName ??
                      `${project.client.name} (${project.client.organization})`}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B6E76]">Service Provider</p>
                  <p className="mt-1 text-sm font-medium text-[#14161A]">
                    {agreement?.providerName ??
                      `${project.provider.name} (${project.provider.organization})`}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B6E76]">Policy Windows</p>
                  <p className="mt-1 text-sm font-medium text-[#14161A]">
                    {agreement?.revisionWindowDays ?? 5}d revision ·{' '}
                    {agreement?.disputeWindowDays ?? 7}d dispute
                  </p>
                </div>
              </div>

              {agreement && agreement.policyConditions.length > 0 && (
                <div className="border-t border-[#EAE8E2] pt-4">
                  <p className="text-xs font-medium text-[#6B6E76] mb-2">Agreement Conditions</p>
                  <ul className="space-y-1.5 text-sm text-[#3A3D44]">
                    {agreement.policyConditions.map((cond, idx) => (
                      <li key={idx}>• {cond}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border-t border-[#EAE8E2] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <ShieldCheck
                      className={cn(
                        'h-4 w-4',
                        anyPolicyVerified ? 'text-[#15803D]' : 'text-[#3D5BFF]'
                      )}
                    />
                    <span className="font-medium text-[#14161A]">
                      {agreement?.xlayerRegistryState === 'anchored_testnet'
                        ? 'Agreement confirmed on X Layer Testnet'
                        : 'Ready for X Layer confirmation in Payments'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAgreementTech((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#6B6E76] hover:text-[#14161A] cursor-pointer"
                  >
                    <span>{showAgreementTech ? 'Hide details' : 'Technical details'}</span>
                    {showAgreementTech ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {showAgreementTech && (
                  <div className="mt-3 rounded-md border border-[#E2E0DA] bg-[#F3F2EE]/60 p-3.5 space-y-1.5 font-mono text-[11px] text-[#3A3D44]">
                    {agreement?.xlayerAgreementId && (
                      <p className="break-all">Agreement ID: {agreement.xlayerAgreementId}</p>
                    )}
                    {agreement?.xlayerAgreementHash && (
                      <p className="break-all">Hash: {agreement.xlayerAgreementHash}</p>
                    )}
                    {agreement?.tapeoutCircuitRef && (
                      <p className="break-all">Processor: {agreement.tapeoutCircuitRef}</p>
                    )}
                    {isValidTxHash(agreement?.xlayerRegistryTxHash) && (
                      <a
                        href={getXLayerExplorerTxUrl(
                          agreement!.xlayerRegistryTxHash!,
                          XLAYER_TESTNET_CHAIN_ID
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#3D5BFF] hover:underline"
                      >
                        <span>View Registry Tx on OKLink</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {!agreement?.xlayerAgreementId && !agreement?.xlayerRegistryTxHash && (
                      <p>No on-chain anchor recorded yet.</p>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* TAB: PAYMENTS */}
        {activeTab === 'payments' && (
          <div className="space-y-6">
            <OnChainEscrowPanel
              project={project}
              agreement={agreement}
              viewerRole={participantRole}
            />

            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Project Payment History ({projectTransactions.length})</CardTitle>
              </CardHeader>
              {projectTransactions.length === 0 ? (
                <CardContent className="p-8 text-center text-sm text-[#6B6E76]">
                  No payment transactions recorded for this project yet.
                </CardContent>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Milestone</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Verification</TableHead>
                      <TableHead>Explorer</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {projectTransactions.map((tx) => {
                      const hasTx = isValidTxHash(tx.txHash);
                      const chainId = tx.chainId ?? XLAYER_TESTNET_CHAIN_ID;
                      return (
                        <TableRow key={tx.id}>
                          <TableCell className="text-xs font-medium text-[#14161A]">
                            {formatTransactionType(tx.type)}
                          </TableCell>
                          <TableCell className="text-xs text-[#6B6E76]">
                            {tx.milestoneTitle ?? 'Escrow Vault'}
                          </TableCell>
                          <TableCell>
                            <TransactionStatusDisplay status={tx.status} />
                          </TableCell>
                          <TableCell className="text-xs">
                            {tx.tapeoutEvalOutput === '0x01' ? (
                              <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                <span>TapeOut Verified</span>
                              </span>
                            ) : (
                              <span className="text-[#6B6E76]">Standard</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {hasTx && tx.txHash ? (
                              <div className="flex items-center gap-2">
                                <a
                                  href={getXLayerExplorerTxUrl(tx.txHash, chainId)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#3D5BFF] hover:underline"
                                >
                                  <span>OKLink</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                                <a
                                  href={getOkxExplorerTxUrl(tx.txHash, chainId)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#6B6E76] hover:text-[#14161A] hover:underline"
                                >
                                  <span>OKX</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              </div>
                            ) : (
                              <span className="text-[#6B6E76]">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(tx.amount)}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums text-[#6B6E76]">
                            {formatDate(tx.timestamp)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </Card>
          </div>
        )}

        {/* TAB: ACTIVITY */}
        {activeTab === 'activity' && (
          <div className="space-y-6">
            {projectDisputes.length > 0 && (
              <Card>
                <CardHeader className="border-b border-[#E2E0DA] flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="flex items-center gap-2">
                    <Scale className="h-4 w-4 text-[#991B1B]" />
                    <span>Project Disputes ({projectDisputes.length})</span>
                  </CardTitle>
                  <button
                    type="button"
                    onClick={() => navigate('/disputes')}
                    className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                  >
                    Manage in Disputes
                  </button>
                </CardHeader>
                <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                  {projectDisputes.map((dsp) => (
                    <div
                      key={dsp.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-sm font-medium text-[#14161A]">
                          {dsp.caseNumber} · {dsp.milestoneTitle}
                        </p>
                        <p className="text-xs text-[#6B6E76] mt-0.5">{dsp.statement}</p>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <DisputeStatusDisplay status={dsp.status} />
                        <span className="font-mono text-sm font-semibold tabular-nums">
                          {formatCurrency(dsp.contestedAmount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Project Activity Log ({projectActivities.length})</CardTitle>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {projectActivities.length === 0 ? (
                  <p className="p-8 text-center text-sm text-[#6B6E76]">
                    No project activity logged yet.
                  </p>
                ) : (
                  projectActivities.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <p className="text-[#3A3D44]">
                        <span className="font-medium text-[#14161A]">{ev.actor}</span> {ev.action}{' '}
                        <span className="font-medium text-[#14161A]">{ev.subject}</span>
                      </p>
                      <span className="font-mono text-[11px] text-[#6B6E76] shrink-0">
                        {formatShortDate(ev.timestamp)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {/* Submit Deliverable Modal */}
      <ModalDialog
        open={Boolean(deliveryTarget)}
        onClose={() => {
          setDeliveryTarget(null);
          setSelectedFile(null);
        }}
        title={`Submit Deliverable — ${deliveryTarget?.title ?? ''}`}
        description="Provide an artifact link, tag, or upload a file for client review."
      >
        <form onSubmit={handleSubmitDelivery} className="space-y-4">
          <div>
            <Label htmlFor="proof-artifact">Deliverable Reference (URL or Tag)</Label>
            <Input
              id="proof-artifact"
              value={artifactRef}
              onChange={(e) => setArtifactRef(e.target.value)}
              placeholder="repo://org/project#release-v1.0 or https://..."
            />
          </div>
          <div>
            <Label htmlFor="proof-file">
              Attach File{' '}
              {dataSource === 'supabase' ? '(Private storage bucket)' : '(Optional)'}
            </Label>
            <label
              htmlFor="proof-file"
              className="mt-1 flex items-center justify-between gap-3 rounded-md border border-dashed border-[#C7C4BC] bg-[#F3F2EE]/60 px-3 py-2.5 text-xs text-[#3A3D44] cursor-pointer hover:border-[#3D5BFF]"
            >
              <span className="flex items-center gap-2 truncate">
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-[#6B6E76]" />
                <span className="truncate">
                  {selectedFile ? selectedFile.name : 'Choose archive, PDF, or artifact (max 50 MB)'}
                </span>
              </span>
              {selectedFile && (
                <span className="font-mono text-[11px] text-[#6B6E76] shrink-0">
                  {(selectedFile.size / 1024).toFixed(1)} KB
                </span>
              )}
            </label>
            <input
              id="proof-file"
              type="file"
              className="sr-only"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div>
            <Label htmlFor="proof-notes">Delivery Notes</Label>
            <Textarea
              id="proof-notes"
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="Summarize completed deliverables and how acceptance criteria were met."
            />
          </div>
          {deliveryError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {deliveryError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              disabled={submittingDelivery}
              onClick={() => {
                setDeliveryTarget(null);
                setSelectedFile(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="cobalt" disabled={submittingDelivery}>
              {submittingDelivery ? 'Submitting...' : 'Submit Deliverable'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Request Revision Modal */}
      <ModalDialog
        open={Boolean(revisionTarget)}
        onClose={() => setRevisionTarget(null)}
        title={`Request Revision — ${revisionTarget?.title ?? ''}`}
        description="Describe what needs to be adjusted before approval."
      >
        <form onSubmit={handleSubmitRevision} className="space-y-4">
          <div>
            <Label htmlFor="revision-note">Required Adjustments</Label>
            <Textarea
              id="revision-note"
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="List the specific deliverables or criteria that remain incomplete."
            />
          </div>
          {revisionError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {revisionError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              disabled={submittingRevision}
              onClick={() => setRevisionTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="default" disabled={submittingRevision}>
              {submittingRevision ? 'Sending...' : 'Request Revision'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Open Dispute Modal */}
      <ModalDialog
        open={Boolean(disputeTarget)}
        onClose={() => setDisputeTarget(null)}
        title={`Open Dispute — ${disputeTarget?.title ?? ''}`}
        description="Freezes this milestone allocation in escrow pending resolution."
      >
        <form onSubmit={handleOpenDispute} className="space-y-4">
          <div>
            <Label htmlFor="dispute-reason">Category</Label>
            <Select
              id="dispute-reason"
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value as Dispute['reasonCategory'])}
            >
              <option value="deliverable_mismatch">Deliverable Does Not Match Criteria</option>
              <option value="missed_deadline">Missed Agreed Deadline</option>
              <option value="scope_disagreement">Scope Disagreement</option>
              <option value="approval_stall">Unresponsive Approval / Review</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="dispute-statement">Statement</Label>
            <Textarea
              id="dispute-statement"
              value={disputeStatement}
              onChange={(e) => setDisputeStatement(e.target.value)}
              placeholder="Explain the issue and reference the milestone criteria."
            />
          </div>
          <div>
            <Label htmlFor="dispute-evidence">Evidence Reference (Optional)</Label>
            <Input
              id="dispute-evidence"
              value={disputeEvidence}
              onChange={(e) => setDisputeEvidence(e.target.value)}
              placeholder="URL, file reference, or clause"
            />
          </div>
          {disputeError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {disputeError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              disabled={submittingDispute}
              onClick={() => setDisputeTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={submittingDispute}>
              {submittingDispute ? 'Submitting...' : 'Open Dispute'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
