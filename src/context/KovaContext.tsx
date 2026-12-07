import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  derivePendingActions,
  initialActivities,
  initialAgreements,
  initialDiscoverableProviders,
  initialDisputes,
  initialNotifications,
  initialProjects,
  initialProposals,
  initialSettings,
  initialUserProfile,
  initialTransactions,
} from '../data/demo-data';
import {
  canActorRespondToProposal,
  checkDuplicateInvitation,
  computeProposalDiff,
  generateSecureInviteToken,
  isValidEmail,
  normalizeEmail,
  resolveBootstrappingLiveRole,
  resolveWorkspaceActiveRole,
} from '../lib/kova-rules';
import {
  computeFileSha256Hex,
  getSupabaseClient,
  getXLayerExplorerTxUrl,
  isSupabaseConfigured,
  kovaService,
  type CreateProposalResult,
  type OnchainRecordInput,
} from '../services';
import type {
  ActivityEvent,
  Agreement,
  DemoUserSettings,
  DiscoverableProvider,
  Dispute,
  EscrowTransaction,
  MilestoneDraft,
  NotificationItem,
  PendingAction,
  Project,
  Proposal,
  ProposalInvitation,
  UserProfile,
  UserRole,
  VerifiedWorkHistoryItem,
} from '../types/kova';

const STORAGE_KEY = 'kova_demo_workspace_v1';
const USER_SETTINGS_STORAGE_KEY = 'kova_user_settings_v1';
const PENDING_INVITE_STORAGE_KEY = 'kova_pending_invite_token';
const PENDING_SIGNUP_ROLE_KEY = 'kova_pending_signup_role';

function loadUserSettings(): DemoUserSettings {
  try {
    const raw = window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (!raw) return initialSettings;
    const parsed = JSON.parse(raw) as Partial<DemoUserSettings>;
    return {
      ...initialSettings,
      ...parsed,
    };
  } catch {
    return initialSettings;
  }
}

export function readInviteTokenFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('invite')?.trim();
    return fromUrl || null;
  } catch {
    return null;
  }
}

