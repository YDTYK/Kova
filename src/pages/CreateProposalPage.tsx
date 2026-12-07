import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, MapPin, Plus, Trash2, UserCheck, X } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label, Select, Textarea } from '../components/ui/input';
import { AvailabilityStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { checkDuplicateInvitation, validateProposalInput } from '../lib/kova-rules';
import { formatCurrency } from '../lib/utils';
import type { DiscoverableProvider } from '../types/kova';

interface DraftMilestoneRow {
  title: string;
  deliverableSummary: string;
  acceptanceCriteria: string;
  amount: string;
  dueDate: string;
}

export function CreateProposalPage() {
  const {
    activeRole,
    setActiveRole,
    currentSearch,
    navigate,
    createProposal,
    proposals,
    profile,
    settings,
    getDiscoverableProviderById,
    fetchProviderProfileById,
  } = useKova();

  const providerIdParam = useMemo(
    () => new URLSearchParams(currentSearch).get('provider')?.trim() ?? '',
    [currentSearch]
  );

  const [selectedProvider, setSelectedProvider] = useState<DiscoverableProvider | null>(() =>
    providerIdParam ? getDiscoverableProviderById(providerIdParam) ?? null : null
  );
  const [resolvingProvider, setResolvingProvider] = useState<boolean>(
    Boolean(providerIdParam && !getDiscoverableProviderById(providerIdParam))
  );
  const [providerMissing, setProviderMissing] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Product & Frontend Engineering');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyOrg, setCounterpartyOrg] = useState('');
  const [counterpartyEmail, setCounterpartyEmail] = useState('');
  const [scopeSummary, setScopeSummary] = useState('');
  const [targetEndDate, setTargetEndDate] = useState('2027-02-01');
  const [revisionPeriodDays, setRevisionPeriodDays] = useState(
    String(settings.defaultRevisionDays || 5)
  );
  const [disputeWindowDays, setDisputeWindowDays] = useState(
    String(settings.defaultDisputeDays || 7)
  );
  const [milestones, setMilestones] = useState<DraftMilestoneRow[]>([
    {
      title: 'Phase 1: Specification & Architecture',
      deliverableSummary: '',
      acceptanceCriteria: '',
      amount: '3500',
      dueDate: '2027-01-12',
    },
  ]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const appliedProviderRef = useRef<string | null>(null);
  const defaultsEditedRef = useRef(false);

  useEffect(() => {
    if (!defaultsEditedRef.current) {
      setRevisionPeriodDays(String(settings.defaultRevisionDays || 5));
      setDisputeWindowDays(String(settings.defaultDisputeDays || 7));
    }
  }, [settings.defaultRevisionDays, settings.defaultDisputeDays]);

  useEffect(() => {
    if (!providerIdParam) {
      appliedProviderRef.current = null;
      setSelectedProvider(null);
      setResolvingProvider(false);
      setProviderMissing(false);
      return;
    }

    if (activeRole !== 'client') {
      setActiveRole('client');
    }

    if (appliedProviderRef.current === providerIdParam) {
      return;
    }

    const cached = getDiscoverableProviderById(providerIdParam);
    if (cached) {
      appliedProviderRef.current = providerIdParam;
      setSelectedProvider(cached);
      setCounterpartyName(cached.fullName);
      setCounterpartyOrg(cached.organization || cached.fullName);
      setCounterpartyEmail('');
      setResolvingProvider(false);
      setProviderMissing(false);
      return;
    }

    let active = true;
    setResolvingProvider(true);
    setProviderMissing(false);
    fetchProviderProfileById(providerIdParam)
      .then((resolved) => {
        if (!active) return;
        appliedProviderRef.current = providerIdParam;
        if (resolved) {
          setSelectedProvider(resolved);
          setCounterpartyName(resolved.fullName);
          setCounterpartyOrg(resolved.organization || resolved.fullName);
          setCounterpartyEmail('');
          setProviderMissing(false);
        } else {
          setSelectedProvider(null);
          setProviderMissing(true);
        }
      })
      .catch(() => {
        if (active) {
          setSelectedProvider(null);
          setProviderMissing(true);
        }
      })
      .finally(() => {
        if (active) setResolvingProvider(false);
      });

    return () => {
      active = false;
    };
  }, [
    providerIdParam,
    activeRole,
    setActiveRole,
    getDiscoverableProviderById,
    fetchProviderProfileById,
  ]);

  const clearSelectedProvider = () => {
    appliedProviderRef.current = null;
    setSelectedProvider(null);
    setProviderMissing(false);
    setCounterpartyName('');
    setCounterpartyOrg('');
    navigate('/proposals/new');
  };

  const totalBudget = useMemo(
    () => milestones.reduce((sum, m) => sum + (Number(m.amount) || 0), 0),
    [milestones]
  );

  const addMilestone = () => {
    setMilestones((prev) => [
      ...prev,
      {
        title: `Phase ${prev.length + 1}`,
        deliverableSummary: '',
        acceptanceCriteria: '',
        amount: '2500',
        dueDate: targetEndDate || '2027-02-01',
      },
    ]);
  };

  const removeMilestone = (idx: number) => {
    if (milestones.length <= 1) return;
    setMilestones((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateMilestone = (idx: number, field: keyof DraftMilestoneRow, value: string) => {
    setMilestones((prev) => prev.map((m, i) => (i === idx ? { ...m, [field]: value } : m)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const numericMilestones = milestones.map((m) => ({
      ...m,
      amount: Number(m.amount),
    }));

    const hasBoundProvider = Boolean(selectedProvider && activeRole === 'client');

    if (selectedProvider && selectedProvider.id === profile.id) {
      setSubmitError('You cannot send a proposal to your own profile.');
      return;
    }

    const revDaysNum = Number(revisionPeriodDays);
    const dspDaysNum = Number(disputeWindowDays);

    const validation = validateProposalInput({
      title,
      counterpartyName: hasBoundProvider ? selectedProvider!.fullName : counterpartyName,
      counterpartyEmail: hasBoundProvider ? undefined : counterpartyEmail,
      requireCounterpartyEmail: !hasBoundProvider,
      hasTargetProvider: hasBoundProvider,
      actorEmail: profile.email,
      category,
      scopeSummary,
      targetEndDate,
      revisionPeriodDays: revDaysNum,
      disputeWindowDays: dspDaysNum,
      milestones: numericMilestones,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      setSubmitError('Please review the highlighted fields above before sending your proposal.');
      return;
    }

    if (!hasBoundProvider) {
      const dupCheck = checkDuplicateInvitation({
        proposals,
        inviteeEmail: counterpartyEmail,
        title,
      });
      if (dupCheck.duplicate) {
        const dupMsg = dupCheck.reason ?? 'Duplicate invitation blocked.';
        setErrors({ counterpartyEmail: dupMsg });
        setSubmitError(dupMsg);
        return;
      }
    }

    setErrors({});
    setSubmitting(true);
    try {
      const created = await createProposal({
        title,
        counterpartyName: hasBoundProvider ? selectedProvider!.fullName : counterpartyName,
        counterpartyOrg: hasBoundProvider
          ? selectedProvider!.organization || selectedProvider!.fullName
          : counterpartyOrg,
        counterpartyEmail: hasBoundProvider ? undefined : counterpartyEmail.trim(),
        targetProviderId: hasBoundProvider ? selectedProvider!.id : undefined,
        category,
        scopeSummary,
        targetEndDate,
        revisionPeriodDays: revDaysNum || settings.defaultRevisionDays || 5,
        disputeWindowDays: dspDaysNum || settings.defaultDisputeDays || 7,
        currency: settings.defaultCurrency,
        milestones: numericMilestones,
      });

      if (created.invitation) {
        try {
          window.sessionStorage.setItem(
            `kova_last_invite_${created.id}`,
            JSON.stringify(created.invitation)
          );
        } catch {
          // Ignore storage quota errors
        }
      }

      navigate(`/proposals/${created.id}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to send proposal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumb={['Workspace', 'Proposals', 'New Proposal']}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate('/proposals')}>
          <ArrowLeft className="h-4 w-4" />
          <span>Cancel</span>
        </Button>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl" noValidate>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
              New Project Proposal
            </h1>
            <p className="mt-1 text-sm text-[#6B6E76]">
              Sending as{' '}
              <span className="font-medium text-[#14161A]">
                {activeRole === 'client' ? 'Client' : 'Service Provider'}
              </span>
              . Set clear deliverables, schedules, and milestone amounts.
            </p>
          </div>
          {!selectedProvider && activeRole === 'client' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => navigate('/professionals')}
            >
              Browse Find Professionals
            </Button>
          )}
        </div>

        <Card>
          <CardHeader className="border-b border-[#E2E0DA]">
            <CardTitle>Offer Terms &amp; Counterparty</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {resolvingProvider && (
              <div className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-4 text-xs text-[#6B6E76]">
                Loading selected service provider profile...
              </div>
            )}

            {providerMissing && !resolvingProvider && !selectedProvider && (
              <div
                role="status"
                className="rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7]/60 p-4 text-xs text-[#92400E]"
              >
                The requested provider profile is unavailable or no longer listed in discovery.
                You can still invite a counterparty directly using their name and email below.
              </div>
            )}

            {selectedProvider && (
              <div className="rounded-md border border-[#3D5BFF]/40 bg-[#F3F2EE] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14161A]">
                      <UserCheck className="h-3.5 w-3.5 text-[#3D5BFF]" />
                      <span>Selected Service Provider</span>
                    </span>
                    <AvailabilityStatusDisplay status={selectedProvider.availabilityStatus} />
                  </div>
                  <p className="text-sm font-semibold text-[#14161A]">
                    {selectedProvider.fullName}
                    {selectedProvider.organization ? ` · ${selectedProvider.organization}` : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B6E76]">
                    <span>{selectedProvider.title}</span>
                    {(selectedProvider.location || selectedProvider.country) && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        <span>{selectedProvider.location || selectedProvider.country}</span>
                      </span>
                    )}
                    {selectedProvider.hourlyRate && (
                      <span className="font-mono tabular-nums text-[#14161A]">
                        {formatCurrency(selectedProvider.hourlyRate)}/hr
                      </span>
                    )}
                    {selectedProvider.projectRateMin && (
                      <span className="font-mono tabular-nums text-[#14161A]">
                        From {formatCurrency(selectedProvider.projectRateMin)}
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={clearSelectedProvider}
                  className="shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Change Recipient</span>
                </Button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="prop-title">Project Title</Label>
                <Input
                  id="prop-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Payment Gateway Integration"
                />
                {errors.title && (
                  <p className="mt-1 text-xs text-[#991B1B]">{errors.title}</p>
                )}
              </div>
              <div>
                <Label htmlFor="prop-category">Category</Label>
                <Select
                  id="prop-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="Product & Frontend Engineering">
                    Product &amp; Frontend Engineering
                  </option>
                  <option value="Backend Architecture">Backend Architecture</option>
                  <option value="Design Systems">Design Systems</option>
                  <option value="Security & Compliance">Security &amp; Compliance</option>
                  <option value="Financial Operations">Financial Operations</option>
                </Select>
                {errors.category && (
                  <p className="mt-1 text-xs text-[#991B1B]">{errors.category}</p>
                )}
              </div>
            </div>

            {!selectedProvider && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="prop-cp-name">
                    {activeRole === 'client' ? 'Provider Name' : 'Client Name'}
                  </Label>
                  <Input
                    id="prop-cp-name"
                    value={counterpartyName}
                    onChange={(e) => setCounterpartyName(e.target.value)}
                    placeholder="e.g. Elena Vance"
                  />
                  {errors.counterpartyName && (
                    <p className="mt-1 text-xs text-[#991B1B]">{errors.counterpartyName}</p>
                  )}
                </div>
                <div>
                  <Label htmlFor="prop-cp-org">Organization</Label>
                  <Input
                    id="prop-cp-org"
                    value={counterpartyOrg}
                    onChange={(e) => setCounterpartyOrg(e.target.value)}
                    placeholder="e.g. Vance Systems Studio"
                  />
                </div>
                <div>
                  <Label htmlFor="prop-cp-email">
                    {activeRole === 'client' ? 'Service Provider Email' : 'Client Email'}
                  </Label>
                  <Input
                    id="prop-cp-email"
                    type="email"
                    value={counterpartyEmail}
                    onChange={(e) => setCounterpartyEmail(e.target.value)}
                    placeholder="elena@vancesystems.io"
                  />
                  {errors.counterpartyEmail ? (
                    <p className="mt-1 text-xs text-[#991B1B]">{errors.counterpartyEmail}</p>
                  ) : (
                    <p className="mt-1 text-[11px] text-[#6B6E76]">
                      Notifies existing KOVA users in-app or sends a registration link.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div>
              <Label htmlFor="prop-scope">Scope Summary</Label>
              <Textarea
                id="prop-scope"
                value={scopeSummary}
                onChange={(e) => setScopeSummary(e.target.value)}
                placeholder="Summarize the deliverables, responsibilities, and expected outcome."
              />
              {errors.scopeSummary && (
                <p className="mt-1 text-xs text-[#991B1B]">{errors.scopeSummary}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="prop-end-date">Target Completion Date</Label>
                <Input
                  id="prop-end-date"
                  type="date"
                  value={targetEndDate}
                  onChange={(e) => setTargetEndDate(e.target.value)}
                />
                {errors.targetEndDate && (
                  <p className="mt-1 text-xs text-[#991B1B]">{errors.targetEndDate}</p>
                )}
              </div>
              <div>
                <Label htmlFor="prop-rev-days">Revision Window (Days)</Label>
                <Input
                  id="prop-rev-days"
                  type="number"
                  min={1}
                  max={60}
                  value={revisionPeriodDays}
                  onChange={(e) => {
                    defaultsEditedRef.current = true;
                    setRevisionPeriodDays(e.target.value);
                  }}
                />
                {errors.revisionPeriodDays && (
                  <p className="mt-1 text-xs text-[#991B1B]">{errors.revisionPeriodDays}</p>
                )}
              </div>
              <div>
                <Label htmlFor="prop-dsp-days">Dispute Window (Days)</Label>
                <Input
                  id="prop-dsp-days"
                  type="number"
                  min={1}
                  max={60}
                  value={disputeWindowDays}
                  onChange={(e) => {
                    defaultsEditedRef.current = true;
                    setDisputeWindowDays(e.target.value);
                  }}
                />
                {errors.disputeWindowDays && (
                  <p className="mt-1 text-xs text-[#991B1B]">{errors.disputeWindowDays}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 space-y-0 border-b border-[#E2E0DA]">
            <CardTitle>Milestones &amp; Payment Schedule</CardTitle>
            <div className="flex items-center justify-between sm:justify-end gap-4">
              <span className="font-mono text-sm font-semibold tabular-nums text-[#14161A]">
                Total: {formatCurrency(totalBudget)}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={addMilestone}>
                <Plus className="h-3.5 w-3.5" />
                <span>Add Milestone</span>
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-6 divide-y divide-[#EAE8E2]">
            {errors.milestones && (
              <p className="text-xs font-medium text-[#991B1B]">{errors.milestones}</p>
            )}
            {milestones.map((m, idx) => (
              <div key={idx} className={idx > 0 ? 'pt-5 space-y-3' : 'space-y-3'}>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[#3D5BFF]">
                    Milestone {idx + 1}
                  </span>
                  {milestones.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeMilestone(idx)}
                      className="inline-flex items-center gap-1 text-xs text-[#991B1B] hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label htmlFor={`ms-title-${idx}`}>Title</Label>
                    <Input
                      id={`ms-title-${idx}`}
                      value={m.title}
                      onChange={(e) => updateMilestone(idx, 'title', e.target.value)}
                    />
                    {errors[`milestone_${idx}_title`] && (
                      <p className="mt-1 text-xs text-[#991B1B]">
                        {errors[`milestone_${idx}_title`]}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`ms-amount-${idx}`}>Amount ({settings.defaultCurrency})</Label>
                    <Input
                      id={`ms-amount-${idx}`}
                      type="number"
                      min={1}
                      value={m.amount}
                      onChange={(e) => updateMilestone(idx, 'amount', e.target.value)}
                    />
                    {errors[`milestone_${idx}_amount`] && (
                      <p className="mt-1 text-xs text-[#991B1B]">
                        {errors[`milestone_${idx}_amount`]}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`ms-due-${idx}`}>Due Date</Label>
                    <Input
                      id={`ms-due-${idx}`}
                      type="date"
                      value={m.dueDate}
                      onChange={(e) => updateMilestone(idx, 'dueDate', e.target.value)}
                    />
                    {errors[`milestone_${idx}_dueDate`] && (
                      <p className="mt-1 text-xs text-[#991B1B]">
                        {errors[`milestone_${idx}_dueDate`]}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor={`ms-deliv-${idx}`}>Deliverable</Label>
                    <Input
                      id={`ms-deliv-${idx}`}
                      value={m.deliverableSummary}
                      onChange={(e) => updateMilestone(idx, 'deliverableSummary', e.target.value)}
                      placeholder="What will be delivered"
                    />
                    {errors[`milestone_${idx}_deliverable`] && (
                      <p className="mt-1 text-xs text-[#991B1B]">
                        {errors[`milestone_${idx}_deliverable`]}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`ms-accept-${idx}`}>Acceptance Criteria</Label>
                    <Input
                      id={`ms-accept-${idx}`}
                      value={m.acceptanceCriteria}
                      onChange={(e) => updateMilestone(idx, 'acceptanceCriteria', e.target.value)}
                      placeholder="How completion will be verified"
                    />
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {submitError && (
          <p role="alert" className="text-xs font-medium text-[#991B1B]">
            {submitError}
          </p>
        )}

        <div className="flex items-center justify-end gap-3">
          <Button variant="outline" onClick={() => navigate('/proposals')} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="cobalt" size="lg" disabled={submitting}>
            {submitting ? 'Sending Proposal...' : 'Send Proposal'}
          </Button>
        </div>
      </form>
    </AppShell>
  );
}
