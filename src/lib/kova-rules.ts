import type {
  Agreement,
  AvailabilityStatus,
  DiscoverableProvider,
  InvitationStatus,
  Milestone,
  MilestoneDraft,
  MilestoneStatus,
  Project,
  Proposal,
  ProposalDiffItem,
  ProviderDiscoveryFilters,
  UserRole,
} from '../types/kova';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(normalizeEmail(email));
}

export function isValidIsoDate(value: string): boolean {
  const trimmed = value.trim();
  if (!DATE_PATTERN.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function resolveEffectiveInvitationStatus(
  invitation: { status: InvitationStatus; expiresAt: string },
  nowMs: number = Date.now()
): InvitationStatus {
  if (invitation.status !== 'pending') {
    return invitation.status;
  }
  const expiresMs = Date.parse(invitation.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    return 'expired';
  }
  return 'pending';
}

export function checkDuplicateInvitation(params: {
  proposals: Proposal[];
  inviteeEmail: string;
  proposalId?: string;
  title?: string;
  nowMs?: number;
}): { duplicate: boolean; reason?: string } {
  const email = normalizeEmail(params.inviteeEmail);
  if (!isValidEmail(email)) {
    return { duplicate: false };
  }
  const nowMs = params.nowMs ?? Date.now();

  if (params.proposalId) {
    const existingProp = params.proposals.find((p) => p.id === params.proposalId);
    if (existingProp?.invitation) {
      const effective = resolveEffectiveInvitationStatus(existingProp.invitation, nowMs);
      const sameEmail = normalizeEmail(existingProp.invitation.inviteeEmail) === email;
      if (sameEmail && (effective === 'pending' || effective === 'accepted')) {
        return {
          duplicate: true,
          reason: `An ${effective} invitation already exists for ${email} on this proposal.`,
        };
      }
      if (!sameEmail && (effective === 'pending' || effective === 'accepted')) {
        return {
          duplicate: true,
          reason: 'This proposal already has an active invitation for another recipient.',
        };
      }
      if (sameEmail && effective === 'declined') {
        return {
          duplicate: true,
          reason: `${email} has already declined this proposal invitation.`,
        };
      }
    }
  }

  if (params.title?.trim()) {
    const normalizedTitle = params.title.trim().toLowerCase();
    const match = params.proposals.find((p) => {
      if (p.status === 'declined' || p.status === 'accepted') return false;
      const targetEmail = normalizeEmail(p.invitation?.inviteeEmail ?? p.counterpartyEmail ?? '');
      if (targetEmail !== email) return false;
      if (p.invitation && resolveEffectiveInvitationStatus(p.invitation, nowMs) === 'expired') {
        return false;
      }
      return p.title.trim().toLowerCase() === normalizedTitle;
    });
    if (match) {
      return {
        duplicate: true,
        reason: `An active proposal ("${match.referenceCode}") for "${params.title.trim()}" is already pending for ${email}.`,
      };
    }
  }

  return { duplicate: false };
}

export function canActorAccessProposal(params: {
  proposal: Proposal;
  actorId?: string;
  actorEmail?: string;
}): boolean {
  const { proposal, actorId, actorEmail } = params;
  if (actorId && (proposal.client.id === actorId || proposal.provider.id === actorId)) {
    return true;
  }
  if (actorId && proposal.invitation?.recipientUserId === actorId) {
    return true;
  }
  if (actorEmail) {
    const normalized = normalizeEmail(actorEmail);
    if (proposal.counterpartyEmail && normalizeEmail(proposal.counterpartyEmail) === normalized) {
      return true;
    }
    if (
      proposal.invitation?.inviteeEmail &&
      normalizeEmail(proposal.invitation.inviteeEmail) === normalized
    ) {
      return true;
    }
  }
  return false;
}

export function canActorRespondToProposal(params: {
  proposal: Proposal;
  actorId?: string;
  actorEmail?: string;
  nowMs?: number;
}): { allowed: boolean; reason?: string } {
  const { proposal, actorId, actorEmail, nowMs } = params;
  if (!canActorAccessProposal({ proposal, actorId, actorEmail })) {
    return {
      allowed: false,
      reason: 'Unauthorized: you are not a participant on this proposal.',
    };
  }
  if (proposal.status !== 'pending_review' && proposal.status !== 'counteroffered') {
    return {
      allowed: false,
      reason: `This proposal is already ${proposal.status}.`,
    };
  }
  if (proposal.invitation) {
    const effectiveStatus = resolveEffectiveInvitationStatus(proposal.invitation, nowMs);
    if (effectiveStatus === 'expired') {
      return {
        allowed: false,
        reason: 'This invitation has expired. Ask the sender to issue a fresh invitation.',
      };
    }
    if (effectiveStatus === 'declined') {
      return {
        allowed: false,
        reason: 'This invitation has already been declined.',
      };
    }
  }
  return { allowed: true };
}

export function generateSecureInviteToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic 64-hex fallback only if WebCrypto subtle is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < value.length; i += 1) {
    h1 ^= value.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
    h2 ^= value.charCodeAt(i) + i;
    h2 = Math.imul(h2, 2246822519);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  ).repeat(4);
}

