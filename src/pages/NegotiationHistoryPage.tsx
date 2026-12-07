import React from 'react';
import { ArrowLeft, GitCompare } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader } from '../components/ui/card';
import { ProposalStatusDisplay } from '../components/ui/status-helpers';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { useKova } from '../context/KovaContext';
import { canActorRespondToProposal } from '../lib/kova-rules';
import { formatCurrency, formatDate } from '../lib/utils';

export function NegotiationHistoryPage({ proposalId }: { proposalId: string }) {
  const { proposals, dataLoading, profile, activeRole, navigate } = useKova();
  const proposal = proposals.find((p) => p.id === proposalId);

  if (!proposal && dataLoading) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'History']}>
        <Card>
          <CardContent className="p-8">
            <p className="text-sm text-[#6B6E76]">Loading revision history...</p>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (!proposal) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'History']}>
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

  const ordered = [...proposal.revisions].reverse();
  const responseGuard = canActorRespondToProposal({
    proposal,
    actorId: profile.id,
    actorEmail: profile.email,
  });
  const canCounter =
    responseGuard.allowed &&
    (!proposal.awaitingResponseFrom || proposal.awaitingResponseFrom === activeRole);

  return (
    <AppShell
      breadcrumb={['Workspace', 'Proposals', proposal.referenceCode, 'History']}
      primaryAction={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/proposals/${proposal.id}`)}
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Proposal</span>
          </Button>
          {canCounter && (
            <Button
              variant="cobalt"
              size="sm"
              onClick={() => navigate(`/proposals/${proposal.id}/counteroffer`)}
            >
              <GitCompare className="h-4 w-4" />
              <span>Counteroffer</span>
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-6 max-w-4xl">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E0DA] pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
              {proposal.title}
            </h1>
            <p className="mt-1 text-xs font-mono text-[#6B6E76]">
              {proposal.referenceCode} · {proposal.revisions.length} revisions
            </p>
          </div>
          <ProposalStatusDisplay status={proposal.status} />
        </div>

        <div className="space-y-4">
          {ordered.map((rev) => (
            <Card key={rev.version}>
              <CardHeader className="border-b border-[#E2E0DA] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-[#3D5BFF]">
                    v{rev.version}
                  </span>
                  <span className="text-xs text-[#6B6E76]">·</span>
                  <span className="text-sm font-medium text-[#14161A]">
                    {rev.proposedByName} ({rev.proposedByRole === 'client' ? 'Client' : 'Provider'})
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs font-mono text-[#6B6E76] tabular-nums">
                  <span>{formatDate(rev.createdAt)}</span>
                  <span className="font-semibold text-[#14161A]">
                    {formatCurrency(rev.totalBudget)}
                  </span>
                </div>
              </CardHeader>

              <CardContent className="p-0">
                <div className="px-5 py-4 text-sm text-[#14161A]">{rev.rationale}</div>

                {rev.diffs.length > 0 ? (
                  <div className="border-t border-[#E2E0DA]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Term</TableHead>
                          <TableHead>Previous</TableHead>
                          <TableHead>Proposed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rev.diffs.map((d, i) => (
                          <TableRow key={`${d.field}-${i}`}>
                            <TableCell className="text-xs font-medium text-[#14161A]">
                              {d.field}
                            </TableCell>
                            <TableCell className="text-xs text-[#6B6E76] line-through">
                              {d.previousValue}
                            </TableCell>
                            <TableCell className="text-xs font-medium text-[#3D5BFF]">
                              {d.nextValue}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="border-t border-[#EAE8E2] px-5 py-3 text-xs text-[#6B6E76]">
                    Initial offer ({rev.milestones.length} milestones, target{' '}
                    {formatDate(rev.targetEndDate)}).
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
