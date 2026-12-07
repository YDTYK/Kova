import React, { useMemo, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { InvitationStatusDisplay, ProposalStatusDisplay } from '../components/ui/status-helpers';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { useKova } from '../context/KovaContext';
import { resolveEffectiveInvitationStatus } from '../lib/kova-rules';
import { cn, formatCurrency, formatDate } from '../lib/utils';
import type { ProposalStatus } from '../types/kova';

type ProposalFilter = 'all' | 'action_needed' | ProposalStatus;

export function ProposalsPage() {
  const { proposals, activeRole, navigate } = useKova();
  const [filter, setFilter] = useState<ProposalFilter>('all');

  const filtered = useMemo(() => {
    return proposals.filter((p) => {
      if (filter === 'all') return true;
      if (filter === 'action_needed') {
        const expired =
          p.invitation && resolveEffectiveInvitationStatus(p.invitation) === 'expired';
        return !expired && p.awaitingResponseFrom === activeRole;
      }
      return p.status === filter;
    });
  }, [proposals, filter, activeRole]);

  const tabs: Array<{ id: ProposalFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'action_needed', label: 'Action Required' },
    { id: 'counteroffered', label: 'Counteroffered' },
    { id: 'pending_review', label: 'Pending Review' },
    { id: 'accepted', label: 'Accepted' },
    { id: 'declined', label: 'Declined' },
  ];

  return (
    <AppShell
      breadcrumb={['Workspace', 'Proposals']}
      primaryAction={
        <Button variant="cobalt" size="sm" onClick={() => navigate('/proposals/new')}>
          <Plus className="h-4 w-4" />
          <span>New Proposal</span>
        </Button>
      }
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Proposals</h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Review structured offers, invitations, and revisions before accepting final terms.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap',
                filter === tab.id
                  ? 'bg-[#14161A] text-[#F3F2EE]'
                  : 'text-[#6B6E76] hover:text-[#14161A]'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <Card>
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#14161A]">No proposals in this view</p>
              <Button variant="outline" size="sm" onClick={() => navigate('/proposals/new')}>
                Create Proposal
              </Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Proposal</TableHead>
                  <TableHead>Counterparty</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Invitation</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                  <TableHead>Target Date</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((prop) => {
                  const counterparty = activeRole === 'client' ? prop.provider : prop.client;
                  const effectiveInvStatus = prop.invitation
                    ? resolveEffectiveInvitationStatus(prop.invitation)
                    : prop.status === 'accepted'
                    ? 'accepted'
                    : prop.status === 'declined'
                    ? 'declined'
                    : null;
                  const needsMyAction =
                    prop.awaitingResponseFrom === activeRole &&
                    effectiveInvStatus !== 'expired' &&
                    prop.status !== 'declined' &&
                    prop.status !== 'accepted';
                  const showInvitedEmail =
                    Boolean(prop.invitation?.inviteeEmail || prop.counterpartyEmail) &&
                    (activeRole === 'client'
                      ? (prop.invitation?.inviteeRole ?? 'provider') === 'provider'
                      : prop.invitation?.inviteeRole === 'client');
                  const counterpartySubtitle = showInvitedEmail
                    ? (prop.invitation?.inviteeEmail ?? prop.counterpartyEmail ?? counterparty.organization)
                    : (counterparty.organization || counterparty.roleTitle);
                  return (
                    <TableRow key={prop.id}>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => navigate(`/proposals/${prop.id}`)}
                          className="text-left font-medium text-[#14161A] hover:text-[#3D5BFF] cursor-pointer"
                        >
                          {prop.title}
                        </button>
                        <p className="text-xs text-[#6B6E76]">
                          <span className="font-mono">{prop.referenceCode}</span> · v
                          {prop.revisions.length} · {prop.milestones.length} milestones
                          {needsMyAction && (
                            <span className="ml-1.5 font-medium text-[#3D5BFF]">
                              {' '}· Response needed
                            </span>
                          )}
                        </p>
                      </TableCell>
                      <TableCell>
                        <p className="text-sm text-[#14161A]">{counterparty.name}</p>
                        <p className="text-xs text-[#6B6E76]">
                          {counterpartySubtitle}
                        </p>
                      </TableCell>
                      <TableCell>
                        <ProposalStatusDisplay status={prop.status} />
                      </TableCell>
                      <TableCell>
                        {effectiveInvStatus ? (
                          <InvitationStatusDisplay status={effectiveInvStatus} />
                        ) : (
                          <span className="text-xs text-[#6B6E76]">Not invited</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums">
                        {formatCurrency(prop.totalBudget)}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums text-[#6B6E76]">
                        {formatDate(prop.targetEndDate)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant={needsMyAction ? 'cobalt' : 'outline'}
                          size="sm"
                          onClick={() => navigate(`/proposals/${prop.id}`)}
                        >
                          <span>{needsMyAction ? 'Review & Respond' : 'View'}</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