export interface EscrowDashboardSummary {
  activeProjects: number;
  pendingProposals: number;
  completedProjects: number;
  totalFundsInEscrow: number;
  totalReleasedValue: number;
}

export function calculateDashboardSummary(
  projects: Project[],
  proposals: Proposal[],
  role: UserRole
): EscrowDashboardSummary {
  const activeProjects = projects.filter(
    (p) => p.status === 'active' || p.status === 'awaiting_funding' || p.status === 'disputed'
  ).length;
  const completedProjects = projects.filter((p) => p.status === 'completed').length;

  const pendingProposals = proposals.filter((p) => {
    if (p.status === 'accepted' || p.status === 'declined') return false;
    if (p.invitation && resolveEffectiveInvitationStatus(p.invitation) === 'expired') {
      return false;
    }
    if (role === 'client') {
      return p.awaitingResponseFrom === 'client' || p.initiatedBy === 'client';
    }
    return p.awaitingResponseFrom === 'provider' || p.initiatedBy === 'provider';
  }).length;

  const totalFundsInEscrow = projects.reduce((sum, p) => {
    const remaining = Math.max(0, p.escrowFunded - p.escrowReleased);
    return sum + remaining;
  }, 0);

  const totalReleasedValue = projects.reduce((sum, p) => sum + p.escrowReleased, 0);

  return {
    activeProjects,
    pendingProposals,
    completedProjects,
    totalFundsInEscrow,
    totalReleasedValue,
  };
}

export interface ProjectProgressSummary {
  completedCount: number;
  totalCount: number;
  percentage: number;
  releasedAmount: number;
  lockedAmount: number;
  submittedCount: number;
}

export function calculateProjectProgress(project: Project): ProjectProgressSummary {
  const totalCount = project.milestones.length;
  const completedCount = project.milestones.filter(
    (m) => m.status === 'released' || m.status === 'approved'
  ).length;
  const submittedCount = project.milestones.filter((m) => m.status === 'submitted').length;
  const percentage = totalCount === 0 ? 0 : Math.round((completedCount / totalCount) * 100);
  const releasedAmount = project.escrowReleased;
  const lockedAmount = Math.max(0, project.escrowFunded - project.escrowReleased);

  return {
    completedCount,
    totalCount,
    percentage,
    releasedAmount,
    lockedAmount,
    submittedCount,
  };
}

