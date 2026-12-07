export type UserRole = 'client' | 'provider';

export type ProposalStatus =
  | 'draft'
  | 'pending_review'
  | 'counteroffered'
  | 'accepted'
  | 'declined';

export type ProjectStatus =
  | 'active'
  | 'awaiting_funding'
  | 'completed'
  | 'disputed';

export type MilestoneStatus =
  | 'pending'
  | 'in_progress'
  | 'submitted'
  | 'revision_requested'
  | 'approved'
  | 'released'
  | 'disputed';

export type AgreementStatus =
  | 'pending_signature'
  | 'active'
  | 'fulfilled'
  | 'disputed'
  | 'terminated';

export type TransactionType =
  | 'escrow_deposit'
  | 'milestone_release'
  | 'escrow_refund'
  | 'dispute_settlement';

export type TransactionStatus = 'settled' | 'pending' | 'held';

export type DisputeStatus =
  | 'open'
  | 'evidence_review'
  | 'resolved_release'
  | 'resolved_refund'
  | 'resolved_split';

export interface PartyReference {
  id: string;
  name: string;
  organization: string;
  handle: string;
  roleTitle: string;
}

export interface MilestoneDraft {
  id: string;
  index: number;
  title: string;
  deliverableSummary: string;
  acceptanceCriteria: string;
  amount: number;
  dueDate: string;
}

export interface DeliverableSubmission {
  id: string;
  submittedAt: string;
  submittedBy: string;
  artifactReference: string;
  storageObjectPath?: string;
  summaryNotes: string;
  verificationHash: string;
}

export interface Milestone extends MilestoneDraft {
  status: MilestoneStatus;
  submission?: DeliverableSubmission;
  revisionNote?: string;
  releasedAt?: string;
  onchainSubmittedTxHash?: string;
  onchainApprovedTxHash?: string;
  onchainReleasedTxHash?: string;
  tapeoutEvalOutput?: string;
  tapeoutVerifiedAt?: string;
}

export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface ProposalInvitation {
  id: string;
  proposalId: string;
  inviterId: string;
  inviteeEmail: string;
  inviteeRole: UserRole;
  status: InvitationStatus;
  recipientUserId?: string;
  recipientExistsAtInvite: boolean;
  emailSentAt?: string;
  expiresAt: string;
  respondedAt?: string;
  createdAt: string;
  registrationLink?: string;
  emailDispatched?: boolean;
}

export interface InvitationPreview {
  found: boolean;
  status?: InvitationStatus;
  inviteeRole?: UserRole;
  maskedEmail?: string;
  proposalTitle?: string;
  referenceCode?: string;
  inviterName?: string;
  inviterOrg?: string;
  expiresAt?: string;
}

export interface ProposalDiffItem {
  field: string;
  previousValue: string;
  nextValue: string;
}

export interface ProposalRevision {
  version: number;
  createdAt: string;
  proposedByRole: UserRole;
  proposedByName: string;
  rationale: string;
  totalBudget: number;
  targetEndDate: string;
  milestones: MilestoneDraft[];
  diffs: ProposalDiffItem[];
}

export interface Proposal {
  id: string;
  referenceCode: string;
  title: string;
  category: string;
  scopeSummary: string;
  client: PartyReference;
  provider: PartyReference;
  counterpartyEmail?: string;
  initiatedBy: UserRole;
  awaitingResponseFrom: UserRole | null;
  status: ProposalStatus;
  currency: string;
  totalBudget: number;
  targetEndDate: string;
  revisionPeriodDays: number;
  disputeWindowDays: number;
  createdAt: string;
  updatedAt: string;
  milestones: MilestoneDraft[];
  revisions: ProposalRevision[];
  invitation?: ProposalInvitation;
}

export interface Project {
  id: string;
  referenceCode: string;
  agreementId: string;
  proposalId: string;
  title: string;
  category: string;
  scopeSummary: string;
  client: PartyReference;
  provider: PartyReference;
  status: ProjectStatus;
  currency: string;
  totalBudget: number;
  escrowFunded: number;
  escrowReleased: number;
  startDate: string;
  targetEndDate: string;
  milestones: Milestone[];
}

