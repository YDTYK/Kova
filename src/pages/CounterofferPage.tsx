import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, GitCompare } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label, Textarea } from '../components/ui/input';
import { useKova } from '../context/KovaContext';
import { canActorRespondToProposal, computeProposalDiff } from '../lib/kova-rules';
import { formatCurrency } from '../lib/utils';
import type { MilestoneDraft } from '../types/kova';

export function CounterofferPage({ proposalId }: { proposalId: string }) {
  const { proposals, dataLoading, profile, activeRole, navigate, submitCounteroffer } = useKova();
  const proposal = proposals.find((p) => p.id === proposalId);

  const [targetEndDate, setTargetEndDate] = useState(proposal?.targetEndDate ?? '2027-02-01');
  const [rationale, setRationale] = useState('');
  const [milestones, setMilestones] = useState<MilestoneDraft[]>(
    proposal ? proposal.milestones.map((m) => ({ ...m })) : []
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const hydratedProposalKeyRef = useRef<string | null>(
    proposal ? `${proposal.id}:${proposal.revisions.length}` : null
  );

  useEffect(() => {
    if (!proposal) return;
    const key = `${proposal.id}:${proposal.revisions.length}`;
    if (hydratedProposalKeyRef.current === key && milestones.length > 0) {
      return;
    }
    hydratedProposalKeyRef.current = key;
    setTargetEndDate(proposal.targetEndDate);
    setMilestones(proposal.milestones.map((m) => ({ ...m })));
  }, [proposal, milestones.length]);

  const nextBudget = useMemo(
    () => milestones.reduce((sum, m) => sum + Number(m.amount || 0), 0),
    [milestones]
  );

  const liveDiffs = useMemo(() => {
    if (!proposal) return [];
    return computeProposalDiff({
      prevMilestones: proposal.milestones,
      nextMilestones: milestones,
      prevBudget: proposal.totalBudget,
      nextBudget,
      prevEndDate: proposal.targetEndDate,
      nextEndDate: targetEndDate,
    });
  }, [proposal, milestones, nextBudget, targetEndDate]);

  if (!proposal && dataLoading) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'Counteroffer']}>
        <Card>
          <CardContent className="p-8">
            <p className="text-sm text-[#6B6E76]">Loading proposal terms...</p>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (!proposal) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'Counteroffer']}>
        <Card>
          <CardContent className="p-8 space-y-4">
            <h1 className="text-lg font-semibold">Proposal not found</h1>
            <Button variant="outline" onClick={() => navigate('/proposals')}>
              Back to Proposals
            </Button>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const guard = canActorRespondToProposal({
    proposal,
    actorId: profile.id,
    actorEmail: profile.email,
  });
  const isTurnMismatch =
    Boolean(proposal.awaitingResponseFrom) && proposal.awaitingResponseFrom !== activeRole;

  if (!guard.allowed || isTurnMismatch) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', proposal.referenceCode, 'Counteroffer']}>
        <Card>
          <CardContent className="p-8 space-y-4">
            <h1 className="text-lg font-semibold text-[#14161A]">Counteroffer Unavailable</h1>
            <p className="text-sm text-[#6B6E76]">
              {!guard.allowed
                ? guard.reason
                : `Awaiting ${
                    proposal.awaitingResponseFrom === 'client' ? 'Client' : 'Provider'
                  } response before another counteroffer can be submitted.`}
            </p>
            <Button variant="outline" onClick={() => navigate(`/proposals/${proposal.id}`)}>
              Back to Proposal
            </Button>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const updateMilestone = (idx: number, field: keyof MilestoneDraft, value: string | number) => {
    setMilestones((prev) =>
      prev.map((m, i) => (i === idx ? { ...m, [field]: value } : m))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (liveDiffs.length === 0) {
      setError('Modify at least one term (amount, date, or deliverable) before submitting.');
      return;
    }
    if (rationale.trim().length < 10) {
      setError('Provide a concise rationale explaining your changes (min 10 chars).');
      return;
    }
    if (milestones.some((m) => !Number.isFinite(Number(m.amount)) || Number(m.amount) <= 0)) {
      setError('All milestone amounts must be greater than zero.');
      return;
    }

    setSubmitting(true);
    try {
      await submitCounteroffer(proposal.id, milestones, targetEndDate, rationale);
      navigate(`/proposals/${proposal.id}/history`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit counteroffer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumb={['Workspace', 'Proposals', proposal.referenceCode, 'Counteroffer']}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate(`/proposals/${proposal.id}`)}>
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Proposal</span>
        </Button>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-6 max-w-5xl" noValidate>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
            Counteroffer — {proposal.title}
          </h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Update milestone amounts, dates, or deliverables to record Revision v
            {proposal.revisions.length + 1}.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Schedule &amp; Rationale</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="co-end-date">Completion Date</Label>
                    <Input
                      id="co-end-date"
                      type="date"
                      value={targetEndDate}
                      onChange={(e) => setTargetEndDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Proposed Total</Label>
                    <div className="h-10 flex items-center px-3 rounded-md border border-[#E2E0DA] bg-[#F3F2EE] font-mono text-sm font-semibold tabular-nums">
                      {formatCurrency(nextBudget)}{' '}
                      <span className="ml-2 text-xs font-normal text-[#6B6E76]">
                        (was {formatCurrency(proposal.totalBudget)})
                      </span>
                    </div>
                  </div>
                </div>
                <div>
                  <Label htmlFor="co-rationale">Reason for Changes</Label>
                  <Textarea
                    id="co-rationale"
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                    placeholder="Explain the updated allocation or schedule."
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Milestone Terms</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5 divide-y divide-[#EAE8E2]">
                {milestones.map((m, idx) => (
                  <div key={m.id} className={idx > 0 ? 'pt-5 space-y-3' : 'space-y-3'}>
                    <p className="font-mono text-xs font-semibold text-[#3D5BFF]">
                      Milestone {m.index} · {m.title}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor={`co-amt-${idx}`}>Amount (USD)</Label>
                        <Input
                          id={`co-amt-${idx}`}
                          type="number"
                          min={1}
                          value={m.amount}
                          onChange={(e) =>
                            updateMilestone(idx, 'amount', Number(e.target.value))
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor={`co-due-${idx}`}>Due Date</Label>
                        <Input
                          id={`co-due-${idx}`}
                          type="date"
                          value={m.dueDate}
                          onChange={(e) => updateMilestone(idx, 'dueDate', e.target.value)}
                        />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor={`co-scope-${idx}`}>Deliverable Scope</Label>
                      <Input
                        id={`co-scope-${idx}`}
                        value={m.deliverableSummary}
                        onChange={(e) =>
                          updateMilestone(idx, 'deliverableSummary', e.target.value)
                        }
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Live Diff Preview */}
          <div className="lg:col-span-4 space-y-4">
            <Card>
              <CardHeader className="border-b border-[#E2E0DA] flex flex-row items-center justify-between space-y-0">
                <CardTitle>Summary of Changes</CardTitle>
                <GitCompare className="h-4 w-4 text-[#3D5BFF]" />
              </CardHeader>
              <CardContent className="space-y-4">
                {liveDiffs.length === 0 ? (
                  <p className="text-xs text-[#6B6E76]">
                    No changes yet. Edit any milestone amount, due date, or deliverable to compare.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#EAE8E2]">
                    {liveDiffs.map((d, idx) => (
                      <li key={`${d.field}-${idx}`} className="py-2.5 text-xs space-y-1">
                        <p className="font-medium text-[#14161A]">{d.field}</p>
                        <p className="text-[#6B6E76] line-through">{d.previousValue}</p>
                        <p className="font-medium text-[#3D5BFF]">{d.nextValue}</p>
                      </li>
                    ))}
                  </ul>
                )}

                {error && (
                  <p role="alert" className="text-xs font-medium text-[#991B1B]">
                    {error}
                  </p>
                )}

                <div className="pt-2 space-y-2">
                  <Button type="submit" variant="cobalt" className="w-full" disabled={submitting}>
                    {submitting
                      ? 'Sending Counteroffer...'
                      : `Send Counteroffer v${proposal.revisions.length + 1}`}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => navigate(`/proposals/${proposal.id}`)}
                  >
                    Cancel
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </form>
    </AppShell>
  );
}
