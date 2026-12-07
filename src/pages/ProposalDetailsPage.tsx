import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  GitCompare,
  History,
  Mail,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { ModalDialog } from '../components/ui/dialog';
import { Input, Label, Textarea } from '../components/ui/input';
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
import {
  canActorRespondToProposal,
  resolveEffectiveInvitationStatus,
} from '../lib/kova-rules';
import { formatCurrency, formatDate } from '../lib/utils';
import type { CreateProposalResult } from '../services';

export function ProposalDetailsPage({ proposalId }: { proposalId: string }) {
  const {
    proposals,
    dataLoading,
    activeRole,
    profile,
    navigate,
    acceptProposal,
    declineProposal,
    sendProposalInvitation,
  } = useKova();
  const proposal = proposals.find((p) => p.id === proposalId);

  const [declineModalOpen, setDeclineModalOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [declineError, setDeclineError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<NonNullable<CreateProposalResult['invitation']> | null>(
    null
  );
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(`kova_last_invite_${proposalId}`);
      if (raw) {
        setInviteNotice(JSON.parse(raw) as NonNullable<CreateProposalResult['invitation']>);
      } else {
        setInviteNotice(null);
      }
    } catch {
      setInviteNotice(null);
    }
    if (proposal?.counterpartyEmail) {
      setInviteEmailInput(proposal.counterpartyEmail);
    }
  }, [proposalId, proposal?.counterpartyEmail]);

  if (!proposal && dataLoading) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'Loading']}>
        <Card>
          <CardContent className="p-8">
            <p className="text-sm text-[#6B6E76]">Loading proposal details...</p>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (!proposal) {
    return (
      <AppShell breadcrumb={['Workspace', 'Proposals', 'Not Found']}>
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

  const latestRevision = proposal.revisions[proposal.revisions.length - 1];
  const isOpenForDecision =
    proposal.status === 'pending_review' || proposal.status === 'counteroffered';
  const effectiveInvStatus = proposal.invitation
    ? resolveEffectiveInvitationStatus(proposal.invitation)
    : proposal.status === 'accepted'
    ? 'accepted'
    : proposal.status === 'declined'
    ? 'declined'
    : null;
  const responseGuard = canActorRespondToProposal({
    proposal,
    actorId: profile.id,
    actorEmail: profile.email,
  });
  const canRespond =
    isOpenForDecision && responseGuard.allowed && proposal.awaitingResponseFrom === activeRole;
  const hasDirectKovaParticipants = Boolean(proposal.client.id && proposal.provider.id);
  const canSendOrResendInvite =
    isOpenForDecision &&
    (!hasDirectKovaParticipants || Boolean(proposal.invitation) || Boolean(proposal.counterpartyEmail)) &&
    (!effectiveInvStatus || effectiveInvStatus === 'expired');
  const registrationLink = inviteNotice?.registrationLink ?? proposal.invitation?.registrationLink;

  const handleCopyRegistrationLink = async () => {
    if (!registrationLink) return;
    try {
      await navigator.clipboard.writeText(registrationLink);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    setInviteSubmitting(true);
    try {
      const result = await sendProposalInvitation(proposal.id, inviteEmailInput);
      setInviteNotice(result);
      try {
        window.sessionStorage.setItem(`kova_last_invite_${proposal.id}`, JSON.stringify(result));
      } catch {
        // Ignore storage errors
      }
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleAccept = async () => {
    setSubmitting(true);
    setActionError(null);
    try {
      const createdId = await acceptProposal(proposal.id);
      if (createdId) {
        navigate(`/projects/${createdId}`);
      } else {
        navigate('/projects');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to accept proposal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setDeclineError(null);
    setActionError(null);
    try {
      await declineProposal(proposal.id, declineReason);
      setDeclineModalOpen(false);
    } catch (err) {
      setDeclineError(err instanceof Error ? err.message : 'Unable to decline proposal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumb={['Workspace', 'Proposals', proposal.referenceCode]}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate('/proposals')}>
          <ArrowLeft className="h-4 w-4" />
          <span>All Proposals</span>
        </Button>
      }
    >
      <div className="space-y-6 max-w-5xl">
        {/* Header Summary */}
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#6B6E76]">
                  <span className="font-mono">{proposal.referenceCode}</span>
                  <span>·</span>
                  <span>Revision v{proposal.revisions.length}</span>
                  <span>·</span>
                  <ProposalStatusDisplay status={proposal.status} />
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
                  {proposal.title}
                </h1>
                <p className="text-sm text-[#3A3D44] max-w-3xl leading-relaxed">
                  {proposal.scopeSummary}
                </p>
              </div>

              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => navigate(`/proposals/${proposal.id}/history`)}
              >
                <History className="h-4 w-4" />
                <span>Revision History ({proposal.revisions.length})</span>
              </Button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 border-t border-[#E2E0DA] pt-4">
              <div>
                <p className="text-xs text-[#6B6E76]">Client</p>
                <p className="mt-1 text-sm font-medium text-[#14161A]">{proposal.client.name}</p>
                <p className="text-xs text-[#6B6E76]">{proposal.client.organization}</p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Provider</p>
                <p className="mt-1 text-sm font-medium text-[#14161A]">{proposal.provider.name}</p>
                <p className="text-xs text-[#6B6E76]">{proposal.provider.organization}</p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Total Value</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {formatCurrency(proposal.totalBudget)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Completion Date</p>
                <p className="mt-1 font-mono text-sm font-medium tabular-nums text-[#14161A]">
                  {formatDate(proposal.targetEndDate)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Review Windows</p>
                <p className="mt-1 text-xs font-medium text-[#14161A]">
                  {proposal.revisionPeriodDays}d revision · {proposal.disputeWindowDays}d dispute
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Invitation Status & Registration Link */}
        {(proposal.invitation || proposal.counterpartyEmail || canSendOrResendInvite) && (
          <Card>
            <CardContent className="p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14161A]">
                      <Mail className="h-3.5 w-3.5 text-[#3D5BFF]" />
                      <span>Counterparty Invitation</span>
                    </span>
                    {effectiveInvStatus && <InvitationStatusDisplay status={effectiveInvStatus} />}
                  </div>
                  <p className="text-xs text-[#6B6E76]">
                    {proposal.invitation ? (
                      <>
                        Invited <span className="font-medium text-[#14161A]">{proposal.invitation.inviteeEmail}</span>
                        {proposal.invitation.recipientExistsAtInvite
                          ? ' · Existing KOVA account notified in-app.'
                          : proposal.invitation.emailDispatched || inviteNotice?.emailDispatched
                          ? ' · Invitation email with registration link sent.'
                          : ' · Share the secure registration link below.'}
                        {' · '}Expires {formatDate(proposal.invitation.expiresAt)}
                      </>
                    ) : proposal.counterpartyEmail ? (
                      <>Recipient email: {proposal.counterpartyEmail}</>
                    ) : (
                      'Invite a counterparty by email to review and respond to this proposal.'
                    )}
                  </p>
                </div>
              </div>

              {registrationLink && effectiveInvStatus === 'pending' && (
                <div className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[#6B6E76]">
                      Secure Registration Link (valid for {inviteNotice?.inviteeEmail ?? proposal.invitation?.inviteeEmail})
                    </p>
                    <p className="font-mono text-xs text-[#14161A] truncate">{registrationLink}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={handleCopyRegistrationLink}
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5 text-[#15803D]" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                  </Button>
                </div>
              )}

              {canSendOrResendInvite && (
                <form onSubmit={handleSendInvite} className="flex flex-col sm:flex-row gap-2 pt-1">
                  <Input
                    type="email"
                    value={inviteEmailInput}
                    onChange={(e) => setInviteEmailInput(e.target.value)}
                    placeholder="provider@company.com"
                    aria-label="Counterparty invitation email"
                    className="sm:max-w-xs"
                  />
                  <Button type="submit" variant="outline" size="sm" disabled={inviteSubmitting}>
                    {inviteSubmitting
                      ? 'Sending...'
                      : effectiveInvStatus === 'expired'
                      ? 'Re-issue Invitation'
                      : 'Send Invitation'}
                  </Button>
                </form>
              )}

              {inviteError && (
                <p role="alert" className="text-xs font-medium text-[#991B1B]">
                  {inviteError}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Action Decision Bar */}
        {isOpenForDecision && (
          <Card className={canRespond ? 'border-[#3D5BFF]/40' : undefined}>
            <CardContent className="p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#14161A]">
                    {!responseGuard.allowed
                      ? responseGuard.reason
                      : canRespond
                      ? 'Next Action: Review and respond to this offer'
                      : `Awaiting ${
                          proposal.awaitingResponseFrom === 'client' ? 'Client' : 'Provider'
                        } response`}
                  </p>
                  <p className="text-xs text-[#6B6E76] mt-0.5">
                    {!responseGuard.allowed
                      ? 'Actions are locked until an authorized party holds an active invitation.'
                      : canRespond
                      ? 'Accepting locks these terms into an active project agreement.'
                      : `Awaiting ${
                          proposal.awaitingResponseFrom === 'client' ? 'Client' : 'Provider'
                        } response before this offer can be accepted or countered.`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-[#991B1B]"
                    disabled={submitting || !canRespond}
                    onClick={() => {
                      setDeclineError(null);
                      setDeclineModalOpen(true);
                    }}
                  >
                    <XCircle className="h-4 w-4" />
                    <span>Decline</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={submitting || !canRespond}
                    onClick={() => navigate(`/proposals/${proposal.id}/counteroffer`)}
                  >
                    <GitCompare className="h-4 w-4" />
                    <span>Counteroffer</span>
                  </Button>
                  <Button
                    variant="cobalt"
                    size="sm"
                    disabled={submitting || !canRespond}
                    onClick={handleAccept}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{submitting ? 'Accepting...' : 'Accept'}</span>
                  </Button>
                </div>
              </div>
              {actionError && (
                <p role="alert" className="text-xs font-medium text-[#991B1B]">
                  {actionError}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Latest Counteroffer Diff */}
        {latestRevision && latestRevision.diffs.length > 0 && (
          <Card>
            <CardHeader className="border-b border-[#E2E0DA]">
              <CardTitle>
                Changes in v{latestRevision.version} (proposed by {latestRevision.proposedByName})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="px-5 py-3.5 text-sm text-[#3A3D44] border-b border-[#EAE8E2]">
                {latestRevision.rationale}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Term</TableHead>
                    <TableHead>Previous</TableHead>
                    <TableHead>Proposed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {latestRevision.diffs.map((diff, idx) => (
                    <TableRow key={`${diff.field}-${idx}`}>
                      <TableCell className="text-xs font-medium text-[#14161A]">
                        {diff.field}
                      </TableCell>
                      <TableCell className="text-xs text-[#6B6E76] line-through">
                        {diff.previousValue}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-[#3D5BFF]">
                        {diff.nextValue}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* Milestone Schedule */}
        <Card>
          <CardHeader className="border-b border-[#E2E0DA]">
            <CardTitle>Milestone Schedule ({proposal.milestones.length})</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Milestone &amp; Deliverable</TableHead>
                <TableHead>Acceptance Criteria</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {proposal.milestones.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-mono text-xs text-[#6B6E76]">{m.index}</TableCell>
                  <TableCell>
                    <p className="font-medium text-[#14161A]">{m.title}</p>
                    <p className="text-xs text-[#6B6E76] mt-0.5">{m.deliverableSummary}</p>
                  </TableCell>
                  <TableCell className="text-xs text-[#3A3D44]">{m.acceptanceCriteria}</TableCell>
                  <TableCell className="font-mono text-xs tabular-nums text-[#6B6E76]">
                    {formatDate(m.dueDate)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatCurrency(m.amount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>

      <ModalDialog
        open={declineModalOpen}
        onClose={() => {
          if (!submitting) {
            setDeclineError(null);
            setDeclineModalOpen(false);
          }
        }}
        title="Decline Proposal"
        description="Provide a brief reason for declining these terms."
      >
        <form onSubmit={handleDecline} className="space-y-4">
          <div>
            <Label htmlFor="decline-reason">Reason</Label>
            <Textarea
              id="decline-reason"
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="Budget or timeline constraints prevent proceeding."
            />
          </div>
          {declineError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {declineError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={submitting}
              onClick={() => {
                setDeclineError(null);
                setDeclineModalOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={submitting}>
              {submitting ? 'Declining...' : 'Decline Proposal'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