export interface Agreement {
  id: string;
  agreementCode: string;
  projectId: string;
  projectTitle: string;
  clientName: string;
  providerName: string;
  status: AgreementStatus;
  totalValue: number;
  currency: string;
  effectiveDate: string;
  revisionWindowDays: number;
  disputeWindowDays: number;
  milestoneCount: number;
  policyConditions: string[];
  xlayerRegistryState: 'demo_placeholder' | 'pending_deployment' | 'anchored_testnet';
  tapeoutPolicyState: 'demo_placeholder' | 'pending_circuit' | 'verified_tap02';
  xlayerAgreementId?: string;
  xlayerAgreementHash?: string;
  xlayerRegistryTxHash?: string;
  xlayerContractAddress?: string;
  tapeoutCircuitRef?: string;
}

export interface EscrowTransaction {
  id: string;
  referenceCode: string;
  projectId: string;
  projectTitle: string;
  milestoneTitle?: string;
  type: TransactionType;
  status: TransactionStatus;
  amount: number;
  currency: string;
  fromParty: string;
  toParty: string;
  timestamp: string;
  settlementRail:
    | 'Demonstration Ledger'
    | 'PostgreSQL Record (X Layer Planned)'
    | 'X Layer Testnet (Chain 1952)';
  txHash?: string;
  chainId?: number;
  contractAddress?: string;
  explorerUrl?: string;
  tapeoutCircuitRef?: string;
  tapeoutEvalOutput?: string;
}

export interface Dispute {
  id: string;
  caseNumber: string;
  projectId: string;
  projectTitle: string;
  milestoneId: string;
  milestoneTitle: string;
  openedByRole: UserRole;
  openedByName: string;
  counterpartyName: string;
  reasonCategory: 'deliverable_mismatch' | 'missed_deadline' | 'scope_disagreement' | 'approval_stall';
  statement: string;
  evidenceReferences: string[];
  contestedAmount: number;
  currency: string;
  status: DisputeStatus;
  openedAt: string;
  resolutionSummary?: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  timestamp: string;
  read: boolean;
  category: 'proposal' | 'milestone' | 'escrow' | 'dispute';
  targetPath: string;
}

export interface ActivityEvent {
  id: string;
  actor: string;
  action: string;
  subject: string;
  timestamp: string;
  targetPath: string;
}

export interface PendingAction {
  id: string;
  title: string;
  context: string;
  dueLabel: string;
  roleTarget: UserRole;
  actionLabel: string;
  targetPath: string;
}

export type AvailabilityStatus = 'available' | 'limited' | 'booked' | 'unavailable';

export interface PortfolioItem {
  id: string;
  title: string;
  summary: string;
  deliverableType: string;
  year: string;
  externalUrl?: string;
}

export interface VerifiedWorkHistoryItem {
  id: string;
  agreementCode: string;
  title: string;
  category: string;
  effectiveDate: string;
  targetEndDate: string;
  milestoneCount: number;
}

export interface DiscoverableProvider {
  id: string;
  fullName: string;
  organization: string;
  title: string;
  country: string;
  location: string;
  timezone: string;
  bio: string;
  specialties: string[];
  avatarPath?: string;
  avatarUrl?: string;
  availabilityStatus: AvailabilityStatus;
  hourlyRate: number | null;
  projectRateMin: number | null;
  rateCurrency: 'USD' | 'USDC';
  portfolioItems: PortfolioItem[];
  completedProjectsCount: number;
  completedValueTotal: number;
  verifiedWorkHistory: VerifiedWorkHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

export type ProviderSortOption = 'relevance' | 'newest' | 'completed_projects';

export interface ProviderDiscoveryFilters {
  query?: string;
  skill?: string;
  country?: string;
  availability?: AvailabilityStatus | 'all';
  budgetMode?: 'all' | 'hourly' | 'project';
  maxBudget?: number | null;
  sortBy?: ProviderSortOption;
}

export interface UserProfile {
  id: string;
  fullName: string;
  organization: string;
  title: string;
  email: string;
  location: string;
  country?: string;
  timezone: string;
  defaultRole: UserRole;
  bio: string;
  specialties: string[];
  avatarPath?: string;
  avatarUrl?: string;
  isDiscoverable?: boolean;
  availabilityStatus?: AvailabilityStatus;
  hourlyRate?: number | null;
  projectRateMin?: number | null;
  rateCurrency?: 'USD' | 'USDC';
  portfolioItems?: PortfolioItem[];
  verificationStatus: 'Verified Supabase Account' | 'Pending Email Verification' | 'Demonstration Profile';
}

export interface DemoUserSettings {
  emailNotifications: boolean;
  milestoneAlerts: boolean;
  counterofferAlerts: boolean;
  disputeAlerts: boolean;
  autoRequireProofHash: boolean;
  defaultRevisionDays: number;
  defaultDisputeDays: number;
  defaultCurrency: 'USD' | 'USDC';
}