export function computeProposalDiff(params: {
  prevMilestones: MilestoneDraft[];
  nextMilestones: MilestoneDraft[];
  prevBudget: number;
  nextBudget: number;
  prevEndDate: string;
  nextEndDate: string;
}): ProposalDiffItem[] {
  const diffs: ProposalDiffItem[] = [];

  if (params.prevBudget !== params.nextBudget) {
    diffs.push({
      field: 'Total Agreement Value',
      previousValue: `$${params.prevBudget.toLocaleString('en-US')}`,
      nextValue: `$${params.nextBudget.toLocaleString('en-US')}`,
    });
  }

  if (params.prevEndDate !== params.nextEndDate) {
    diffs.push({
      field: 'Target Completion Date',
      previousValue: params.prevEndDate,
      nextValue: params.nextEndDate,
    });
  }

  if (params.prevMilestones.length !== params.nextMilestones.length) {
    diffs.push({
      field: 'Milestone Count',
      previousValue: `${params.prevMilestones.length} milestones`,
      nextValue: `${params.nextMilestones.length} milestones`,
    });
  }

  const maxLen = Math.max(params.prevMilestones.length, params.nextMilestones.length);
  for (let i = 0; i < maxLen; i += 1) {
    const prev = params.prevMilestones[i];
    const next = params.nextMilestones[i];
    if (!prev && next) {
      diffs.push({
        field: `Milestone ${i + 1} Added`,
        previousValue: 'None',
        nextValue: `${next.title} ($${next.amount.toLocaleString('en-US')})`,
      });
      continue;
    }
    if (prev && !next) {
      diffs.push({
        field: `Milestone ${i + 1} Removed`,
        previousValue: `${prev.title} ($${prev.amount.toLocaleString('en-US')})`,
        nextValue: 'Removed',
      });
      continue;
    }
    if (prev && next) {
      if (prev.amount !== next.amount) {
        diffs.push({
          field: `M${i + 1} Allocation (${next.title})`,
          previousValue: `$${prev.amount.toLocaleString('en-US')}`,
          nextValue: `$${next.amount.toLocaleString('en-US')}`,
        });
      }
      if (prev.dueDate !== next.dueDate) {
        diffs.push({
          field: `M${i + 1} Due Date (${next.title})`,
          previousValue: prev.dueDate,
          nextValue: next.dueDate,
        });
      }
      if (prev.deliverableSummary !== next.deliverableSummary) {
        diffs.push({
          field: `M${i + 1} Deliverable Scope`,
          previousValue: prev.deliverableSummary,
          nextValue: next.deliverableSummary,
        });
      }
    }
  }

  return diffs;
}