export function readStoredInviteToken(): string | null {
  try {
    const fromUrl = readInviteTokenFromUrl();
    if (fromUrl) {
      window.sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return window.sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearStoredInviteToken() {
  try {
    window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function storePendingSignupRole(role: UserRole) {
  try {
    window.sessionStorage.setItem(PENDING_SIGNUP_ROLE_KEY, role);
  } catch {
    // Ignore storage errors
  }
}

export function readStoredPendingSignupRole(): UserRole | null {
  try {
    const val = window.sessionStorage.getItem(PENDING_SIGNUP_ROLE_KEY);
    return val === 'client' || val === 'provider' ? val : null;
  } catch {
    return null;
  }
}

export function clearStoredPendingSignupRole() {
  try {
    window.sessionStorage.removeItem(PENDING_SIGNUP_ROLE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface StoredState {
  activeRole: UserRole;
  isDemoAuthenticated: boolean;
  profile: UserProfile;
  settings: DemoUserSettings;
  proposals: Proposal[];
  projects: Project[];
  agreements: Agreement[];
  transactions: EscrowTransaction[];
  disputes: Dispute[];
  notifications: NotificationItem[];
  activities: ActivityEvent[];
}

function getDefaultDemoState(): StoredState {
  return {
    activeRole: 'client',
    isDemoAuthenticated: false,
    profile: initialUserProfile,
    settings: loadUserSettings(),
    proposals: initialProposals,
    projects: initialProjects,
    agreements: initialAgreements,
    transactions: initialTransactions,
    disputes: initialDisputes,
    notifications: initialNotifications,
    activities: initialActivities,
  };
}

function getEmptyLiveState(profile: UserProfile, initialRole?: UserRole): StoredState {
  return {
    activeRole: initialRole ?? profile.defaultRole,
    isDemoAuthenticated: true,
    profile,
    settings: loadUserSettings(),
    proposals: [],
    projects: [],
    agreements: [],
    transactions: [],
    disputes: [],
    notifications: [],
    activities: [],
  };
}

function getBootstrappingLiveState(
  user: User,
  pendingSignupRole: UserRole | null
): StoredState {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const role = resolveBootstrappingLiveRole({
    pendingSignupRole,
    metadataDefaultRole: meta.default_role,
  });
  const fullName =
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    user.email?.split('@')[0] ||
    'KOVA Member';

  return getEmptyLiveState(
    {
      id: user.id,
      fullName,
      organization: '',
      title: '',
      email: user.email ?? '',
      location: '',
      country: '',
      timezone: 'UTC',
      defaultRole: role,
      bio: '',
      specialties: [],
      isDiscoverable: false,
      availabilityStatus: 'available',
      hourlyRate: null,
      projectRateMin: null,
      rateCurrency: 'USD',
      portfolioItems: [],
      verificationStatus: user.email_confirmed_at
        ? 'Verified Supabase Account'
        : 'Pending Email Verification',
    },
    role
  );
}

function loadInitialState(): StoredState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultDemoState();
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    return {
      ...getDefaultDemoState(),
      ...parsed,
    };
  } catch {
    return getDefaultDemoState();
  }
}

function resolveInitialPath(): string {
  const params = new URLSearchParams(window.location.search);
  if (params.get('autostart') === '1' && window.location.pathname === '/') {
    return '/dashboard';
  }
  return window.location.pathname || '/';
}

export interface CreateProposalPayload {
  title: string;
  counterpartyName: string;
  counterpartyOrg: string;
  counterpartyEmail?: string;
  targetProviderId?: string;
  category: string;
  currency?: 'USD' | 'USDC';
  scopeSummary: string;
  targetEndDate: string;
  revisionPeriodDays: number;
  disputeWindowDays: number;
  milestones: Array<{
    title: string;
    deliverableSummary: string;
    acceptanceCriteria: string;
    amount: number;
    dueDate: string;
  }>;
}

interface KovaContextValue {
  currentPath: string;
  currentSearch: string;
  navigate: (path: string) => void;
  dataSource: 'supabase' | 'demonstration';
  supabaseConfigured: boolean;
  authUser: User | null;
  authLoading: boolean;
  dataLoading: boolean;
  actionError: string | null;
  clearActionError: () => void;
  refreshWorkspace: () => Promise<void>;
  activeRole: UserRole;
  setActiveRole: (role: UserRole) => void;
  isDemoAuthenticated: boolean;
  signInDemo: (role?: UserRole) => void;
  signOutDemo: () => Promise<void>;
  profile: UserProfile;
  settings: DemoUserSettings;
  proposals: Proposal[];
  projects: Project[];
  agreements: Agreement[];
  transactions: EscrowTransaction[];
  disputes: Dispute[];
  notifications: NotificationItem[];
  activities: ActivityEvent[];
  pendingActions: PendingAction[];
  unreadCount: number;
  discoverableProviders: DiscoverableProvider[];
  discoveryLoading: boolean;
  discoveryError: string | null;
  refreshDiscoverableProviders: () => Promise<void>;
  getDiscoverableProviderById: (providerId: string) => DiscoverableProvider | undefined;
  fetchProviderProfileById: (providerId: string) => Promise<DiscoverableProvider | null>;
  createProposal: (payload: CreateProposalPayload) => Promise<CreateProposalResult>;
  sendProposalInvitation: (
    proposalId: string,
    inviteeEmail: string
  ) => Promise<NonNullable<CreateProposalResult['invitation']>>;
  submitCounteroffer: (
    proposalId: string,
    milestones: MilestoneDraft[],
    targetEndDate: string,
    rationale: string
  ) => Promise<void>;
  acceptProposal: (proposalId: string) => Promise<string | null>;
  declineProposal: (proposalId: string, reason: string) => Promise<void>;
  submitMilestoneDelivery: (
    projectId: string,
    milestoneId: string,
    artifactReference: string,
    summaryNotes: string,
    file?: File | null
  ) => Promise<void>;
  approveMilestoneRelease: (projectId: string, milestoneId: string) => Promise<void>;
  requestMilestoneRevision: (projectId: string, milestoneId: string, note: string) => Promise<void>;
  openDispute: (params: {
    projectId: string;
    milestoneId: string;
    reasonCategory: Dispute['reasonCategory'];
    statement: string;
    evidenceReference: string;
  }) => Promise<void>;
  resolveDisputeDemo: (
    disputeId: string,
    outcome: 'resolved_release' | 'resolved_refund' | 'resolved_split',
    resolutionSummary: string
  ) => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  uploadAvatar: (file: File) => Promise<void>;
  getDeliverableUrl: (storageObjectPath: string) => Promise<string | null>;
  updateSettings: (updates: Partial<DemoUserSettings>) => void;
  resetDemoWorkspace: () => void;
  recordOnchainEvent: (params: {
    projectId: string;
    milestoneId?: string;
    actionType: OnchainRecordInput['actionType'];
    txHash: string;
    contractAddress: string;
    chainId: number;
    amountUsd?: number;
    amountOkb?: string;
    tapeoutProcessor?: string;
    tapeoutCircuitId?: number;
    tapeoutEvalOutput?: string;
    agreementIdHex?: string;
    agreementHashHex?: string;
  }) => Promise<void>;
}

const KovaContext = createContext<KovaContextValue | null>(null);

export function KovaProvider({ children }: { children: React.ReactNode }) {
  const supabaseConfigured = isSupabaseConfigured();
  const [demoState, setDemoState] = useState<StoredState>(loadInitialState);
  const [liveState, setLiveState] = useState<StoredState | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(supabaseConfigured);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState<string>(resolveInitialPath);
  const [currentSearch, setCurrentSearch] = useState<string>(() => window.location.search || '');
  const [supabaseProviders, setSupabaseProviders] = useState<DiscoverableProvider[]>([]);
  const [discoveryLoading, setDiscoveryLoading] = useState<boolean>(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  const lastAuthUserIdRef = useRef<string | null>(null);

  const dataSource: 'supabase' | 'demonstration' =
    supabaseConfigured && authUser ? 'supabase' : 'demonstration';

  const bootstrappingLiveState = useMemo(
    () =>
      dataSource === 'supabase' && authUser && !liveState
        ? getBootstrappingLiveState(authUser, readStoredPendingSignupRole())
        : null,
    [dataSource, authUser, liveState]
  );

  const activeState =
    dataSource === 'supabase'
      ? (liveState ?? bootstrappingLiveState ?? demoState)
      : demoState;

  useEffect(() => {
    if (dataSource === 'demonstration') {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(demoState));
      } catch {
        // Ignore storage errors
      }
    }
  }, [demoState, dataSource]);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname || '/');
      setCurrentSearch(window.location.search || '');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    const [rawPathname, rawSearch] = path.split('?');
    const cleanPathname = rawPathname || '/';
    const searchStr = rawSearch ? `?${rawSearch}` : '';
    const fullTarget = `${cleanPathname}${searchStr}`;
    if (`${window.location.pathname}${window.location.search}` !== fullTarget) {
      window.history.pushState({}, '', fullTarget);
    }
    setCurrentPath(cleanPathname);
    setCurrentSearch(searchStr);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const refreshDiscoverableProviders = useCallback(async () => {
    if (dataSource !== 'supabase') {
      setDiscoveryError(null);
      return;
    }
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    try {
      const list = await kovaService.fetchDiscoverableProviders();
      setSupabaseProviders(list);
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : 'Unable to load service provider directory.'
      );
    } finally {
      setDiscoveryLoading(false);
    }
  }, [dataSource]);

  const loadSupabaseWorkspace = useCallback(
    async (user: User, options?: { redirectOnClaim?: boolean }) => {
      setDataLoading(true);
      setActionError(null);
      let claimedFocusProposalId: string | null = null;
      try {
        const pendingInviteToken = readStoredInviteToken() ?? undefined;
        try {
          const claimRes = await kovaService.claimPendingInvitations(user, pendingInviteToken);
          if (!claimRes.requiresVerification) {
            clearStoredInviteToken();
          }
          if (claimRes.expired) {
            setActionError(
              'The proposal invitation link you opened has expired. Ask the sender to issue a new invitation.'
            );
          } else if (claimRes.focusProposalId) {
            claimedFocusProposalId = claimRes.focusProposalId;
          } else if (claimRes.proposalIds.length > 0) {
            claimedFocusProposalId = claimRes.proposalIds[0];
          }
        } catch (claimErr) {
          clearStoredInviteToken();
          const claimMsg =
            claimErr instanceof Error ? claimErr.message : 'Unable to claim proposal invitation.';
          setActionError(claimMsg);
        }

        const pendingSignupRole = readStoredPendingSignupRole();
        const [initialProfile, snapshot] = await Promise.all([
          kovaService.fetchOrCreateProfile(user),
          kovaService.fetchWorkspaceData(user.id),
        ]);
        let profile = initialProfile;
        if (pendingSignupRole && profile.defaultRole !== pendingSignupRole) {
          try {
            profile = await kovaService.updateProfileRecord(
              user.id,
              { defaultRole: pendingSignupRole },
              {
                emailConfirmed: Boolean(user.email_confirmed_at),
                fallbackEmail: user.email ?? undefined,
                fallbackName: profile.fullName,
              }
            );
          } catch {
            profile = { ...profile, defaultRole: pendingSignupRole };
          }
        }
        clearStoredPendingSignupRole();

        setLiveState((prev) => {
          const resolvedRole = resolveWorkspaceActiveRole({
            previousProfileId: prev?.profile.id ?? null,
            previousActiveRole: prev?.activeRole ?? null,
            nextProfileId: profile.id,
            profileDefaultRole: profile.defaultRole,
            pendingSignupRole,
          });
          return {
            ...getEmptyLiveState(profile, resolvedRole),
            activeRole: resolvedRole,
            ...snapshot,
            profile,
          };
        });

        // Refresh discoverable provider directory in background for authenticated sessions
        kovaService
          .fetchDiscoverableProviders()
          .then((list) => {
            setSupabaseProviders(list);
            setDiscoveryError(null);
          })
          .catch((err) => {
            setDiscoveryError(
              err instanceof Error ? err.message : 'Unable to load service provider directory.'
            );
          });

        if (options?.redirectOnClaim) {
          if (claimedFocusProposalId) {
            navigate(`/proposals/${claimedFocusProposalId}`);
          } else {
            navigate('/dashboard');
          }
        }
      } catch (err) {
        const rawMessage =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err && 'message' in err
            ? String((err as { message: unknown }).message)
            : 'Failed to load Supabase workspace.';
        const code =
          typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
        if (code === 'PGRST205' || rawMessage.includes('schema cache')) {
          setActionError(
            'Supabase Auth succeeded, but the KOVA database tables or columns are missing. Run the SQL files in supabase/migrations/ (001 through 009) inside your Supabase SQL Editor.'
          );
        } else if (code === '42501' || /permission denied for table/i.test(rawMessage)) {
          setActionError(
            rawMessage.includes('202612070001')
              ? rawMessage
              : `Supabase database permissions error (${rawMessage}). Run supabase/migrations/202612070001_kova_profiles_grants_and_proposal_fix.sql in your Supabase SQL Editor.`
          );
        } else {
          setActionError(rawMessage);
        }
      } finally {
        setDataLoading(false);
      }
    },
    [navigate]
  );

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;
    // Capture ?invite=<token> immediately before Supabase strips or modifies URL
    readStoredInviteToken();

    client.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const sessionUser = data.session?.user ?? null;
      lastAuthUserIdRef.current = sessionUser?.id ?? null;
      setAuthUser(sessionUser);
      setAuthLoading(false);
      if (sessionUser) {
        const onCallback = window.location.pathname === '/auth/callback';
        void loadSupabaseWorkspace(sessionUser, { redirectOnClaim: onCallback });
      }
    });

    const { data: subscription } = client.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      const nextUser = session?.user ?? null;
      const prevUserId = lastAuthUserIdRef.current;
      const nextUserId = nextUser?.id ?? null;
      if (prevUserId !== nextUserId) {
        setLiveState(null);
      }
      lastAuthUserIdRef.current = nextUserId;
      setAuthUser(nextUser);
      setAuthLoading(false);

      if (event === 'PASSWORD_RECOVERY') {
        navigate('/auth/reset-password');
        return;
      }

      if (nextUser) {
        const onCallback = window.location.pathname === '/auth/callback';
        void loadSupabaseWorkspace(nextUser, { redirectOnClaim: onCallback });
      } else {
        setLiveState(null);
      }
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, [loadSupabaseWorkspace, navigate]);

  const refreshWorkspace = useCallback(async () => {
    if (authUser && supabaseConfigured) {
      await loadSupabaseWorkspace(authUser);
    }
  }, [authUser, supabaseConfigured, loadSupabaseWorkspace]);

  const setActiveRole = useCallback(
    (role: UserRole) => {
      if (dataSource === 'supabase') {
        setLiveState((prev) => {
          if (prev) return { ...prev, activeRole: role };
          if (authUser) {
            return {
              ...getBootstrappingLiveState(authUser, role),
              activeRole: role,
            };
          }
          return prev;
        });
      } else {
        setDemoState((prev) => ({ ...prev, activeRole: role }));
      }
    },
    [dataSource, authUser]
  );

  const signInDemo = useCallback(
    (role?: UserRole) => {
      setDemoState((prev) => ({
        ...prev,
        isDemoAuthenticated: true,
        activeRole: role ?? prev.activeRole,
      }));
      navigate('/dashboard');
    },
    [navigate]
  );

  const signOutDemo = useCallback(async () => {
    clearStoredPendingSignupRole();
    if (dataSource === 'supabase') {
      await kovaService.signOut();
      lastAuthUserIdRef.current = null;
      setAuthUser(null);
      setLiveState(null);
    } else {
      setDemoState((prev) => ({ ...prev, isDemoAuthenticated: false }));
    }
    navigate('/login');
  }, [dataSource, navigate]);

  const createProposal = useCallback(
    async (payload: CreateProposalPayload): Promise<CreateProposalResult> => {
      if (dataSource === 'supabase' && authUser) {
        const actorProfile =
          liveState?.profile ?? (await kovaService.fetchOrCreateProfile(authUser));
        const actorRole =
          liveState?.activeRole ??
          bootstrappingLiveState?.activeRole ??
          actorProfile.defaultRole;
        const result = await kovaService.createProposalRecord({
          actorProfile,
          actorRole,
          input: {
            ...payload,
            currency: payload.currency ?? activeState.settings.defaultCurrency,
          },
        });
        try {
          await loadSupabaseWorkspace(authUser);
        } catch {
          // Non-fatal refresh error after creation
        }
        return result;
      }

      const targetProviderId = payload.targetProviderId?.trim() || undefined;
      if (targetProviderId && targetProviderId === demoState.profile.id) {
        throw new Error('You cannot send a proposal to your own profile.');
      }

      const normalizedEmail = payload.counterpartyEmail?.trim()
        ? normalizeEmail(payload.counterpartyEmail)
        : '';

      if (normalizedEmail) {
        if (!isValidEmail(normalizedEmail)) {
          throw new Error('Enter a valid recipient email address.');
        }
        if (normalizeEmail(demoState.profile.email) === normalizedEmail) {
          throw new Error('You cannot invite your own email address.');
        }
        const dupCheck = checkDuplicateInvitation({
          proposals: demoState.proposals,
          inviteeEmail: normalizedEmail,
          title: payload.title,
        });
        if (dupCheck.duplicate) {
          throw new Error(dupCheck.reason ?? 'Duplicate invitation blocked.');
        }
      } else if (targetProviderId) {
        const dupDirect = demoState.proposals.find(
          (p) =>
            p.status !== 'accepted' &&
            p.status !== 'declined' &&
            p.provider.id === targetProviderId &&
            p.title.trim().toLowerCase() === payload.title.trim().toLowerCase()
        );
        if (dupDirect) {
          throw new Error(
            `An active proposal ("${dupDirect.referenceCode}") for "${payload.title.trim()}" is already pending for this provider.`
          );
        }
      }

      const now = new Date().toISOString().slice(0, 10);
      const id = `prop-${Date.now()}`;
      const refNum = Math.floor(2050 + (Date.now() % 800));
      const milestones: MilestoneDraft[] = payload.milestones.map((m, idx) => ({
        id: `pm-${Date.now()}-${idx + 1}`,
        index: idx + 1,
        title: m.title.trim(),
        deliverableSummary: m.deliverableSummary.trim(),
        acceptanceCriteria: m.acceptanceCriteria.trim() || 'Written acceptance sign-off',
        amount: Number(m.amount),
        dueDate: m.dueDate,
      }));
      const totalBudget = milestones.reduce((sum, m) => sum + m.amount, 0);

      const selfParty = {
        id: demoState.profile.id,
        name: demoState.profile.fullName,
        organization: demoState.profile.organization,
        handle: '@cbennett',
        roleTitle: demoState.profile.title,
      };
      const matchedDirectoryProvider = targetProviderId
        ? initialDiscoverableProviders.find((p) => p.id === targetProviderId)
        : undefined;
      const counterparty = {
        id: targetProviderId ?? `cp-${Date.now()}`,
        name: payload.counterpartyName.trim(),
        organization: payload.counterpartyOrg.trim() || payload.counterpartyName.trim(),
        handle: `@${
          payload.counterpartyName
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 12) || 'partner'
        }`,
        roleTitle:
          matchedDirectoryProvider?.title ??
          (demoState.activeRole === 'client' ? 'Service Provider' : 'Client Lead'),
      };

      const counterpartyRole: UserRole = demoState.activeRole === 'client' ? 'provider' : 'client';
      const inviteToken = normalizedEmail ? generateSecureInviteToken() : undefined;
      const registrationLink = inviteToken
        ? `${window.location.origin}/register?invite=${inviteToken}`
        : undefined;
      const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

      const demoInvitation: ProposalInvitation | undefined = normalizedEmail
        ? {
            id: `inv-${Date.now()}`,
            proposalId: id,
            inviterId: demoState.profile.id,
            inviteeEmail: normalizedEmail,
            inviteeRole: counterpartyRole,
            status: 'pending',
            recipientExistsAtInvite: false,
            expiresAt,
            createdAt: new Date().toISOString(),
            registrationLink,
            emailDispatched: false,
          }
        : undefined;

      const newProposal: Proposal = {
        id,
        referenceCode: `KOVA-PRP-${refNum}`,
        title: payload.title.trim(),
        category: payload.category,
        scopeSummary: payload.scopeSummary.trim(),
        client: demoState.activeRole === 'client' ? selfParty : counterparty,
        provider: demoState.activeRole === 'provider' ? selfParty : counterparty,
        counterpartyEmail: normalizedEmail || undefined,
        initiatedBy: demoState.activeRole,
        awaitingResponseFrom: counterpartyRole,
        status: 'pending_review',
        currency: payload.currency ?? demoState.settings.defaultCurrency,
        totalBudget,
        targetEndDate: payload.targetEndDate,
        revisionPeriodDays: payload.revisionPeriodDays,
        disputeWindowDays: payload.disputeWindowDays,
        createdAt: now,
        updatedAt: now,
        milestones,
        revisions: [
          {
            version: 1,
            createdAt: now,
            proposedByRole: demoState.activeRole,
            proposedByName: demoState.profile.fullName,
            rationale: 'Initial structured proposal issued.',
            totalBudget,
            targetEndDate: payload.targetEndDate,
            milestones,
            diffs: [],
          },
        ],
        invitation: demoInvitation,
      };

      setDemoState((prev) => ({
        ...prev,
        proposals: [newProposal, ...prev.proposals],
        activities: [
          {
            id: `act-${Date.now()}`,
            actor: prev.profile.fullName,
            action: `created Proposal ${newProposal.referenceCode} for`,
            subject: newProposal.title,
            timestamp: new Date().toISOString(),
            targetPath: `/proposals/${newProposal.id}`,
          },
          ...prev.activities,
        ],
        notifications: [
          {
            id: `notif-${Date.now()}`,
            title: `Proposal ${newProposal.referenceCode} issued`,
            description: `${newProposal.title} sent to ${normalizedEmail || counterparty.organization} ($${totalBudget.toLocaleString('en-US')}).`,
            timestamp: new Date().toISOString(),
            read: false,
            category: 'proposal',
            targetPath: `/proposals/${newProposal.id}`,
          },
          ...prev.notifications,
        ],
      }));

      return {
        id,
        invitation: demoInvitation
          ? {
              invitationId: demoInvitation.id,
              inviteeEmail: demoInvitation.inviteeEmail,
              recipientExists: false,
              registrationLink,
              emailDispatched: false,
            }
          : undefined,
      };
    },
    [
      dataSource,
      authUser,
      liveState,
      bootstrappingLiveState,
      activeState.settings.defaultCurrency,
      loadSupabaseWorkspace,
      demoState.profile,
      demoState.activeRole,
      demoState.proposals,
      demoState.settings.defaultCurrency,
    ]
  );

  const sendProposalInvitation = useCallback(
    async (
      proposalId: string,
      inviteeEmail: string
    ): Promise<NonNullable<CreateProposalResult['invitation']>> => {
      const target = activeState.proposals.find((p) => p.id === proposalId);
      if (!target) {
        throw new Error('Proposal not found.');
      }
      const normalized = normalizeEmail(inviteeEmail);
      const dupCheck = checkDuplicateInvitation({
        proposals: activeState.proposals,
        proposalId,
        inviteeEmail: normalized,
      });
      if (dupCheck.duplicate) {
        throw new Error(dupCheck.reason ?? 'Duplicate invitation prevented.');
      }

      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const result = await kovaService.issueProposalInvitation({
          proposalId: target.id,
          proposalTitle: target.title,
          referenceCode: target.referenceCode,
          totalBudget: target.totalBudget,
          inviteeEmail: normalized,
          inviteeRole: target.initiatedBy === 'client' ? 'provider' : 'client',
          actorProfile: liveState.profile,
        });
        await loadSupabaseWorkspace(authUser);
        return result;
      }

      const inviteToken = generateSecureInviteToken();
      const registrationLink = `${window.location.origin}/register?invite=${inviteToken}`;
      const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
      const demoInvitation: ProposalInvitation = {
        id: `inv-${Date.now()}`,
        proposalId: target.id,
        inviterId: demoState.profile.id,
        inviteeEmail: normalized,
        inviteeRole: target.initiatedBy === 'client' ? 'provider' : 'client',
        status: 'pending',
        recipientExistsAtInvite: false,
        expiresAt,
        createdAt: new Date().toISOString(),
        registrationLink,
        emailDispatched: false,
      };

      setDemoState((prev) => ({
        ...prev,
        proposals: prev.proposals.map((p) =>
          p.id === proposalId
            ? { ...p, counterpartyEmail: normalized, invitation: demoInvitation }
            : p
        ),
      }));

      return {
        invitationId: demoInvitation.id,
        inviteeEmail: normalized,
        recipientExists: false,
        registrationLink,
        emailDispatched: false,
      };
    },
    [activeState.proposals, dataSource, authUser, liveState, loadSupabaseWorkspace, demoState.profile.id]
  );

  const submitCounteroffer = useCallback(
    async (
      proposalId: string,
      nextMilestones: MilestoneDraft[],
      nextTargetEndDate: string,
      rationale: string
    ) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const prop = liveState.proposals.find((p) => p.id === proposalId);
        if (!prop) throw new Error('Proposal not found.');
        const nextBudget = nextMilestones.reduce((sum, m) => sum + Number(m.amount), 0);
        const diffs = computeProposalDiff({
          prevMilestones: prop.milestones,
          nextMilestones,
          prevBudget: prop.totalBudget,
          nextBudget,
          prevEndDate: prop.targetEndDate,
          nextEndDate: nextTargetEndDate,
        });
        await kovaService.submitCounterofferRecord({
          proposal: prop,
          actorProfile: liveState.profile,
          actorRole: liveState.activeRole,
          nextMilestones,
          nextTargetEndDate,
          rationale,
          diffs,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      const targetDemo = demoState.proposals.find((p) => p.id === proposalId);
      if (!targetDemo) return;
      const preGuard = canActorRespondToProposal({
        proposal: targetDemo,
        actorId: demoState.profile.id,
        actorEmail: demoState.profile.email,
      });
      if (!preGuard.allowed) {
        throw new Error(preGuard.reason ?? 'Not authorized to submit a counteroffer.');
      }
      if (targetDemo.awaitingResponseFrom && targetDemo.awaitingResponseFrom !== demoState.activeRole) {
        throw new Error(`Awaiting ${targetDemo.awaitingResponseFrom} response before countering.`);
      }

      const now = new Date().toISOString().slice(0, 10);
      setDemoState((prev) => {
        const target = prev.proposals.find((p) => p.id === proposalId);
        if (!target) return prev;
        const guard = canActorRespondToProposal({
          proposal: target,
          actorId: prev.profile.id,
          actorEmail: prev.profile.email,
        });
        if (!guard.allowed) return prev;
        if (target.awaitingResponseFrom && target.awaitingResponseFrom !== prev.activeRole) {
          return prev;
        }

        const updatedProposals = prev.proposals.map((prop) => {
          if (prop.id !== proposalId) return prop;
          const nextBudget = nextMilestones.reduce((sum, m) => sum + Number(m.amount), 0);
          const diffs = computeProposalDiff({
            prevMilestones: prop.milestones,
            nextMilestones,
            prevBudget: prop.totalBudget,
            nextBudget,
            prevEndDate: prop.targetEndDate,
            nextEndDate: nextTargetEndDate,
          });
          const nextVersion = prop.revisions.length + 1;
          const nextResponder: UserRole = prev.activeRole === 'client' ? 'provider' : 'client';

          return {
            ...prop,
            status: 'counteroffered' as const,
            awaitingResponseFrom: nextResponder,
            totalBudget: nextBudget,
            targetEndDate: nextTargetEndDate,
            updatedAt: now,
            milestones: nextMilestones,
            revisions: [
              ...prop.revisions,
              {
                version: nextVersion,
                createdAt: now,
                proposedByRole: prev.activeRole,
                proposedByName: prev.profile.fullName,
                rationale: rationale.trim() || `Structured revision v${nextVersion} submitted.`,
                totalBudget: nextBudget,
                targetEndDate: nextTargetEndDate,
                milestones: nextMilestones,
                diffs,
              },
            ],
          };
        });

        const targetProp = updatedProposals.find((p) => p.id === proposalId);

        return {
          ...prev,
          proposals: updatedProposals,
          activities: targetProp
            ? [
                {
                  id: `act-${Date.now()}`,
                  actor: prev.profile.fullName,
                  action: `submitted Counteroffer v${targetProp.revisions.length} on`,
                  subject: targetProp.title,
                  timestamp: new Date().toISOString(),
                  targetPath: `/proposals/${targetProp.id}/history`,
                },
                ...prev.activities,
              ]
            : prev.activities,
          notifications: targetProp
            ? [
                {
                  id: `notif-${Date.now()}`,
                  title: `Counteroffer v${targetProp.revisions.length} recorded`,
                  description: `Updated structured terms saved for ${targetProp.referenceCode}.`,
                  timestamp: new Date().toISOString(),
                  read: false,
                  category: 'proposal',
                  targetPath: `/proposals/${targetProp.id}`,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        };
      });
    },
    [
      dataSource,
      authUser,
      liveState,
      loadSupabaseWorkspace,
      demoState.proposals,
      demoState.profile,
      demoState.activeRole,
    ]
  );

  const acceptProposal = useCallback(
    async (proposalId: string): Promise<string | null> => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const target = liveState.proposals.find((p) => p.id === proposalId);
        if (!target) throw new Error('Proposal not found.');
        if (target.status === 'accepted') return null;
        const agreementId = await kovaService.acceptProposalRecord({
          proposal: target,
          actorProfile: liveState.profile,
          actorRole: liveState.activeRole,
        });
        await loadSupabaseWorkspace(authUser);
        return agreementId;
      }

      const targetDemo = demoState.proposals.find((p) => p.id === proposalId);
      if (!targetDemo || targetDemo.status === 'accepted') return null;
      const demoGuard = canActorRespondToProposal({
        proposal: targetDemo,
        actorId: demoState.profile.id,
        actorEmail: demoState.profile.email,
      });
      if (!demoGuard.allowed) {
        throw new Error(demoGuard.reason ?? 'Not authorized to accept this proposal.');
      }
      if (targetDemo.awaitingResponseFrom && targetDemo.awaitingResponseFrom !== demoState.activeRole) {
        throw new Error(
          `Awaiting ${targetDemo.awaitingResponseFrom} response before accepting this proposal.`
        );
      }

      const projId = `proj-${Date.now()}`;
      const agrId = `agr-${Date.now()}`;
      const codeNum = Math.floor(110 + (Date.now() % 800));
      const now = new Date().toISOString().slice(0, 10);

      setDemoState((prev) => {
        const target = prev.proposals.find((p) => p.id === proposalId);
        if (!target || target.status === 'accepted') return prev;
        const guard = canActorRespondToProposal({
          proposal: target,
          actorId: prev.profile.id,
          actorEmail: prev.profile.email,
        });
        if (!guard.allowed) return prev;
        if (target.awaitingResponseFrom && target.awaitingResponseFrom !== prev.activeRole) {
          return prev;
        }

        const project: Project = {
          id: projId,
          referenceCode: `KOVA-PRJ-${codeNum}`,
          agreementId: agrId,
          proposalId: target.id,
          title: target.title,
          category: target.category,
          scopeSummary: target.scopeSummary,
          client: target.client,
          provider: target.provider,
          status: 'active',
          currency: target.currency,
          totalBudget: target.totalBudget,
          escrowFunded: target.totalBudget,
          escrowReleased: 0,
          startDate: now,
          targetEndDate: target.targetEndDate,
          milestones: target.milestones.map((m, idx) => ({
            ...m,
            id: `m-${projId}-${idx + 1}`,
            status: idx === 0 ? 'in_progress' : 'pending',
          })),
        };

        const agreement: Agreement = {
          id: agrId,
          agreementCode: `KOVA-AGR-${codeNum}`,
          projectId: projId,
          projectTitle: target.title,
          clientName: `${target.client.name} (${target.client.organization})`,
          providerName: `${target.provider.name} (${target.provider.organization})`,
          status: 'active',
          totalValue: target.totalBudget,
          currency: target.currency,
          effectiveDate: now,
          revisionWindowDays: target.revisionPeriodDays,
          disputeWindowDays: target.disputeWindowDays,
          milestoneCount: target.milestones.length,
          policyConditions: [
            'Deliverable proof reference required before client approval',
            `${target.revisionPeriodDays}-day revision window upon formal rejection`,
            `${target.disputeWindowDays}-day structured dispute window`,
          ],
          xlayerRegistryState: 'demo_placeholder',
          tapeoutPolicyState: 'demo_placeholder',
        };

        const depositTx: EscrowTransaction = {
          id: `tx-${Date.now()}`,
          referenceCode: `ESC-2026-${codeNum}0`,
          projectId: projId,
          projectTitle: target.title,
          type: 'escrow_deposit',
          status: 'settled',
          amount: target.totalBudget,
          currency: target.currency,
          fromParty: target.client.organization,
          toParty: `Escrow Vault (${agreement.agreementCode})`,
          timestamp: new Date().toISOString(),
          settlementRail: 'Demonstration Ledger',
        };

        return {
          ...prev,
          proposals: prev.proposals.map((p) =>
            p.id === proposalId
              ? {
                  ...p,
                  status: 'accepted',
                  awaitingResponseFrom: null,
                  updatedAt: now,
                  invitation: p.invitation
                    ? {
                        ...p.invitation,
                        status: 'accepted',
                        respondedAt: new Date().toISOString(),
                      }
                    : undefined,
                }
              : p
          ),
          projects: [project, ...prev.projects],
          agreements: [agreement, ...prev.agreements],
          transactions: [depositTx, ...prev.transactions],
          activities: [
            {
              id: `act-${Date.now()}`,
              actor: prev.profile.fullName,
              action: `accepted ${target.referenceCode} and activated escrow for`,
              subject: target.title,
              timestamp: new Date().toISOString(),
              targetPath: `/projects/${projId}`,
            },
            ...prev.activities,
          ],
          notifications: [
            {
              id: `notif-${Date.now()}`,
              title: `Agreement ${agreement.agreementCode} activated`,
              description: `Proposal accepted. $${target.totalBudget.toLocaleString('en-US')} allocated in demonstration escrow.`,
              timestamp: new Date().toISOString(),
              read: false,
              category: 'escrow',
              targetPath: `/projects/${projId}`,
            },
            ...prev.notifications,
          ],
        };
      });

      return projId;
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace, demoState.proposals, demoState.profile, demoState.activeRole]
  );

  const declineProposal = useCallback(
    async (proposalId: string, reason: string) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const target = liveState.proposals.find((p) => p.id === proposalId);
        if (!target) throw new Error('Proposal not found.');
        await kovaService.declineProposalRecord({
          proposal: target,
          actorProfile: liveState.profile,
          actorRole: liveState.activeRole,
          reason,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      const targetDemo = demoState.proposals.find((p) => p.id === proposalId);
      if (!targetDemo) return;
      const declineGuard = canActorRespondToProposal({
        proposal: targetDemo,
        actorId: demoState.profile.id,
        actorEmail: demoState.profile.email,
      });
      if (!declineGuard.allowed) {
        throw new Error(declineGuard.reason ?? 'Not authorized to decline this proposal.');
      }
      if (targetDemo.awaitingResponseFrom && targetDemo.awaitingResponseFrom !== demoState.activeRole) {
        throw new Error(
          `Awaiting ${targetDemo.awaitingResponseFrom} response before declining this proposal.`
        );
      }

      const now = new Date().toISOString().slice(0, 10);
      setDemoState((prev) => {
        const target = prev.proposals.find((p) => p.id === proposalId);
        if (!target) return prev;
        const guard = canActorRespondToProposal({
          proposal: target,
          actorId: prev.profile.id,
          actorEmail: prev.profile.email,
        });
        if (!guard.allowed) return prev;
        if (target.awaitingResponseFrom && target.awaitingResponseFrom !== prev.activeRole) {
          return prev;
        }

        return {
          ...prev,
          proposals: prev.proposals.map((p) =>
            p.id === proposalId
              ? {
                  ...p,
                  status: 'declined',
                  awaitingResponseFrom: null,
                  updatedAt: now,
                  invitation: p.invitation
                    ? {
                        ...p.invitation,
                        status: 'declined',
                        respondedAt: new Date().toISOString(),
                      }
                    : undefined,
                  revisions: [
                    ...p.revisions,
                    {
                      version: p.revisions.length + 1,
                      createdAt: now,
                      proposedByRole: prev.activeRole,
                      proposedByName: prev.profile.fullName,
                      rationale: `Proposal declined: ${reason.trim() || 'Terms not accepted.'}`,
                      totalBudget: p.totalBudget,
                      targetEndDate: p.targetEndDate,
                      milestones: p.milestones,
                      diffs: [],
                    },
                  ],
                }
              : p
          ),
        };
      });
    },
    [
      dataSource,
      authUser,
      liveState,
      loadSupabaseWorkspace,
      demoState.proposals,
      demoState.profile,
      demoState.activeRole,
    ]
  );

  const submitMilestoneDelivery = useCallback(
    async (
      projectId: string,
      milestoneId: string,
      artifactReference: string,
      summaryNotes: string,
      file?: File | null
    ) => {
      const verificationHash = await computeFileSha256Hex(file ?? artifactReference);

      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const proj = liveState.projects.find((p) => p.id === projectId);
        const ms = proj?.milestones.find((m) => m.id === milestoneId);
        if (!proj || !ms) throw new Error('Milestone not found.');

        let storageObjectPath: string | undefined;
        let finalReference = artifactReference.trim();
        if (file) {
          storageObjectPath = await kovaService.uploadDeliverableFile(proj.id, ms.id, file);
          if (!finalReference) {
            finalReference = `storage://${storageObjectPath}`;
          }
        }

        await kovaService.submitMilestoneDeliveryRecord({
          project: proj,
          milestone: ms,
          actorProfile: liveState.profile,
          artifactReference: finalReference,
          summaryNotes,
          storageObjectPath,
          verificationHash,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      if (demoState.activeRole !== 'provider') {
        throw new Error('Only the service provider role can submit milestone deliverables.');
      }
      const demoProj = demoState.projects.find((p) => p.id === projectId);
      const demoMs = demoProj?.milestones.find((m) => m.id === milestoneId);
      if (!demoProj || !demoMs) {
        throw new Error('Milestone not found.');
      }
      if (
        demoMs.status !== 'pending' &&
        demoMs.status !== 'in_progress' &&
        demoMs.status !== 'revision_requested'
      ) {
        throw new Error(`Deliverables cannot be submitted when milestone status is "${demoMs.status}".`);
      }

      const now = new Date().toISOString().slice(0, 10);
      setDemoState((prev) => {
        let projectTitle = '';
        let milestoneTitle = '';
        const projects = prev.projects.map((proj) => {
          if (proj.id !== projectId) return proj;
          projectTitle = proj.title;
          return {
            ...proj,
            milestones: proj.milestones.map((m) => {
              if (m.id !== milestoneId) return m;
              milestoneTitle = m.title;
              return {
                ...m,
                status: 'submitted' as const,
                revisionNote: undefined,
                submission: {
                  id: `sub-${Date.now()}`,
                  submittedAt: now,
                  submittedBy: prev.profile.fullName,
                  artifactReference: artifactReference.trim() || file?.name || 'Deliverable artifact',
                  summaryNotes: summaryNotes.trim(),
                  verificationHash,
                },
              };
            }),
          };
        });

        return {
          ...prev,
          projects,
          activities: [
            {
              id: `act-${Date.now()}`,
              actor: prev.profile.fullName,
              action: `submitted Proof of Delivery (${milestoneTitle}) for`,
              subject: projectTitle,
              timestamp: new Date().toISOString(),
              targetPath: `/projects/${projectId}`,
            },
            ...prev.activities,
          ],
          notifications: [
            {
              id: `notif-${Date.now()}`,
              title: `Deliverable proof submitted`,
              description: `${milestoneTitle} in ${projectTitle} is ready for client approval.`,
              timestamp: new Date().toISOString(),
              read: false,
              category: 'milestone',
              targetPath: `/projects/${projectId}`,
            },
            ...prev.notifications,
          ],
        };
      });
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace, demoState.activeRole, demoState.projects]
  );

  const approveMilestoneRelease = useCallback(
    async (projectId: string, milestoneId: string) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const proj = liveState.projects.find((p) => p.id === projectId);
        const ms = proj?.milestones.find((m) => m.id === milestoneId);
        if (!proj || !ms) throw new Error('Milestone not found.');
        await kovaService.approveMilestoneReleaseRecord({
          project: proj,
          milestone: ms,
          actorProfile: liveState.profile,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      if (demoState.activeRole !== 'client') {
        throw new Error('Only the client role can approve and release milestone payments.');
      }
      const demoProj = demoState.projects.find((p) => p.id === projectId);
      const demoMs = demoProj?.milestones.find((m) => m.id === milestoneId);
      if (!demoProj || !demoMs) {
        throw new Error('Milestone not found.');
      }
      if (demoProj.status === 'disputed') {
        throw new Error('Payment release is blocked while a dispute is active.');
      }
      if (demoMs.status !== 'submitted' && demoMs.status !== 'approved') {
        throw new Error('Deliverable proof must be submitted before payment release.');
      }
      if (!demoMs.submission) {
        throw new Error('Cannot release milestone payout without a recorded deliverable.');
      }
      const demoRemaining = Math.max(0, demoProj.escrowFunded - demoProj.escrowReleased);
      if (demoRemaining < demoMs.amount) {
        throw new Error(
          `Insufficient funded escrow ($${demoRemaining.toLocaleString('en-US')} available for $${demoMs.amount.toLocaleString('en-US')} milestone).`
        );
      }

      const now = new Date().toISOString().slice(0, 10);
      setDemoState((prev) => {
        let releasedMilestoneTitle = '';
        let releasedAmount = 0;
        let projectTitle = '';
        let providerOrg = '';
        let agreementId = '';
        let allDone = false;

        const projects = prev.projects.map((proj) => {
          if (proj.id !== projectId) return proj;
          projectTitle = proj.title;
          providerOrg = proj.provider.organization;
          agreementId = proj.agreementId;

          const targetIndex = proj.milestones.findIndex((m) => m.id === milestoneId);
          const updatedMilestones = proj.milestones.map((m, idx) => {
            if (m.id === milestoneId) {
              releasedMilestoneTitle = m.title;
              releasedAmount = m.amount;
              return { ...m, status: 'released' as const, releasedAt: now };
            }
            if (idx === targetIndex + 1 && m.status === 'pending') {
              return { ...m, status: 'in_progress' as const };
            }
            return m;
          });

          const newReleased = proj.escrowReleased + releasedAmount;
          allDone = updatedMilestones.every((m) => m.status === 'released');

          return {
            ...proj,
            escrowReleased: newReleased,
            status: allDone ? ('completed' as const) : proj.status,
            milestones: updatedMilestones,
          };
        });

        if (!releasedAmount) return prev;

        const tx: EscrowTransaction = {
          id: `tx-${Date.now()}`,
          referenceCode: `ESC-2026-${Math.floor(9100 + (Date.now() % 899))}`,
          projectId,
          projectTitle,
          milestoneTitle: releasedMilestoneTitle,
          type: 'milestone_release',
          status: 'settled',
          amount: releasedAmount,
          currency: 'USD',
          fromParty: `Escrow Vault (${projectId.toUpperCase()})`,
          toParty: providerOrg,
          timestamp: new Date().toISOString(),
          settlementRail: 'Demonstration Ledger',
        };

        return {
          ...prev,
          projects,
          agreements: prev.agreements.map((a) =>
            a.id === agreementId && allDone ? { ...a, status: 'fulfilled' as const } : a
          ),
          transactions: [tx, ...prev.transactions],
          activities: [
            {
              id: `act-${Date.now()}`,
              actor: prev.profile.fullName,
              action: `approved & released $${releasedAmount.toLocaleString('en-US')} (${releasedMilestoneTitle}) for`,
              subject: projectTitle,
              timestamp: new Date().toISOString(),
              targetPath: `/transactions`,
            },
            ...prev.activities,
          ],
          notifications: [
            {
              id: `notif-${Date.now()}`,
              title: `Milestone payment released ($${releasedAmount.toLocaleString('en-US')})`,
              description: `${releasedMilestoneTitle} settled to ${providerOrg} in demonstration ledger.`,
              timestamp: new Date().toISOString(),
              read: false,
              category: 'escrow',
              targetPath: `/transactions`,
            },
            ...prev.notifications,
          ],
        };
      });
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace, demoState.activeRole, demoState.projects]
  );

  const requestMilestoneRevision = useCallback(
    async (projectId: string, milestoneId: string, note: string) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const proj = liveState.projects.find((p) => p.id === projectId);
        const ms = proj?.milestones.find((m) => m.id === milestoneId);
        if (!proj || !ms) throw new Error('Milestone not found.');
        await kovaService.requestMilestoneRevisionRecord({
          project: proj,
          milestone: ms,
          note,
          actorProfile: liveState.profile,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      if (demoState.activeRole !== 'client') {
        throw new Error('Only the client role can request milestone revisions.');
      }

      setDemoState((prev) => ({
        ...prev,
        projects: prev.projects.map((proj) =>
          proj.id !== projectId
            ? proj
            : {
                ...proj,
                milestones: proj.milestones.map((m) =>
                  m.id === milestoneId
                    ? { ...m, status: 'revision_requested' as const, revisionNote: note.trim() }
                    : m
                ),
              }
        ),
      }));
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace, demoState.activeRole]
  );

  const openDispute = useCallback(
    async (params: {
      projectId: string;
      milestoneId: string;
      reasonCategory: Dispute['reasonCategory'];
      statement: string;
      evidenceReference: string;
    }) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const proj = liveState.projects.find((p) => p.id === params.projectId);
        const ms = proj?.milestones.find((m) => m.id === params.milestoneId);
        if (!proj || !ms) throw new Error('Milestone not found.');
        await kovaService.openDisputeRecord({
          project: proj,
          milestone: ms,
          actorProfile: liveState.profile,
          actorRole: liveState.activeRole,
          reasonCategory: params.reasonCategory,
          statement: params.statement,
          evidenceReference: params.evidenceReference,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      const now = new Date().toISOString().slice(0, 10);
      setDemoState((prev) => {
        const proj = prev.projects.find((p) => p.id === params.projectId);
        const ms = proj?.milestones.find((m) => m.id === params.milestoneId);
        if (!proj || !ms) return prev;

        const caseNum = `KOVA-DSP-${Math.floor(305 + (Date.now() % 600))}`;
        const counterparty =
          prev.activeRole === 'client'
            ? `${proj.provider.name} (${proj.provider.organization})`
            : `${proj.client.name} (${proj.client.organization})`;

        const newDispute: Dispute = {
          id: `dsp-${Date.now()}`,
          caseNumber: caseNum,
          projectId: proj.id,
          projectTitle: proj.title,
          milestoneId: ms.id,
          milestoneTitle: ms.title,
          openedByRole: prev.activeRole,
          openedByName: prev.profile.fullName,
          counterpartyName: counterparty,
          reasonCategory: params.reasonCategory,
          statement: params.statement.trim(),
          evidenceReferences: params.evidenceReference.trim()
            ? [params.evidenceReference.trim()]
            : [],
          contestedAmount: ms.amount,
          currency: proj.currency,
          status: 'open',
          openedAt: now,
        };

        return {
          ...prev,
          disputes: [newDispute, ...prev.disputes],
          projects: prev.projects.map((p) =>
            p.id !== proj.id
              ? p
              : {
                  ...p,
                  status: 'disputed' as const,
                  milestones: p.milestones.map((m) =>
                    m.id === ms.id ? { ...m, status: 'disputed' as const } : m
                  ),
                }
          ),
          agreements: prev.agreements.map((a) =>
            a.id === proj.agreementId ? { ...a, status: 'disputed' as const } : a
          ),
          activities: [
            {
              id: `act-${Date.now()}`,
              actor: prev.profile.fullName,
              action: `opened structured dispute ${caseNum} on`,
              subject: `${proj.title} (${ms.title})`,
              timestamp: new Date().toISOString(),
              targetPath: '/disputes',
            },
            ...prev.activities,
          ],
          notifications: [
            {
              id: `notif-${Date.now()}`,
              title: `Dispute ${caseNum} opened`,
              description: `$${ms.amount.toLocaleString('en-US')} for ${ms.title} is frozen pending structured review.`,
              timestamp: new Date().toISOString(),
              read: false,
              category: 'dispute',
              targetPath: '/disputes',
            },
            ...prev.notifications,
          ],
        };
      });
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace]
  );

  const resolveDisputeDemo = useCallback(
    async (
      disputeId: string,
      outcome: 'resolved_release' | 'resolved_refund' | 'resolved_split',
      resolutionSummary: string
    ) => {
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const target = liveState.disputes.find((d) => d.id === disputeId);
        if (!target) throw new Error('Dispute not found.');
        await kovaService.resolveDisputeRecord({
          dispute: target,
          outcome,
          resolutionSummary,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      setDemoState((prev) => {
        const target = prev.disputes.find((d) => d.id === disputeId);
        if (!target || (target.status !== 'open' && target.status !== 'evidence_review')) return prev;

        const now = new Date().toISOString().slice(0, 10);
        const payoutAmount =
          outcome === 'resolved_split'
            ? Math.round(target.contestedAmount / 2)
            : target.contestedAmount;

        const settlementTx: EscrowTransaction = {
          id: `tx-${Date.now()}`,
          referenceCode: `ESC-2026-${Math.floor(9500 + (Date.now() % 499))}`,
          projectId: target.projectId,
          projectTitle: target.projectTitle,
          milestoneTitle: target.milestoneTitle,
          type: outcome === 'resolved_refund' ? 'escrow_refund' : 'dispute_settlement',
          status: 'settled',
          amount: payoutAmount,
          currency: target.currency,
          fromParty: `Escrow Vault (${target.caseNumber})`,
          toParty: outcome === 'resolved_refund' ? 'Client Treasury' : target.counterpartyName,
          timestamp: new Date().toISOString(),
          settlementRail: 'Demonstration Ledger',
        };

        const otherOpenDisputes = prev.disputes.some(
          (d) =>
            d.projectId === target.projectId &&
            d.id !== disputeId &&
            (d.status === 'open' || d.status === 'evidence_review')
        );

        let allSettledAfter = false;
        let nextAgreementStatus: Agreement['status'] = 'active';

        const updatedProjects = prev.projects.map((p) => {
          if (p.id !== target.projectId) return p;
          const nextMilestones = p.milestones.map((m) =>
            m.id === target.milestoneId
              ? { ...m, status: 'released' as const, releasedAt: now }
              : m
          );
          const nextReleased =
            outcome === 'resolved_refund' ? p.escrowReleased : p.escrowReleased + payoutAmount;
          allSettledAfter = nextMilestones.every((m) => m.status === 'released');

          nextAgreementStatus = otherOpenDisputes
            ? 'disputed'
            : outcome === 'resolved_refund' && nextReleased === 0 && allSettledAfter
            ? 'terminated'
            : allSettledAfter
            ? 'fulfilled'
            : 'active';

          const nextProjectStatus: Project['status'] = otherOpenDisputes
            ? 'disputed'
            : allSettledAfter && nextAgreementStatus === 'fulfilled'
            ? 'completed'
            : 'active';

          return {
            ...p,
            status: nextProjectStatus,
            escrowReleased: nextReleased,
            milestones: nextMilestones,
          };
        });

        return {
          ...prev,
          disputes: prev.disputes.map((d) =>
            d.id === disputeId
              ? { ...d, status: outcome, resolutionSummary: resolutionSummary.trim() }
              : d
          ),
          projects: updatedProjects,
          agreements: prev.agreements.map((a) =>
            a.projectId === target.projectId ? { ...a, status: nextAgreementStatus } : a
          ),
          transactions: [settlementTx, ...prev.transactions],
        };
      });
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace]
  );

  const markNotificationRead = useCallback(
    async (id: string) => {
      if (dataSource === 'supabase' && authUser) {
        await kovaService.markNotificationReadRecord(id);
        setLiveState((prev) =>
          prev
            ? {
                ...prev,
                notifications: prev.notifications.map((n) =>
                  n.id === id ? { ...n, read: true } : n
                ),
              }
            : prev
        );
        return;
      }
      setDemoState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
      }));
    },
    [dataSource, authUser]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (dataSource === 'supabase' && authUser) {
      await kovaService.markAllNotificationsReadRecord(authUser.id);
      setLiveState((prev) =>
        prev
          ? {
              ...prev,
              notifications: prev.notifications.map((n) => ({ ...n, read: true })),
            }
          : prev
      );
      return;
    }
    setDemoState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }, [dataSource, authUser]);

  const updateProfile = useCallback(
    async (updates: Partial<UserProfile>) => {
      if (dataSource === 'supabase' && authUser) {
        const updated = await kovaService.updateProfileRecord(authUser.id, updates, {
          emailConfirmed: Boolean(authUser.email_confirmed_at),
          fallbackEmail: authUser.email ?? undefined,
          fallbackName:
            updates.fullName ??
            bootstrappingLiveState?.profile.fullName ??
            liveState?.profile.fullName,
        });
        setLiveState((prev) =>
          prev
            ? { ...prev, profile: updated }
            : getEmptyLiveState(updated, updates.defaultRole ?? updated.defaultRole)
        );
        // Refresh discovery list so visibility toggle or rate/skills updates appear immediately
        kovaService
          .fetchDiscoverableProviders()
          .then((list) => {
            setSupabaseProviders(list);
            setDiscoveryError(null);
          })
          .catch(() => {
            // Non-blocking refresh
          });
        return;
      }
      setDemoState((prev) => ({ ...prev, profile: { ...prev.profile, ...updates } }));
    },
    [dataSource, authUser, bootstrappingLiveState?.profile.fullName, liveState?.profile.fullName]
  );

  const uploadAvatar = useCallback(
    async (file: File) => {
      if (dataSource === 'supabase' && authUser) {
        const { avatarPath, avatarUrl } = await kovaService.uploadProfileAvatar(authUser.id, file);
        setLiveState((prev) => {
          if (prev) {
            return { ...prev, profile: { ...prev.profile, avatarPath, avatarUrl } };
          }
          const base = bootstrappingLiveState?.profile ?? getBootstrappingLiveState(authUser, null).profile;
          return getEmptyLiveState({ ...base, avatarPath, avatarUrl }, base.defaultRole);
        });
        kovaService
          .fetchDiscoverableProviders()
          .then((list) => {
            setSupabaseProviders(list);
            setDiscoveryError(null);
          })
          .catch(() => {
            // Non-blocking refresh
          });
        return;
      }
      throw new Error('Avatar uploads require an active Supabase session.');
    },
    [dataSource, authUser, bootstrappingLiveState]
  );

  const getDeliverableUrl = useCallback(
    async (storageObjectPath: string): Promise<string | null> => {
      if (dataSource !== 'supabase') return null;
      return kovaService.getDeliverableSignedUrl(storageObjectPath);
    },
    [dataSource]
  );

  const updateSettings = useCallback((updates: Partial<DemoUserSettings>) => {
    setDemoState((prev) => {
      const nextSettings = { ...prev.settings, ...updates };
      try {
        window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
      } catch {
        // Ignore storage errors
      }
      return { ...prev, settings: nextSettings };
    });
    setLiveState((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, ...updates } } : prev
    );
  }, []);

  const resetDemoWorkspace = useCallback(() => {
    setDemoState(getDefaultDemoState());
  }, []);

  const recordOnchainEvent = useCallback(
    async (params: {
      projectId: string;
      milestoneId?: string;
      actionType: OnchainRecordInput['actionType'];
      txHash: string;
      contractAddress: string;
      chainId: number;
      amountUsd?: number;
      amountOkb?: string;
      tapeoutProcessor?: string;
      tapeoutCircuitId?: number;
      tapeoutEvalOutput?: string;
      agreementIdHex?: string;
      agreementHashHex?: string;
    }) => {
      const explorerUrl = getXLayerExplorerTxUrl(params.txHash, params.chainId);
      if (dataSource === 'supabase' && authUser) {
        if (!liveState) {
          throw new Error('Workspace is still loading. Please retry in a moment.');
        }
        const proj = liveState.projects.find((p) => p.id === params.projectId);
        if (!proj) throw new Error('Project not found.');
        await kovaService.recordOnchainTransaction({
          agreementId: proj.agreementId,
          milestoneId: params.milestoneId,
          recordedBy: authUser.id,
          chainId: params.chainId,
          contractAddress: params.contractAddress,
          txHash: params.txHash,
          actionType: params.actionType,
          amountUsd: params.amountUsd ?? 0,
          amountOkb: params.amountOkb ?? '0',
          tapeoutProcessor: params.tapeoutProcessor,
          tapeoutCircuitId: params.tapeoutCircuitId,
          tapeoutEvalOutput: params.tapeoutEvalOutput,
          explorerUrl,
        });
        await loadSupabaseWorkspace(authUser);
        return;
      }

      const nowIso = new Date().toISOString();
      setDemoState((prev) => {
        const proj = prev.projects.find((p) => p.id === params.projectId);
        if (!proj) return prev;
        const ms = params.milestoneId
          ? proj.milestones.find((m) => m.id === params.milestoneId)
          : undefined;

        const nextAgreements = prev.agreements.map((a) => {
          if (a.projectId !== params.projectId) return a;
          return {
            ...a,
            xlayerRegistryState:
              params.actionType === 'agreement_registered' || a.xlayerRegistryState === 'anchored_testnet'
                ? ('anchored_testnet' as const)
                : a.xlayerRegistryState,
            tapeoutPolicyState:
              params.actionType === 'milestone_released' || a.tapeoutPolicyState === 'verified_tap02'
                ? ('verified_tap02' as const)
                : a.tapeoutPolicyState,
            xlayerAgreementId: params.agreementIdHex ?? a.xlayerAgreementId,
            xlayerAgreementHash: params.agreementHashHex ?? a.xlayerAgreementHash,
            xlayerRegistryTxHash:
              params.actionType === 'agreement_registered' ? params.txHash : a.xlayerRegistryTxHash,
            xlayerContractAddress: params.contractAddress,
            tapeoutCircuitRef: params.tapeoutProcessor
              ? `${params.tapeoutProcessor}#${params.tapeoutCircuitId ?? 1}`
              : a.tapeoutCircuitRef,
          };
        });

        const nextProjects = prev.projects.map((p) => {
          if (p.id !== params.projectId) return p;
          const targetIdx = params.milestoneId
            ? p.milestones.findIndex((m) => m.id === params.milestoneId)
            : -1;
          const updatedMilestones = p.milestones.map((m, idx) => {
            if (m.id === params.milestoneId) {
              let nextStatus = m.status;
              let releasedAt = m.releasedAt;
              if (
                params.actionType === 'deliverable_submitted' &&
                (m.status === 'pending' || m.status === 'in_progress' || m.status === 'revision_requested')
              ) {
                nextStatus = 'submitted';
              } else if (
                params.actionType === 'deliverable_approved' &&
                m.status !== 'released' &&
                m.status !== 'disputed'
              ) {
                nextStatus = 'approved';
              } else if (params.actionType === 'milestone_released') {
                nextStatus = 'released';
                releasedAt = nowIso.slice(0, 10);
              }
              return {
                ...m,
                status: nextStatus,
                releasedAt,
                onchainSubmittedTxHash:
                  params.actionType === 'deliverable_submitted'
                    ? params.txHash
                    : m.onchainSubmittedTxHash,
                onchainApprovedTxHash:
                  params.actionType === 'deliverable_approved'
                    ? params.txHash
                    : m.onchainApprovedTxHash,
                onchainReleasedTxHash:
                  params.actionType === 'milestone_released'
                    ? params.txHash
                    : m.onchainReleasedTxHash,
                tapeoutEvalOutput: params.tapeoutEvalOutput ?? m.tapeoutEvalOutput,
                tapeoutVerifiedAt:
                  params.actionType === 'milestone_released' ? nowIso : m.tapeoutVerifiedAt,
              };
            }
            if (
              params.actionType === 'milestone_released' &&
              targetIdx >= 0 &&
              idx === targetIdx + 1 &&
              m.status === 'pending'
            ) {
              return { ...m, status: 'in_progress' as const };
            }
            return m;
          });

          const totalReleased = updatedMilestones.reduce(
            (sum, m) => (m.status === 'released' ? sum + m.amount : sum),
            0
          );
          const allDone = updatedMilestones.every((m) => m.status === 'released');

          return {
            ...p,
            status: allDone ? ('completed' as const) : p.status,
            escrowFunded:
              params.actionType === 'escrow_funded' && params.amountUsd
                ? Math.max(p.escrowFunded, params.amountUsd)
                : p.escrowFunded,
            escrowReleased:
              params.actionType === 'milestone_released' ? totalReleased : p.escrowReleased,
            milestones: updatedMilestones,
          };
        });

        const updatedProj = nextProjects.find((p) => p.id === params.projectId);
        const syncedAgreements = nextAgreements.map((a) =>
          a.projectId === params.projectId && updatedProj?.status === 'completed'
            ? { ...a, status: 'fulfilled' as const }
            : a
        );

        const newTxs = [...prev.transactions];
        if (
          params.actionType === 'escrow_funded' ||
          params.actionType === 'milestone_released' ||
          params.actionType === 'dispute_resolved'
        ) {
          newTxs.unshift({
            id: `tx-xl-${Date.now()}`,
            referenceCode: `${proj.referenceCode}-${params.txHash.slice(2, 8).toUpperCase()}`,
            projectId: proj.id,
            projectTitle: proj.title,
            milestoneTitle: ms ? `Milestone ${ms.index}: ${ms.title}` : undefined,
            type:
              params.actionType === 'escrow_funded'
                ? 'escrow_deposit'
                : params.actionType === 'milestone_released'
                ? 'milestone_release'
                : 'dispute_settlement',
            status: 'settled',
            amount: params.amountUsd ?? ms?.amount ?? proj.totalBudget,
            currency: proj.currency,
            fromParty:
              params.actionType === 'escrow_funded'
                ? proj.client.organization
                : `X Layer Escrow (${proj.referenceCode})`,
            toParty:
              params.actionType === 'escrow_funded'
                ? `X Layer Escrow (${proj.referenceCode})`
                : proj.provider.organization,
            timestamp: nowIso,
            settlementRail: 'X Layer Testnet (Chain 1952)',
            txHash: params.txHash,
            chainId: params.chainId,
            contractAddress: params.contractAddress,
            explorerUrl,
            tapeoutCircuitRef: params.tapeoutProcessor
              ? `${params.tapeoutProcessor}#${params.tapeoutCircuitId ?? 1}`
              : undefined,
            tapeoutEvalOutput: params.tapeoutEvalOutput,
          });
        }

        return {
          ...prev,
          agreements: syncedAgreements,
          projects: nextProjects,
          transactions: newTxs,
          activities: [
            {
              id: `act-xl-${Date.now()}`,
              actor: prev.profile.fullName,
              action: `confirmed X Layer tx (${params.actionType.replace(/_/g, ' ')}) on`,
              subject: proj.title,
              timestamp: nowIso,
              targetPath: `/projects/${proj.id}`,
            },
            ...prev.activities,
          ],
        };
      });
    },
    [dataSource, authUser, liveState, loadSupabaseWorkspace]
  );

  const demoDiscoverableProviders = useMemo<DiscoverableProvider[]>(() => {
    const baseList: DiscoverableProvider[] = [...initialDiscoverableProviders];

    if (demoState.profile.isDiscoverable) {
      const selfLocation = demoState.profile.location.trim();
      const derivedCountry =
        demoState.profile.country?.trim() ||
        (selfLocation.includes(',') ? selfLocation.split(',').pop()?.trim() ?? '' : '');
      const selfProvider: DiscoverableProvider = {
        id: demoState.profile.id,
        fullName: demoState.profile.fullName,
        organization: demoState.profile.organization,
        title: demoState.profile.title || 'KOVA Service Provider',
        country: derivedCountry,
        location: selfLocation,
        timezone: demoState.profile.timezone,
        bio: demoState.profile.bio,
        specialties: demoState.profile.specialties ?? [],
        avatarPath: demoState.profile.avatarPath,
        avatarUrl: demoState.profile.avatarUrl,
        availabilityStatus: demoState.profile.availabilityStatus ?? 'available',
        hourlyRate: demoState.profile.hourlyRate ?? null,
        projectRateMin: demoState.profile.projectRateMin ?? null,
        rateCurrency: demoState.profile.rateCurrency ?? 'USD',
        portfolioItems: demoState.profile.portfolioItems ?? [],
        completedProjectsCount: 0,
        completedValueTotal: 0,
        verifiedWorkHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      baseList.unshift(selfProvider);
    }

    return baseList.map((provider) => {
      const completedProjects = demoState.projects.filter((proj) => {
        if (proj.provider.id !== provider.id) return false;
        const agr = demoState.agreements.find((a) => a.id === proj.agreementId);
        return proj.status === 'completed' || agr?.status === 'fulfilled';
      });
      const verifiedWorkHistory: VerifiedWorkHistoryItem[] = completedProjects.map((proj) => {
        const agr = demoState.agreements.find((a) => a.id === proj.agreementId);
        return {
          id: agr?.id ?? proj.agreementId,
          agreementCode: agr?.agreementCode ?? proj.referenceCode,
          title: proj.title,
          category: proj.category,
          effectiveDate: agr?.effectiveDate ?? proj.startDate,
          targetEndDate: proj.targetEndDate,
          milestoneCount: proj.milestones.length,
        };
      });
      const completedValueTotal = completedProjects.reduce(
        (sum, proj) => sum + proj.totalBudget,
        0
      );
      return {
        ...provider,
        completedProjectsCount: completedProjects.length,
        completedValueTotal,
        verifiedWorkHistory,
      };
    });
  }, [demoState.profile, demoState.projects, demoState.agreements]);

  const discoverableProviders =
    dataSource === 'supabase' ? supabaseProviders : demoDiscoverableProviders;

  const getDiscoverableProviderById = useCallback(
    (providerId: string): DiscoverableProvider | undefined => {
      return discoverableProviders.find((p) => p.id === providerId);
    },
    [discoverableProviders]
  );

  const fetchProviderProfileById = useCallback(
    async (providerId: string): Promise<DiscoverableProvider | null> => {
      const cached = discoverableProviders.find((p) => p.id === providerId);
      if (cached) return cached;
      if (dataSource === 'supabase') {
        return kovaService.fetchProviderDiscoveryProfile(providerId);
      }
      return null;
    },
    [discoverableProviders, dataSource]
  );

  const clearActionError = useCallback(() => setActionError(null), []);

  const pendingActions = useMemo(
    () => derivePendingActions(activeState.projects, activeState.proposals),
    [activeState.projects, activeState.proposals]
  );

  const unreadCount = useMemo(
    () => activeState.notifications.filter((n) => !n.read).length,
    [activeState.notifications]
  );

  const value: KovaContextValue = {
    currentPath,
    currentSearch,
    navigate,
    dataSource,
    supabaseConfigured,
    authUser,
    authLoading,
    dataLoading,
    actionError,
    clearActionError,
    refreshWorkspace,
    activeRole: activeState.activeRole,
    setActiveRole,
    isDemoAuthenticated: activeState.isDemoAuthenticated,
    signInDemo,
    signOutDemo,
    profile: activeState.profile,
    settings: activeState.settings,
    proposals: activeState.proposals,
    projects: activeState.projects,
    agreements: activeState.agreements,
    transactions: activeState.transactions,
    disputes: activeState.disputes,
    notifications: activeState.notifications,
    activities: activeState.activities,
    pendingActions,
    unreadCount,
    discoverableProviders,
    discoveryLoading,
    discoveryError,
    refreshDiscoverableProviders,
    getDiscoverableProviderById,
    fetchProviderProfileById,
    createProposal,
    sendProposalInvitation,
    submitCounteroffer,
    acceptProposal,
    declineProposal,
    submitMilestoneDelivery,
    approveMilestoneRelease,
    requestMilestoneRevision,
    openDispute,
    resolveDisputeDemo,
    markNotificationRead,
    markAllNotificationsRead,
    updateProfile,
    uploadAvatar,
    getDeliverableUrl,
    updateSettings,
    resetDemoWorkspace,
    recordOnchainEvent,
  };

  return <KovaContext.Provider value={value}>{children}</KovaContext.Provider>;
}

export function useKova() {
  const ctx = useContext(KovaContext);
  if (!ctx) throw new Error('useKova must be used within KovaProvider');
  return ctx;
}
