import React, { useState } from 'react';
import { ArrowRight, Scale } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { ModalDialog } from '../components/ui/dialog';
import { Label, Select, Textarea } from '../components/ui/input';
import { DisputeStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { formatCurrency, formatDate } from '../lib/utils';
import type { Dispute } from '../types/kova';

const REASON_LABELS: Record<Dispute['reasonCategory'], string> = {
  deliverable_mismatch: 'Deliverable Mismatch',
  missed_deadline: 'Missed Deadline',
  scope_disagreement: 'Scope Disagreement',
  approval_stall: 'Approval Stall',
};

export function DisputesPage() {
  const { disputes, navigate, resolveDisputeDemo } = useKova();

  const [selectedDispute, setSelectedDispute] = useState<Dispute | null>(null);
  const [outcome, setOutcome] = useState<'resolved_release' | 'resolved_refund' | 'resolved_split'>(
    'resolved_split'
  );
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDispute) return;
    if (summary.trim().length < 10) {
      setError('Provide a concise resolution summary (at least 10 characters).');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await resolveDisputeDemo(selectedDispute.id, outcome, summary);
      setSelectedDispute(null);
      setSummary('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply resolution.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell breadcrumb={['Workspace', 'Disputes']}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Disputes</h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Contested milestones, frozen escrow amounts, evidence, and resolution status.
          </p>
        </div>

        {disputes.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center space-y-2">
              <Scale className="h-6 w-6 text-[#6B6E76] mx-auto" />
              <p className="text-sm font-medium text-[#14161A]">No disputes on record</p>
              <p className="text-xs text-[#6B6E76]">
                Disputes opened on active milestones will appear here with contested funds held in
                escrow.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {disputes.map((dsp) => {
              const isActive = dsp.status === 'open' || dsp.status === 'evidence_review';
              return (
                <Card key={dsp.id}>
                  <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#6B6E76]">
                        <span className="font-mono font-medium">{dsp.caseNumber}</span>
                        <span>·</span>
                        <DisputeStatusDisplay status={dsp.status} />
                        <span>·</span>
                        <span className="font-mono">Opened {formatDate(dsp.openedAt)}</span>
                      </div>
                      <CardTitle className="text-base">{dsp.projectTitle}</CardTitle>
                      <p className="text-xs text-[#6B6E76]">
                        Disputed milestone:{' '}
                        <span className="font-medium text-[#14161A]">{dsp.milestoneTitle}</span>
                      </p>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <p className="font-mono text-lg font-semibold tabular-nums text-[#14161A]">
                        {formatCurrency(dsp.contestedAmount)}
                      </p>
                      <p className="text-xs text-[#6B6E76]">Contested amount</p>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div>
                        <p className="text-[#6B6E76]">Filed By</p>
                        <p className="mt-1 font-medium text-[#14161A]">
                          {dsp.openedByName} ({dsp.openedByRole === 'client' ? 'Client' : 'Provider'})
                        </p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76]">Counterparty</p>
                        <p className="mt-1 font-medium text-[#14161A]">{dsp.counterpartyName}</p>
                      </div>
                      <div>
                        <p className="text-[#6B6E76]">Reason</p>
                        <p className="mt-1 font-medium text-[#14161A]">
                          {REASON_LABELS[dsp.reasonCategory]}
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-[#EAE8E2] pt-3 space-y-2">
                      <p className="text-xs font-medium text-[#6B6E76]">Statement</p>
                      <p className="text-sm text-[#14161A] leading-relaxed">{dsp.statement}</p>

                      {dsp.evidenceReferences.length > 0 && (
                        <div className="pt-2">
                          <p className="text-xs font-medium text-[#6B6E76] mb-1">Evidence</p>
                          <ul className="space-y-1 font-mono text-xs text-[#3A3D44]">
                            {dsp.evidenceReferences.map((ev, i) => (
                              <li key={i} className="break-all">
                                {ev}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {dsp.resolutionSummary && (
                      <div className="border-t border-[#EAE8E2] pt-3 text-xs text-[#166534]">
                        <strong className="font-semibold">Resolution:</strong>{' '}
                        {dsp.resolutionSummary}
                      </div>
                    )}

                    <div className="border-t border-[#EAE8E2] pt-3 flex flex-wrap items-center justify-between gap-3">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => navigate(`/projects/${dsp.projectId}`)}
                      >
                        <span>Open Project</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>

                      {isActive && (
                        <Button
                          variant="cobalt"
                          size="sm"
                          onClick={() => {
                            setSelectedDispute(dsp);
                            setError(null);
                          }}
                        >
                          Resolve Dispute
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <ModalDialog
        open={Boolean(selectedDispute)}
        onClose={() => setSelectedDispute(null)}
        title={`Resolve ${selectedDispute?.caseNumber ?? ''}`}
        description="Choose how the contested escrow balance should be settled."
      >
        <form onSubmit={handleResolve} className="space-y-4">
          <div>
            <Label htmlFor="dsp-outcome">Outcome</Label>
            <Select
              id="dsp-outcome"
              value={outcome}
              onChange={(e) =>
                setOutcome(
                  e.target.value as 'resolved_release' | 'resolved_refund' | 'resolved_split'
                )
              }
            >
              <option value="resolved_split">50/50 Proportional Split</option>
              <option value="resolved_release">Release Full Amount to Provider</option>
              <option value="resolved_refund">Refund Full Amount to Client</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="dsp-summary">Resolution Summary</Label>
            <Textarea
              id="dsp-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Summarize the settlement decision."
            />
          </div>
          {error && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={submitting}
              onClick={() => setSelectedDispute(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="cobalt" disabled={submitting}>
              {submitting ? 'Applying...' : 'Confirm Resolution'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