export interface ProposalInputValidation {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateProposalInput(input: {
  title: string;
  counterpartyName: string;
  counterpartyEmail?: string;
  requireCounterpartyEmail?: boolean;
  hasTargetProvider?: boolean;
  actorEmail?: string;
  category: string;
  scopeSummary: string;
  targetEndDate: string;
  revisionPeriodDays?: number;
  disputeWindowDays?: number;
  milestones: Array<{ title: string; deliverableSummary: string; amount: number; dueDate: string }>;
}): ProposalInputValidation {
  const errors: Record<string, string> = {};

  if (input.title.trim().length < 2) {
    errors.title = 'Agreement title must be at least 2 characters.';
  }
  if (!input.counterpartyName.trim()) {
    errors.counterpartyName = 'Counterparty name or organization is required.';
  }
  const normalizedInviteEmail = input.counterpartyEmail ? normalizeEmail(input.counterpartyEmail) : '';
  const mustRequireEmail = Boolean(input.requireCounterpartyEmail) && !input.hasTargetProvider;
  if (mustRequireEmail && !normalizedInviteEmail) {
    errors.counterpartyEmail = 'Recipient email address is required to invite a counterparty.';
  } else if (normalizedInviteEmail && !isValidEmail(normalizedInviteEmail)) {
    errors.counterpartyEmail = 'Enter a valid recipient email address.';
  } else if (
    normalizedInviteEmail &&
    input.actorEmail &&
    normalizeEmail(input.actorEmail) === normalizedInviteEmail
  ) {
    errors.counterpartyEmail = 'You cannot invite your own email address.';
  }
  if (!input.category.trim()) {
    errors.category = 'Category is required.';
  }
  if (input.scopeSummary.trim().length < 12) {
    errors.scopeSummary = 'Provide a clear scope summary (at least 12 characters).';
  }
  if (!input.targetEndDate.trim()) {
    errors.targetEndDate = 'Target completion date is required.';
  } else if (!isValidIsoDate(input.targetEndDate)) {
    errors.targetEndDate = 'Enter a valid target completion date (YYYY-MM-DD).';
  }
  if (input.revisionPeriodDays !== undefined) {
    if (
      !Number.isInteger(input.revisionPeriodDays) ||
      input.revisionPeriodDays < 1 ||
      input.revisionPeriodDays > 60
    ) {
      errors.revisionPeriodDays = 'Revision window must be between 1 and 60 days.';
    }
  }
  if (input.disputeWindowDays !== undefined) {
    if (
      !Number.isInteger(input.disputeWindowDays) ||
      input.disputeWindowDays < 1 ||
      input.disputeWindowDays > 60
    ) {
      errors.disputeWindowDays = 'Dispute window must be between 1 and 60 days.';
    }
  }
  if (input.milestones.length === 0) {
    errors.milestones = 'At least one milestone is required.';
  } else {
    input.milestones.forEach((m, idx) => {
      if (!m.title.trim()) {
        errors[`milestone_${idx}_title`] = `Milestone ${idx + 1} title is required.`;
      }
      if (!m.deliverableSummary.trim()) {
        errors[`milestone_${idx}_deliverable`] = `Milestone ${idx + 1} deliverable description is required.`;
      }
      if (!Number.isFinite(m.amount) || m.amount <= 0) {
        errors[`milestone_${idx}_amount`] = `Milestone ${idx + 1} amount must be greater than zero.`;
      }
      if (!m.dueDate.trim()) {
        errors[`milestone_${idx}_dueDate`] = `Milestone ${idx + 1} due date is required.`;
      } else if (!isValidIsoDate(m.dueDate)) {
        errors[`milestone_${idx}_dueDate`] = `Milestone ${idx + 1} due date must be valid (YYYY-MM-DD).`;
      }
    });
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export type MilestoneAction =
  | 'submit_delivery'
  | 'approve_release'
  | 'request_revision'
  | 'open_dispute';

export function canTransitionMilestone(
  status: MilestoneStatus,
  actorRole: UserRole,
  action: MilestoneAction
): boolean {
  if (action === 'submit_delivery') {
    return (
      actorRole === 'provider' &&
      (status === 'in_progress' || status === 'pending' || status === 'revision_requested')
    );
  }
  if (action === 'approve_release') {
    return actorRole === 'client' && (status === 'submitted' || status === 'approved');
  }
  if (action === 'request_revision') {
    return actorRole === 'client' && status === 'submitted';
  }
  if (action === 'open_dispute') {
    return status !== 'released' && status !== 'disputed';
  }
  return false;
}

export interface PolicyEvaluationPreview {
  eligibleForRelease: boolean;
  checks: Array<{ label: string; satisfied: boolean }>;
}

export function evaluateMilestoneReleasePreview(
  milestone: Milestone,
  project: Project,
  agreement?: Agreement
): PolicyEvaluationPreview {
  const remainingEscrow = Math.max(0, project.escrowFunded - project.escrowReleased);
  const hasDeliverable = Boolean(milestone.submission && milestone.submission.artifactReference.trim());
  const isApprovedOrSubmitted = milestone.status === 'submitted' || milestone.status === 'approved';
  const agreementActive = agreement ? agreement.status === 'active' : project.status === 'active';
  const escrowCoversPayout = remainingEscrow >= milestone.amount;

  const checks = [
    { label: 'Deliverable proof recorded', satisfied: hasDeliverable },
    { label: 'Escrow balance covers payout', satisfied: escrowCoversPayout },
    { label: 'Agreement in active status', satisfied: agreementActive },
    { label: 'Client review window ready', satisfied: isApprovedOrSubmitted },
  ];

  return {
    eligibleForRelease: checks.every((c) => c.satisfied),
    checks,
  };
}

// ----------------------------------------------------------------------------
// Service Provider Discovery Rules & Safe Portfolio URL Validation
// ----------------------------------------------------------------------------
export function sanitizeSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validatePortfolioItem(item: {
  title: string;
  summary: string;
  deliverableType: string;
  year: string;
  externalUrl?: string;
}): { valid: boolean; error?: string } {
  if (!item.title.trim()) {
    return { valid: false, error: 'Portfolio sample title is required.' };
  }
  if (item.summary.trim().length < 8) {
    return { valid: false, error: 'Provide a concise summary (at least 8 characters).' };
  }
  if (item.externalUrl && item.externalUrl.trim()) {
    if (!sanitizeSafeHttpUrl(item.externalUrl)) {
      return { valid: false, error: 'Portfolio link must start with https:// or http://.' };
    }
  }
  return { valid: true };
}

const AVAILABILITY_PRIORITY: Record<AvailabilityStatus, number> = {
  available: 0,
  limited: 1,
  booked: 2,
  unavailable: 3,
};

function computeProviderRelevanceScore(provider: DiscoverableProvider, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;

  const terms = q.split(/\s+/).filter(Boolean);
  let score = 0;
  const fullName = provider.fullName.toLowerCase();
  const title = provider.title.toLowerCase();
  const org = provider.organization.toLowerCase();
  const bio = provider.bio.toLowerCase();
  const location = `${provider.country} ${provider.location}`.toLowerCase();
  const skills = provider.specialties.map((s) => s.toLowerCase());

  if (fullName.includes(q)) score += 12;
  if (title.includes(q)) score += 10;
  if (org.includes(q)) score += 6;
  if (skills.some((s) => s === q)) score += 11;
  else if (skills.some((s) => s.includes(q))) score += 8;

  for (const term of terms) {
    if (fullName.includes(term)) score += 4;
    if (title.includes(term)) score += 4;
    if (skills.some((s) => s.includes(term))) score += 4;
    if (org.includes(term)) score += 2;
    if (location.includes(term)) score += 2;
    if (bio.includes(term)) score += 1;
  }

  return score;
}

export function filterAndSortProviders(
  providers: DiscoverableProvider[],
  filters: ProviderDiscoveryFilters
): DiscoverableProvider[] {
  const query = filters.query?.trim().toLowerCase() ?? '';
  const skillFilter = filters.skill?.trim().toLowerCase() ?? '';
  const countryFilter = filters.country?.trim().toLowerCase() ?? '';
  const availability = filters.availability && filters.availability !== 'all' ? filters.availability : null;
  const budgetMode = filters.budgetMode ?? 'all';
  const maxBudget =
    typeof filters.maxBudget === 'number' && Number.isFinite(filters.maxBudget) && filters.maxBudget > 0
      ? filters.maxBudget
      : null;
  const sortBy = filters.sortBy ?? 'relevance';

  const filtered = providers.filter((provider) => {
    if (query) {
      const score = computeProviderRelevanceScore(provider, query);
      if (score === 0) return false;
    }

    if (skillFilter) {
      const matchesSkill =
        provider.specialties.some((s) => s.toLowerCase().includes(skillFilter)) ||
        provider.title.toLowerCase().includes(skillFilter);
      if (!matchesSkill) return false;
    }

    if (countryFilter) {
      const combinedLocation = `${provider.country} ${provider.location}`.toLowerCase();
      if (!combinedLocation.includes(countryFilter)) return false;
    }

    if (availability && provider.availabilityStatus !== availability) {
      return false;
    }

    if (budgetMode === 'hourly') {
      if (provider.hourlyRate === null) return false;
      if (maxBudget !== null && provider.hourlyRate > maxBudget) return false;
    } else if (budgetMode === 'project') {
      if (provider.projectRateMin === null) return false;
      if (maxBudget !== null && provider.projectRateMin > maxBudget) return false;
    } else if (maxBudget !== null) {
      const fitsHourly = provider.hourlyRate !== null && provider.hourlyRate <= maxBudget;
      const fitsProject = provider.projectRateMin !== null && provider.projectRateMin <= maxBudget;
      if (!fitsHourly && !fitsProject) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'newest') {
      const aTime = Date.parse(a.createdAt || a.updatedAt) || 0;
      const bTime = Date.parse(b.createdAt || b.updatedAt) || 0;
      if (bTime !== aTime) return bTime - aTime;
      return b.completedProjectsCount - a.completedProjectsCount;
    }

    if (sortBy === 'completed_projects') {
      if (b.completedProjectsCount !== a.completedProjectsCount) {
        return b.completedProjectsCount - a.completedProjectsCount;
      }
      if (b.completedValueTotal !== a.completedValueTotal) {
        return b.completedValueTotal - a.completedValueTotal;
      }
      return AVAILABILITY_PRIORITY[a.availabilityStatus] - AVAILABILITY_PRIORITY[b.availabilityStatus];
    }

    // Default: relevance
    if (query) {
      const scoreDiff = computeProviderRelevanceScore(b, query) - computeProviderRelevanceScore(a, query);
      if (scoreDiff !== 0) return scoreDiff;
    }

    const availDiff = AVAILABILITY_PRIORITY[a.availabilityStatus] - AVAILABILITY_PRIORITY[b.availabilityStatus];
    if (availDiff !== 0) return availDiff;

    if (b.completedProjectsCount !== a.completedProjectsCount) {
      return b.completedProjectsCount - a.completedProjectsCount;
    }

    return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
  });
}

export function resolveInitialAuthRole(params: {
  urlInviteToken?: string | null;
}): UserRole {
  return params.urlInviteToken?.trim() ? 'provider' : 'client';
}

export function resolveBootstrappingLiveRole(params: {
  pendingSignupRole?: UserRole | null;
  metadataDefaultRole?: unknown;
}): UserRole {
  if (params.pendingSignupRole === 'client' || params.pendingSignupRole === 'provider') {
    return params.pendingSignupRole;
  }
  return params.metadataDefaultRole === 'provider' ? 'provider' : 'client';
}

export function resolveWorkspaceActiveRole(params: {
  previousProfileId?: string | null;
  previousActiveRole?: UserRole | null;
  nextProfileId: string;
  profileDefaultRole: UserRole;
  pendingSignupRole?: UserRole | null;
}): UserRole {
  if (
    params.previousProfileId &&
    params.previousProfileId === params.nextProfileId &&
    (params.previousActiveRole === 'client' || params.previousActiveRole === 'provider')
  ) {
    return params.previousActiveRole;
  }
  if (params.pendingSignupRole === 'client' || params.pendingSignupRole === 'provider') {
    return params.pendingSignupRole;
  }
  return params.profileDefaultRole === 'provider' ? 'provider' : 'client';
}

export function resolveProjectParticipantRole(params: {
  dataSource: 'demonstration' | 'supabase';
  profileId?: string | null;
  clientId?: string | null;
  providerId?: string | null;
  activeRole: UserRole;
}): UserRole {
  if (params.dataSource === 'supabase' && params.profileId) {
    const isClient = Boolean(params.clientId && params.clientId === params.profileId);
    const isProvider = Boolean(params.providerId && params.providerId === params.profileId);
    if (isClient && !isProvider) return 'client';
    if (isProvider && !isClient) return 'provider';
  }
  return params.activeRole;
}

export function mergePendingSkill(skills: string[], pendingSkill: string): string[] {
  const trimmed = pendingSkill.trim();
  if (!trimmed) return skills;
  if (skills.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
    return skills;
  }
  return [...skills.slice(0, 11), trimmed];
}

export function validateProfileSaveInput(params: {
  fullName: string;
  email: string;
  requireEmail: boolean;
  hourlyRateInput: string;
  projectRateMinInput: string;
  specialties: string[];
  pendingSkill: string;
  portfolioDraft?: {
    title: string;
    summary: string;
    deliverableType: string;
    year: string;
    externalUrl: string;
  };
}): {
  valid: boolean;
  error?: string;
  hourlyRate: number | null;
  projectRateMin: number | null;
  mergedSkills: string[];
  pendingPortfolioValid?: boolean;
} {
  if (!params.fullName.trim()) {
    return {
      valid: false,
      error: 'Full name is required.',
      hourlyRate: null,
      projectRateMin: null,
      mergedSkills: params.specialties,
    };
  }
  if (params.requireEmail && !isValidEmail(params.email)) {
    return {
      valid: false,
      error: 'Enter a valid email address.',
      hourlyRate: null,
      projectRateMin: null,
      mergedSkills: params.specialties,
    };
  }

  const parsedHourly = params.hourlyRateInput.trim() ? Number(params.hourlyRateInput) : null;
  const parsedProjectMin = params.projectRateMinInput.trim()
    ? Number(params.projectRateMinInput)
    : null;

  if (parsedHourly !== null && (!Number.isFinite(parsedHourly) || parsedHourly <= 0)) {
    return {
      valid: false,
      error: 'Hourly rate must be greater than zero.',
      hourlyRate: null,
      projectRateMin: null,
      mergedSkills: params.specialties,
    };
  }
  if (parsedProjectMin !== null && (!Number.isFinite(parsedProjectMin) || parsedProjectMin <= 0)) {
    return {
      valid: false,
      error: 'Minimum project rate must be greater than zero.',
      hourlyRate: null,
      projectRateMin: null,
      mergedSkills: params.specialties,
    };
  }

  const mergedSkills = mergePendingSkill(params.specialties, params.pendingSkill);
  const hasDraftPortfolio = Boolean(
    params.portfolioDraft &&
      (params.portfolioDraft.title.trim() ||
        params.portfolioDraft.summary.trim() ||
        params.portfolioDraft.externalUrl.trim())
  );

  if (hasDraftPortfolio && params.portfolioDraft) {
    const check = validatePortfolioItem(params.portfolioDraft);
    if (!check.valid) {
      return {
        valid: false,
        error: check.error ?? 'Complete or clear the work sample fields before saving.',
        hourlyRate: parsedHourly,
        projectRateMin: parsedProjectMin,
        mergedSkills,
        pendingPortfolioValid: false,
      };
    }
    return {
      valid: true,
      hourlyRate: parsedHourly,
      projectRateMin: parsedProjectMin,
      mergedSkills,
      pendingPortfolioValid: true,
    };
  }

  return {
    valid: true,
    hourlyRate: parsedHourly,
    projectRateMin: parsedProjectMin,
    mergedSkills,
    pendingPortfolioValid: false,
  };
}


