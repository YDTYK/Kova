import type { SupabaseClient, User } from '@supabase/supabase-js';
import type {
  ActivityEvent,
  Agreement,
  AgreementStatus,
  AvailabilityStatus,
  DeliverableSubmission,
  DiscoverableProvider,
  Dispute,
  EscrowTransaction,
  InvitationPreview,
  InvitationStatus,
  Milestone,
  MilestoneDraft,
  NotificationItem,
  PortfolioItem,
  Project,
  ProjectStatus,
  Proposal,
  ProposalDiffItem,
  ProposalInvitation,
  ProposalRevision,
  UserProfile,
  UserRole,
  VerifiedWorkHistoryItem,
} from '../types/kova';
import {
  canActorRespondToProposal,
  generateSecureInviteToken,
  isValidEmail,
  normalizeEmail,
  resolveEffectiveInvitationStatus,
  sanitizeSafeHttpUrl,
  sha256Hex,
  validateProposalInput,
} from '../lib/kova-rules';
import { getSupabaseClient, SUPABASE_BUCKETS } from './supabase';

export interface CreateProposalInput {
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

export interface WorkspaceSnapshot {
  proposals: Proposal[];
  projects: Project[];
  agreements: Agreement[];
  transactions: EscrowTransaction[];
  disputes: Dispute[];
  activities: ActivityEvent[];
  notifications: NotificationItem[];
}

export interface CreateProposalResult {
  id: string;
  invitation?: {
    invitationId: string;
    inviteeEmail: string;
    recipientExists: boolean;
    registrationLink?: string;
    emailDispatched: boolean;
  };
}

export interface ClaimInvitationsResult {
  claimedCount: number;
  proposalIds: string[];
  focusProposalId?: string | null;
  expired?: boolean;
  requiresVerification?: boolean;
}

export interface OnchainRecordInput {
  agreementId: string;
  milestoneId?: string;
  recordedBy: string;
  chainId: number;
  contractAddress: string;
  txHash: string;
  actionType:
    | 'agreement_registered'
    | 'escrow_funded'
    | 'deliverable_submitted'
    | 'deliverable_approved'
    | 'milestone_released'
    | 'dispute_opened'
    | 'dispute_resolved';
  amountUsd: number;
  amountOkb: string;
  tapeoutProcessor?: string;
  tapeoutCircuitId?: number;
  tapeoutEvalOutput?: string;
  explorerUrl: string;
}

export interface OnchainRecordRow extends OnchainRecordInput {
  id: string;
  createdAt: string;
}

export function sanitizeStorageFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'artifact';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.');
  return cleaned.slice(0, 120) || 'artifact';
}

export async function computeFileSha256Hex(fileOrText: File | string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buffer =
      typeof fileOrText === 'string'
        ? new TextEncoder().encode(fileOrText)
        : await fileOrText.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sha256:${hex.slice(0, 32)}`;
  }
  const text = typeof fileOrText === 'string' ? fileOrText : `${fileOrText.name}:${fileOrText.size}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sha256:${(hash >>> 0).toString(16).padStart(12, '0')}`;
}

function normalizeAvailabilityStatus(value: unknown): AvailabilityStatus {
  if (value === 'limited' || value === 'booked' || value === 'unavailable') {
    return value;
  }
  return 'available';
}

function normalizePortfolioItems(raw: unknown): PortfolioItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const safeUrl =
        typeof item.externalUrl === 'string' && item.externalUrl.trim()
          ? sanitizeSafeHttpUrl(item.externalUrl) ?? undefined
          : typeof item.external_url === 'string' && item.external_url.trim()
          ? sanitizeSafeHttpUrl(item.external_url) ?? undefined
          : undefined;
      return {
        id: String(item.id ?? `pf-${idx + 1}`),
        title: String(item.title ?? '').trim(),
        summary: String(item.summary ?? '').trim(),
        deliverableType: String(item.deliverableType ?? item.deliverable_type ?? 'Project Sample').trim(),
        year: String(item.year ?? '2026').trim(),
        externalUrl: safeUrl,
      };
    })
    .filter((item) => item.title.length > 0);
}

function normalizeWorkHistory(raw: unknown): VerifiedWorkHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: String(item.id ?? ''),
      agreementCode: String(item.agreement_code ?? item.agreementCode ?? ''),
      title: String(item.title ?? ''),
      category: String(item.category ?? ''),
      effectiveDate: String(item.effective_date ?? item.effectiveDate ?? ''),
      targetEndDate: String(item.target_end_date ?? item.targetEndDate ?? ''),
      milestoneCount: Number(item.milestone_count ?? item.milestoneCount ?? 0),
    }))
    .filter((item) => item.id.length > 0);
}

function mapProfileRow(row: Record<string, unknown>, emailConfirmed: boolean, avatarUrl?: string): UserProfile {
  return {
    id: String(row.id),
    fullName: String(row.full_name ?? 'KOVA User'),
    organization: String(row.organization ?? ''),
    title: String(row.title ?? ''),
    email: String(row.email ?? ''),
    location: String(row.location ?? ''),
    country: row.country !== undefined ? String(row.country ?? '') : '',
    timezone: String(row.timezone ?? 'UTC'),
    defaultRole: row.default_role === 'provider' ? 'provider' : 'client',
    bio: String(row.bio ?? ''),
    specialties: Array.isArray(row.specialties) ? row.specialties.map(String) : [],
    avatarPath: row.avatar_path ? String(row.avatar_path) : undefined,
    avatarUrl,
    isDiscoverable: Boolean(row.is_discoverable),
    availabilityStatus: normalizeAvailabilityStatus(row.availability_status),
    hourlyRate:
      row.hourly_rate !== null && row.hourly_rate !== undefined && Number(row.hourly_rate) > 0
        ? Number(row.hourly_rate)
        : null,
    projectRateMin:
      row.project_rate_min !== null &&
      row.project_rate_min !== undefined &&
      Number(row.project_rate_min) > 0
        ? Number(row.project_rate_min)
        : null,
    rateCurrency: row.rate_currency === 'USDC' ? 'USDC' : 'USD',
    portfolioItems: normalizePortfolioItems(row.portfolio_items),
    verificationStatus: emailConfirmed
      ? 'Verified Supabase Account'
      : 'Pending Email Verification',
  };
}

function mapDiscoverableProviderRow(
  row: Record<string, unknown>,
  avatarUrl?: string
): DiscoverableProvider {
  return {
    id: String(row.id),
    fullName: String(row.full_name ?? 'KOVA Provider'),
    organization: String(row.organization ?? ''),
    title: String(row.title ?? ''),
    country: String(row.country ?? ''),
    location: String(row.location ?? ''),
    timezone: String(row.timezone ?? 'UTC'),
    bio: String(row.bio ?? ''),
    specialties: Array.isArray(row.specialties) ? row.specialties.map(String) : [],
    avatarPath: row.avatar_path ? String(row.avatar_path) : undefined,
    avatarUrl,
    availabilityStatus: normalizeAvailabilityStatus(row.availability_status),
    hourlyRate:
      row.hourly_rate !== null && row.hourly_rate !== undefined && Number(row.hourly_rate) > 0
        ? Number(row.hourly_rate)
        : null,
    projectRateMin:
      row.project_rate_min !== null &&
      row.project_rate_min !== undefined &&
      Number(row.project_rate_min) > 0
        ? Number(row.project_rate_min)
        : null,
    rateCurrency: row.rate_currency === 'USDC' ? 'USDC' : 'USD',
    portfolioItems: normalizePortfolioItems(row.portfolio_items),
    completedProjectsCount: Number(row.completed_projects_count ?? 0),
    completedValueTotal: Number(row.completed_value_total ?? 0),
    verifiedWorkHistory: normalizeWorkHistory(row.verified_work_history),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function generateReferenceCode(prefix: string): string {
  const randomSuffix = Math.floor(1000 + Math.random() * 8999);
  return `${prefix}-${randomSuffix}`;
}

export function createKovaService(clientOverride?: SupabaseClient | null) {
  function requireClient(): SupabaseClient {
    const client = clientOverride ?? getSupabaseClient();
    if (!client) {
      throw new Error(
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment.'
      );
    }
    return client;
  }

  function toServiceError(error: unknown, fallback: string): Error {
    if (error instanceof Error) {
      return error;
    }
    const errObj =
      error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
    const code = typeof errObj.code === 'string' ? errObj.code : '';
    const message = typeof errObj.message === 'string' ? errObj.message.trim() : '';

    if (code === '42501' && /permission denied for table/i.test(message)) {
      return new Error(
        `Supabase database permissions error (${message}). Run supabase/migrations/202612070001_kova_profiles_grants_and_proposal_fix.sql (after 202612030001 through 202612060001) in your Supabase SQL Editor to restore authenticated table grants.`
      );
    }
    if (code === 'PGRST205' || /schema cache/i.test(message)) {
      return new Error(
        'KOVA database tables or columns are missing in Supabase. Run the SQL files in supabase/migrations/ inside your Supabase SQL Editor.'
      );
    }
    if (code === 'PGRST202' || /Could not find the function/i.test(message)) {
      return new Error(
        'Required KOVA database RPC functions are not installed yet. Run the SQL migrations in supabase/migrations/ (001 through 009) in your Supabase SQL Editor.'
      );
    }
    return new Error(message || fallback);
  }

  function throwHardeningRpcError(
    error: { code?: string; message?: string },
    fallback: string
  ): never {
    if (error.code === 'PGRST202' || error.message?.includes('Could not find the function')) {
      throw new Error(
        'Security hardening database migration is not installed yet. Run supabase/migrations/202612060001_kova_security_hardening.sql in your Supabase SQL Editor.'
      );
    }
    throw toServiceError(error, fallback);
  }

  return {
    // ------------------------------------------------------------------------
    // Authentication
    // ------------------------------------------------------------------------
    async signInWithEmail(email: string, password: string) {
      const supabase = requireClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      return data;
    },

    async signUpWithEmail(params: {
      email: string;
      password: string;
      fullName: string;
      defaultRole: UserRole;
      inviteToken?: string;
      originUrl?: string;
    }) {
      const supabase = requireClient();
      const inviteQuery = params.inviteToken
        ? `?invite=${encodeURIComponent(params.inviteToken.trim())}`
        : '';
      const baseOrigin =
        params.originUrl ??
        (typeof window !== 'undefined'
          ? window.location.origin
          : params.inviteToken
          ? 'http://localhost:3000'
          : undefined);
      const redirectTo = baseOrigin
        ? `${baseOrigin.replace(/\/+$/, '')}/auth/callback${inviteQuery}`
        : undefined;
      const { data, error } = await supabase.auth.signUp({
        email: params.email.trim(),
        password: params.password,
        options: {
          emailRedirectTo: redirectTo,
          data: {
            full_name: params.fullName.trim(),
            default_role: params.defaultRole,
          },
        },
      });
      if (error) throw error;
      return data;
    },

    async signInWithGoogle() {
      const supabase = requireClient();
      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : undefined;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
        },
      });
      if (error) throw error;
      return data;
    },

    async resendVerificationEmail(email: string) {
      const supabase = requireClient();
      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : undefined;
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: redirectTo },
      });
      if (error) throw error;
    },

    async requestPasswordReset(email: string) {
      const supabase = requireClient();
      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/auth/reset-password`
          : undefined;
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo,
      });
      if (error) throw error;
    },

    async updateUserPassword(newPassword: string) {
      const supabase = requireClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
    },

    async signOut() {
      const supabase = requireClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    },

    // ------------------------------------------------------------------------
    // Profiles & Avatar Storage
    // ------------------------------------------------------------------------
    async fetchOrCreateProfile(authUser: User): Promise<UserProfile> {
      const supabase = requireClient();
      const emailConfirmed = Boolean(authUser.email_confirmed_at);

      const { data: existing, error: fetchError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (fetchError) throw toServiceError(fetchError, 'Unable to load user profile.');

      let row = existing as Record<string, unknown> | null;
      if (!row) {
        const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
        const fallbackName =
          (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
          (typeof meta.name === 'string' && meta.name.trim()) ||
          authUser.email?.split('@')[0] ||
          'KOVA Member';
        const defaultRole: UserRole = meta.default_role === 'provider' ? 'provider' : 'client';

        const { data: inserted, error: insertError } = await supabase
          .from('profiles')
          .upsert(
            {
              id: authUser.id,
              full_name: fallbackName,
              email: authUser.email ?? `${authUser.id}@kova.local`,
              default_role: defaultRole,
            },
            { onConflict: 'id' }
          )
          .select('*')
          .single();
        if (insertError) throw toServiceError(insertError, 'Unable to initialize user profile.');
        row = inserted as Record<string, unknown>;
      }

      let avatarUrl: string | undefined;
      if (row.avatar_path && typeof row.avatar_path === 'string') {
        const { data: signed } = await supabase.storage
          .from(SUPABASE_BUCKETS.AVATARS)
          .createSignedUrl(row.avatar_path, 3600);
        avatarUrl = signed?.signedUrl;
      }

      return mapProfileRow(row, emailConfirmed, avatarUrl);
    },

    async updateProfileRecord(
      userId: string,
      updates: Partial<UserProfile>,
      options?: {
        emailConfirmed?: boolean;
        fallbackEmail?: string;
        fallbackName?: string;
      }
    ): Promise<UserProfile> {
      const supabase = requireClient();
      const payload: Record<string, unknown> = {};
      if (updates.fullName !== undefined) payload.full_name = updates.fullName;
      if (updates.organization !== undefined) payload.organization = updates.organization;
      if (updates.title !== undefined) payload.title = updates.title;
      if (updates.location !== undefined) payload.location = updates.location;
      if (updates.country !== undefined) payload.country = updates.country;
      if (updates.timezone !== undefined) payload.timezone = updates.timezone;
      if (updates.defaultRole !== undefined) payload.default_role = updates.defaultRole;
      if (updates.bio !== undefined) payload.bio = updates.bio;
      if (updates.specialties !== undefined) payload.specialties = updates.specialties;
      if (updates.avatarPath !== undefined) payload.avatar_path = updates.avatarPath;
      if (updates.isDiscoverable !== undefined) payload.is_discoverable = updates.isDiscoverable;
      if (updates.availabilityStatus !== undefined) {
        payload.availability_status = updates.availabilityStatus;
      }
      if (updates.hourlyRate !== undefined) {
        payload.hourly_rate =
          updates.hourlyRate !== null && Number(updates.hourlyRate) > 0
            ? Number(updates.hourlyRate)
            : null;
      }
      if (updates.projectRateMin !== undefined) {
        payload.project_rate_min =
          updates.projectRateMin !== null && Number(updates.projectRateMin) > 0
            ? Number(updates.projectRateMin)
            : null;
      }
      if (updates.rateCurrency !== undefined) {
        payload.rate_currency = updates.rateCurrency === 'USDC' ? 'USDC' : 'USD';
      }
      if (updates.portfolioItems !== undefined) {
        payload.portfolio_items = normalizePortfolioItems(updates.portfolioItems);
      }

      const { data, error } = await supabase
        .from('profiles')
        .update(payload)
        .eq('id', userId)
        .select('*')
        .maybeSingle();
      if (error) throw toServiceError(error, 'Unable to save profile changes.');

      let row = data as Record<string, unknown> | null;
      if (!row) {
        const seedFullName =
          updates.fullName?.trim() || options?.fallbackName?.trim() || 'KOVA Member';
        const seedEmail = options?.fallbackEmail?.trim() || `${userId}@kova.local`;
        const { data: upserted, error: upsertError } = await supabase
          .from('profiles')
          .upsert(
            {
              id: userId,
              full_name: seedFullName,
              email: seedEmail,
              default_role: updates.defaultRole === 'provider' ? 'provider' : 'client',
              ...payload,
            },
            { onConflict: 'id' }
          )
          .select('*')
          .single();
        if (upsertError) throw toServiceError(upsertError, 'Unable to create profile record.');
        row = upserted as Record<string, unknown>;
      }

      let avatarUrl = updates.avatarUrl;
      if (row.avatar_path && typeof row.avatar_path === 'string') {
        const { data: signed } = await supabase.storage
          .from(SUPABASE_BUCKETS.AVATARS)
          .createSignedUrl(row.avatar_path, 3600);
        avatarUrl = signed?.signedUrl;
      }
      return mapProfileRow(row, options?.emailConfirmed ?? true, avatarUrl);
    },

    // ------------------------------------------------------------------------
    // Service Provider Discovery (Privacy-Safe RPCs — zero PII/emails exposed)
    // ------------------------------------------------------------------------
    async fetchDiscoverableProviders(): Promise<DiscoverableProvider[]> {
      const supabase = requireClient();
      const { data, error } = await supabase.rpc('list_discoverable_providers');
      if (error) {
        if (error.code === 'PGRST202' || error.message?.includes('Could not find the function')) {
          throw new Error(
            'Provider discovery database migration is not installed yet. Run supabase/migrations/202612050002_kova_provider_discovery.sql in your Supabase SQL Editor.'
          );
        }
        throw error;
      }
      const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
      const providers = await Promise.all(
        rows.map(async (row) => {
          let avatarUrl: string | undefined;
          if (row.avatar_path && typeof row.avatar_path === 'string') {
            try {
              const { data: signed } = await supabase.storage
                .from(SUPABASE_BUCKETS.AVATARS)
                .createSignedUrl(row.avatar_path, 3600);
              avatarUrl = signed?.signedUrl;
            } catch {
              avatarUrl = undefined;
            }
          }
          return mapDiscoverableProviderRow(row, avatarUrl);
        })
      );
      return providers;
    },

    async fetchProviderDiscoveryProfile(providerId: string): Promise<DiscoverableProvider | null> {
      const supabase = requireClient();
      const { data, error } = await supabase.rpc('get_discoverable_provider_profile', {
        p_provider_id: providerId,
      });
      if (error) {
        if (error.code === 'PGRST202' || error.message?.includes('Could not find the function')) {
          throw new Error(
            'Provider discovery database migration is not installed yet. Run supabase/migrations/202612050002_kova_provider_discovery.sql in your Supabase SQL Editor.'
          );
        }
        throw error;
      }
      if (!data || typeof data !== 'object') return null;
      const res = data as Record<string, unknown>;
      if (!res.found || !res.provider || typeof res.provider !== 'object') return null;
      const row = res.provider as Record<string, unknown>;
      let avatarUrl: string | undefined;
      if (row.avatar_path && typeof row.avatar_path === 'string') {
        try {
          const { data: signed } = await supabase.storage
            .from(SUPABASE_BUCKETS.AVATARS)
            .createSignedUrl(row.avatar_path, 3600);
          avatarUrl = signed?.signedUrl;
        } catch {
          avatarUrl = undefined;
        }
      }
      return mapDiscoverableProviderRow(row, avatarUrl);
    },

    async uploadProfileAvatar(
      userId: string,
      file: File
    ): Promise<{ avatarPath: string; avatarUrl?: string }> {
      const supabase = requireClient();
      const lowerName = file.name.toLowerCase();
      let contentType = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
      if (!contentType) {
        if (lowerName.endsWith('.png')) contentType = 'image/png';
        else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) contentType = 'image/jpeg';
        else if (lowerName.endsWith('.webp')) contentType = 'image/webp';
      }
      const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
      if (!allowedTypes.includes(contentType)) {
        throw new Error('Avatar must be a PNG, JPEG, or WebP image.');
      }
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('Avatar file size must be 5 MB or smaller.');
      }

      const safeName = sanitizeStorageFileName(file.name);
      const avatarPath = `${userId}/${Date.now()}_${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from(SUPABASE_BUCKETS.AVATARS)
        .upload(avatarPath, file, { upsert: true, contentType });
      if (uploadError) throw toServiceError(uploadError, 'Unable to upload avatar.');

      const { data: updatedProfile, error: profileError } = await supabase
        .from('profiles')
        .update({ avatar_path: avatarPath })
        .eq('id', userId)
        .select('id')
        .maybeSingle();
      if (profileError) throw toServiceError(profileError, 'Unable to link uploaded avatar to profile.');
      if (!updatedProfile) {
        throw new Error('Profile record was not found. Save your profile details first and retry.');
      }

      const { data: signed } = await supabase.storage
        .from(SUPABASE_BUCKETS.AVATARS)
        .createSignedUrl(avatarPath, 3600);

      return { avatarPath, avatarUrl: signed?.signedUrl };
    },

    // ------------------------------------------------------------------------
    // Deliverable Storage
    // ------------------------------------------------------------------------
    async uploadDeliverableFile(
      agreementId: string,
      milestoneId: string,
      file: File
    ): Promise<string> {
      const supabase = requireClient();
      if (file.size > 50 * 1024 * 1024) {
        throw new Error('Deliverable file size must be 50 MB or smaller.');
      }
      const safeName = sanitizeStorageFileName(file.name);
      const objectPath = `${agreementId}/${milestoneId}/${Date.now()}_${safeName}`;

      const { error } = await supabase.storage
        .from(SUPABASE_BUCKETS.DELIVERABLES)
        .upload(objectPath, file, { upsert: false });
      if (error) throw toServiceError(error, 'Unable to upload deliverable file.');

      return objectPath;
    },

    async getDeliverableSignedUrl(objectPath: string): Promise<string> {
      const supabase = requireClient();
      const { data, error } = await supabase.storage
        .from(SUPABASE_BUCKETS.DELIVERABLES)
        .createSignedUrl(objectPath, 600);
      if (error) throw toServiceError(error, 'Unable to generate deliverable download link.');
      return data.signedUrl;
    },

    // ------------------------------------------------------------------------
    // Workspace Queries
    // ------------------------------------------------------------------------
    async fetchWorkspaceData(userId: string): Promise<WorkspaceSnapshot> {
      const supabase = requireClient();

      const [
        proposalsRes,
        versionsRes,
        agreementsRes,
        milestonesRes,
        submissionsRes,
        disputesRes,
        activitiesRes,
        notificationsRes,
        onchainRes,
        invitationsRes,
      ] = await Promise.all([
        supabase.from('proposals').select('*').order('updated_at', { ascending: false }),
        supabase
          .from('proposal_versions')
          .select('*')
          .order('version_number', { ascending: true }),
        supabase.from('agreements').select('*').order('created_at', { ascending: false }),
        supabase.from('milestones').select('*').order('milestone_index', { ascending: true }),
        supabase
          .from('deliverable_submissions')
          .select('*')
          .order('submitted_at', { ascending: false }),
        supabase.from('disputes').select('*').order('opened_at', { ascending: false }),
        supabase.from('activity_logs').select('*').order('created_at', { ascending: false }).limit(25),
        supabase
          .from('notifications')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('onchain_records')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('proposal_invitations')
          .select('*')
          .order('created_at', { ascending: false }),
      ]);

      if (proposalsRes.error) throw toServiceError(proposalsRes.error, 'Unable to load proposals.');
      if (versionsRes.error) throw toServiceError(versionsRes.error, 'Unable to load proposal versions.');
      if (agreementsRes.error) throw toServiceError(agreementsRes.error, 'Unable to load agreements.');
      if (milestonesRes.error) throw toServiceError(milestonesRes.error, 'Unable to load milestones.');
      if (submissionsRes.error) throw toServiceError(submissionsRes.error, 'Unable to load deliverable submissions.');
      if (disputesRes.error) throw toServiceError(disputesRes.error, 'Unable to load disputes.');
      if (activitiesRes.error) throw toServiceError(activitiesRes.error, 'Unable to load activity logs.');
      if (notificationsRes.error) throw toServiceError(notificationsRes.error, 'Unable to load notifications.');
      // onchain_records and proposal_invitations gracefully tolerate pre-migration workspaces
      const onchainRows = !onchainRes.error
        ? ((onchainRes.data ?? []) as Array<Record<string, unknown>>)
        : [];
      const invitationRows = !invitationsRes.error
        ? ((invitationsRes.data ?? []) as Array<Record<string, unknown>>)
        : [];

      const versionsByProposal = new Map<string, ProposalRevision[]>();
      for (const row of (versionsRes.data ?? []) as Array<Record<string, unknown>>) {
        const proposalId = String(row.proposal_id);
        const list = versionsByProposal.get(proposalId) ?? [];
        list.push({
          version: Number(row.version_number),
          createdAt: String(row.created_at).slice(0, 10),
          proposedByRole: row.proposed_by_role === 'provider' ? 'provider' : 'client',
          proposedByName: String(row.proposed_by_name),
          rationale: String(row.rationale),
          totalBudget: Number(row.total_budget),
          targetEndDate: String(row.target_end_date),
          milestones: Array.isArray(row.milestones_snapshot)
            ? (row.milestones_snapshot as MilestoneDraft[])
            : [],
          diffs: Array.isArray(row.diffs) ? (row.diffs as ProposalDiffItem[]) : [],
        });
        versionsByProposal.set(proposalId, list);
      }

      const invitationByProposal = new Map<string, ProposalInvitation>();
      for (const row of invitationRows) {
        const proposalId = String(row.proposal_id);
        if (invitationByProposal.has(proposalId)) continue;
        const rawStatus = String(row.status ?? 'pending') as InvitationStatus;
        const expiresAt = String(row.expires_at ?? new Date().toISOString());
        invitationByProposal.set(proposalId, {
          id: String(row.id),
          proposalId,
          inviterId: String(row.inviter_id),
          inviteeEmail: String(row.invitee_email),
          inviteeRole: row.invitee_role === 'client' ? 'client' : 'provider',
          status: resolveEffectiveInvitationStatus({ status: rawStatus, expiresAt }),
          recipientUserId: row.recipient_user_id ? String(row.recipient_user_id) : undefined,
          recipientExistsAtInvite: Boolean(row.recipient_exists_at_invite),
          emailSentAt: row.email_sent_at ? String(row.email_sent_at) : undefined,
          expiresAt,
          respondedAt: row.responded_at ? String(row.responded_at) : undefined,
          createdAt: String(row.created_at),
          emailDispatched: Boolean(row.email_sent_at),
        });
      }

      const proposals: Proposal[] = ((proposalsRes.data ?? []) as Array<Record<string, unknown>>).map(
        (row) => {
          const id = String(row.id);
          const revisions = versionsByProposal.get(id) ?? [];
          const latest = revisions[revisions.length - 1];
          return {
            id,
            referenceCode: String(row.reference_code),
            title: String(row.title),
            category: String(row.category),
            scopeSummary: String(row.scope_summary),
            client: {
              id: String(row.client_id ?? ''),
              name: String(row.client_name),
              organization: String(row.client_org ?? ''),
              handle: '',
              roleTitle: 'Client',
            },
            provider: {
              id: String(row.provider_id ?? ''),
              name: String(row.provider_name),
              organization: String(row.provider_org ?? ''),
              handle: '',
              roleTitle: 'Service Provider',
            },
            counterpartyEmail: row.counterparty_email ? String(row.counterparty_email) : undefined,
            initiatedBy: row.initiated_by === 'provider' ? 'provider' : 'client',
            awaitingResponseFrom:
              row.awaiting_response_from === 'client' || row.awaiting_response_from === 'provider'
                ? row.awaiting_response_from
                : null,
            status: row.status as Proposal['status'],
            currency: String(row.currency ?? 'USD'),
            totalBudget: Number(row.total_budget),
            targetEndDate: String(row.target_end_date),
            revisionPeriodDays: Number(row.revision_period_days ?? 5),
            disputeWindowDays: Number(row.dispute_window_days ?? 7),
            createdAt: String(row.created_at).slice(0, 10),
            updatedAt: String(row.updated_at).slice(0, 10),
            milestones: latest?.milestones ?? [],
            revisions,
            invitation: invitationByProposal.get(id),
          };
        }
      );

      const submissionByMilestone = new Map<string, DeliverableSubmission>();
      for (const row of (submissionsRes.data ?? []) as Array<Record<string, unknown>>) {
        const milestoneId = String(row.milestone_id);
        if (!submissionByMilestone.has(milestoneId)) {
          submissionByMilestone.set(milestoneId, {
            id: String(row.id),
            submittedAt: String(row.submitted_at).slice(0, 10),
            submittedBy: String(row.submitted_by_name),
            artifactReference: String(row.artifact_reference),
            storageObjectPath: row.storage_object_path
              ? String(row.storage_object_path)
              : undefined,
            summaryNotes: String(row.summary_notes),
            verificationHash: String(row.verification_hash),
          });
        }
      }

      const milestonesByAgreement = new Map<string, Milestone[]>();
      for (const row of (milestonesRes.data ?? []) as Array<Record<string, unknown>>) {
        const agrId = String(row.agreement_id);
        const list = milestonesByAgreement.get(agrId) ?? [];
        const mId = String(row.id);
        list.push({
          id: mId,
          index: Number(row.milestone_index),
          title: String(row.title),
          deliverableSummary: String(row.deliverable_summary),
          acceptanceCriteria: String(row.acceptance_criteria),
          amount: Number(row.amount),
          dueDate: String(row.due_date),
          status: row.status as Milestone['status'],
          revisionNote: row.revision_note ? String(row.revision_note) : undefined,
          releasedAt: row.released_at ? String(row.released_at).slice(0, 10) : undefined,
          submission: submissionByMilestone.get(mId),
        });
        milestonesByAgreement.set(agrId, list);
      }

      const onchainByAgreement = new Map<string, Array<Record<string, unknown>>>();
      for (const rec of onchainRows) {
        const aId = rec.agreement_id ? String(rec.agreement_id) : '';
        if (!aId) continue;
        const list = onchainByAgreement.get(aId) ?? [];
        list.push(rec);
        onchainByAgreement.set(aId, list);
      }

      const resolvedDisputeByMilestone = new Map<
        string,
        {
          caseNumber: string;
          status: Dispute['status'];
          contestedAmount: number;
          resolvedAt?: string;
        }
      >();
      for (const row of (disputesRes.data ?? []) as Array<Record<string, unknown>>) {
        const st = String(row.status) as Dispute['status'];
        if (st === 'resolved_release' || st === 'resolved_refund' || st === 'resolved_split') {
          resolvedDisputeByMilestone.set(String(row.milestone_id), {
            caseNumber: String(row.case_number),
            status: st,
            contestedAmount: Number(row.contested_amount),
            resolvedAt: row.resolved_at ? String(row.resolved_at) : undefined,
          });
        }
      }

      const projects: Project[] = [];
      const agreements: Agreement[] = [];
      const transactions: EscrowTransaction[] = [];

      for (const row of (agreementsRes.data ?? []) as Array<Record<string, unknown>>) {
        const agrId = String(row.id);
        const agrOnchain = onchainByAgreement.get(agrId) ?? [];
        const registeredRec = agrOnchain.find((r) => r.action_type === 'agreement_registered');
        const ms = (milestonesByAgreement.get(agrId) ?? []).map((m) => {
          const subRec = agrOnchain.find(
            (r) => String(r.milestone_id ?? '') === m.id && r.action_type === 'deliverable_submitted'
          );
          const appRec = agrOnchain.find(
            (r) => String(r.milestone_id ?? '') === m.id && r.action_type === 'deliverable_approved'
          );
          const relRec = agrOnchain.find(
            (r) => String(r.milestone_id ?? '') === m.id && r.action_type === 'milestone_released'
          );
          return {
            ...m,
            onchainSubmittedTxHash: subRec ? String(subRec.tx_hash) : m.onchainSubmittedTxHash,
            onchainApprovedTxHash: appRec ? String(appRec.tx_hash) : m.onchainApprovedTxHash,
            onchainReleasedTxHash: relRec ? String(relRec.tx_hash) : m.onchainReleasedTxHash,
            tapeoutEvalOutput: relRec?.tapeout_eval_output
              ? String(relRec.tapeout_eval_output)
              : m.tapeoutEvalOutput,
            tapeoutVerifiedAt: relRec?.created_at ? String(relRec.created_at) : m.tapeoutVerifiedAt,
          };
        });
        const totalValue = Number(row.total_value);
        const escrowFunded = Number(row.escrow_funded ?? 0);
        const escrowReleased = Number(row.escrow_released ?? 0);
        const title = String(row.title);
        const clientOrg = String(row.client_org || row.client_name);
        const providerOrg = String(row.provider_org || row.provider_name);

        projects.push({
          id: agrId,
          referenceCode: String(row.project_code),
          agreementId: agrId,
          proposalId: String(row.proposal_id ?? ''),
          title,
          category: String(row.category),
          scopeSummary: String(row.scope_summary),
          client: {
            id: String(row.client_id ?? ''),
            name: String(row.client_name),
            organization: clientOrg,
            handle: '',
            roleTitle: 'Client',
          },
          provider: {
            id: String(row.provider_id ?? ''),
            name: String(row.provider_name),
            organization: providerOrg,
            handle: '',
            roleTitle: 'Service Provider',
          },
          status: row.project_status as ProjectStatus,
          currency: String(row.currency ?? 'USD'),
          totalBudget: totalValue,
          escrowFunded,
          escrowReleased,
          startDate: String(row.effective_date),
          targetEndDate: String(row.target_end_date),
          milestones: ms,
        });

        const hasTapeoutVerified = agrOnchain.some(
          (r) => r.action_type === 'milestone_released' && Boolean(r.tapeout_eval_output)
        );
        agreements.push({
          id: agrId,
          agreementCode: String(row.agreement_code),
          projectId: agrId,
          projectTitle: title,
          clientName: `${String(row.client_name)}${row.client_org ? ` (${String(row.client_org)})` : ''}`,
          providerName: `${String(row.provider_name)}${row.provider_org ? ` (${String(row.provider_org)})` : ''}`,
          status: row.status as AgreementStatus,
          totalValue,
          currency: String(row.currency ?? 'USD'),
          effectiveDate: String(row.effective_date),
          revisionWindowDays: Number(row.revision_window_days ?? 5),
          disputeWindowDays: Number(row.dispute_window_days ?? 7),
          milestoneCount: ms.length,
          policyConditions: Array.isArray(row.policy_conditions)
            ? row.policy_conditions.map(String)
            : [],
          xlayerRegistryState: registeredRec ? 'anchored_testnet' : 'pending_deployment',
          tapeoutPolicyState: hasTapeoutVerified ? 'verified_tap02' : 'pending_circuit',
          xlayerRegistryTxHash: registeredRec ? String(registeredRec.tx_hash) : undefined,
          xlayerContractAddress: registeredRec ? String(registeredRec.contract_address) : undefined,
          tapeoutCircuitRef: registeredRec?.tapeout_processor
            ? `${String(registeredRec.tapeout_processor)}#${String(registeredRec.tapeout_circuit_id ?? 1)}`
            : undefined,
        });

        const fundedRec = agrOnchain.find((r) => r.action_type === 'escrow_funded');
        if (escrowFunded > 0 || fundedRec) {
          transactions.push({
            id: `tx-dep-${agrId}`,
            referenceCode: String(row.agreement_code),
            projectId: agrId,
            projectTitle: title,
            type: 'escrow_deposit',
            status: 'settled',
            amount: escrowFunded || Number(fundedRec?.amount_usd ?? totalValue),
            currency: String(row.currency ?? 'USD'),
            fromParty: clientOrg,
            toParty: `Agreement Escrow (${String(row.agreement_code)})`,
            timestamp: fundedRec ? String(fundedRec.created_at) : String(row.created_at),
            settlementRail: fundedRec
              ? 'X Layer Testnet (Chain 1952)'
              : 'PostgreSQL Record (X Layer Planned)',
            txHash: fundedRec ? String(fundedRec.tx_hash) : undefined,
            chainId: fundedRec ? Number(fundedRec.chain_id ?? 1952) : undefined,
            contractAddress: fundedRec ? String(fundedRec.contract_address) : undefined,
            explorerUrl: fundedRec ? String(fundedRec.explorer_url) : undefined,
          });
        }

        for (const m of ms) {
          if (m.status === 'released' || m.onchainReleasedTxHash) {
            const relRec = agrOnchain.find(
              (r) => String(r.milestone_id ?? '') === m.id && r.action_type === 'milestone_released'
            );
            const dsp = resolvedDisputeByMilestone.get(m.id);
            const isRefund = dsp?.status === 'resolved_refund';
            const isSplit = dsp?.status === 'resolved_split';
            const resolvedType: EscrowTransaction['type'] = isRefund
              ? 'escrow_refund'
              : dsp
              ? 'dispute_settlement'
              : 'milestone_release';
            const resolvedAmount = isRefund
              ? dsp.contestedAmount
              : isSplit
              ? Math.round(dsp.contestedAmount / 2)
              : m.amount;

            transactions.push({
              id: `tx-rel-${m.id}`,
              referenceCode: dsp
                ? dsp.caseNumber
                : `${String(row.agreement_code)}-M${m.index}`,
              projectId: agrId,
              projectTitle: title,
              milestoneTitle: `Milestone ${m.index}: ${m.title}`,
              type: resolvedType,
              status: 'settled',
              amount: resolvedAmount,
              currency: String(row.currency ?? 'USD'),
              fromParty: `Agreement Escrow (${String(row.agreement_code)})`,
              toParty: isRefund ? clientOrg : providerOrg,
              timestamp: relRec
                ? String(relRec.created_at)
                : (dsp?.resolvedAt ?? m.releasedAt ?? String(row.updated_at)),
              settlementRail: relRec
                ? 'X Layer Testnet (Chain 1952)'
                : 'PostgreSQL Record (X Layer Planned)',
              txHash: relRec ? String(relRec.tx_hash) : undefined,
              chainId: relRec ? Number(relRec.chain_id ?? 1952) : undefined,
              contractAddress: relRec ? String(relRec.contract_address) : undefined,
              explorerUrl: relRec ? String(relRec.explorer_url) : undefined,
              tapeoutCircuitRef: relRec?.tapeout_processor
                ? `${String(relRec.tapeout_processor)}#${String(relRec.tapeout_circuit_id ?? 1)}`
                : undefined,
              tapeoutEvalOutput: relRec?.tapeout_eval_output
                ? String(relRec.tapeout_eval_output)
                : undefined,
            });
          }
        }
      }

      const projectTitleMap = new Map(projects.map((p) => [p.id, p.title]));
      const milestoneTitleMap = new Map(
        projects.flatMap((p) => p.milestones.map((m) => [m.id, m.title] as const))
      );

      const disputes: Dispute[] = ((disputesRes.data ?? []) as Array<Record<string, unknown>>).map(
        (row) => {
          const agrId = String(row.agreement_id);
          const msId = String(row.milestone_id);
          return {
            id: String(row.id),
            caseNumber: String(row.case_number),
            projectId: agrId,
            projectTitle: projectTitleMap.get(agrId) ?? 'Agreement',
            milestoneId: msId,
            milestoneTitle: milestoneTitleMap.get(msId) ?? 'Milestone',
            openedByRole: row.opened_by_role === 'provider' ? 'provider' : 'client',
            openedByName: String(row.opened_by_name),
            counterpartyName: String(row.counterparty_name),
            reasonCategory: row.reason_category as Dispute['reasonCategory'],
            statement: String(row.statement),
            evidenceReferences: Array.isArray(row.evidence_references)
              ? row.evidence_references.map(String)
              : [],
            contestedAmount: Number(row.contested_amount),
            currency: String(row.currency ?? 'USD'),
            status: row.status as Dispute['status'],
            openedAt: String(row.opened_at).slice(0, 10),
            resolutionSummary: row.resolution_summary
              ? String(row.resolution_summary)
              : undefined,
          };
        }
      );

      const activities: ActivityEvent[] = (
        (activitiesRes.data ?? []) as Array<Record<string, unknown>>
      ).map((row) => ({
        id: String(row.id),
        actor: String(row.actor_name),
        action: String(row.action),
        subject: String(row.subject),
        timestamp: String(row.created_at),
        targetPath: String(row.target_path),
      }));

      const notifications: NotificationItem[] = (
        (notificationsRes.data ?? []) as Array<Record<string, unknown>>
      ).map((row) => ({
        id: String(row.id),
        title: String(row.title),
        description: String(row.description),
        timestamp: String(row.created_at),
        read: Boolean(row.is_read),
        category: row.category as NotificationItem['category'],
        targetPath: String(row.target_path),
      }));

      return {
        proposals,
        projects,
        agreements,
        transactions,
        disputes,
        activities,
        notifications,
      };
    },

    // ------------------------------------------------------------------------
    // Invitations & Onboarding
    // ------------------------------------------------------------------------
    async lookupInvitationPreview(rawToken: string): Promise<InvitationPreview> {
      const supabase = requireClient();
      const trimmed = rawToken.trim();
      if (!trimmed) return { found: false };
      const tokenHash = await sha256Hex(trimmed);
      const { data, error } = await supabase.rpc('lookup_invitation_preview', {
        p_token_hash: tokenHash,
      });
      if (error || !data || typeof data !== 'object') {
        return { found: false };
      }
      const row = data as Record<string, unknown>;
      if (!row.found) return { found: false };
      return {
        found: true,
        status: String(row.status ?? 'pending') as InvitationStatus,
        inviteeRole: row.invitee_role === 'client' ? 'client' : 'provider',
        maskedEmail: row.masked_email ? String(row.masked_email) : undefined,
        proposalTitle: row.proposal_title ? String(row.proposal_title) : undefined,
        referenceCode: row.reference_code ? String(row.reference_code) : undefined,
        inviterName: row.inviter_name ? String(row.inviter_name) : undefined,
        inviterOrg: row.inviter_org ? String(row.inviter_org) : undefined,
        expiresAt: row.expires_at ? String(row.expires_at) : undefined,
      };
    },

    async claimPendingInvitations(
      authUser: User,
      rawInviteToken?: string
    ): Promise<ClaimInvitationsResult> {
      const supabase = requireClient();
      if (!authUser.email_confirmed_at) {
        return { claimedCount: 0, proposalIds: [], requiresVerification: true };
      }
      const tokenHash = rawInviteToken?.trim()
        ? await sha256Hex(rawInviteToken.trim())
        : null;
      const { data, error } = await supabase.rpc('claim_pending_proposal_invitations', {
        p_token_hash: tokenHash,
      });
      if (error) {
        const msg = error.message ?? '';
        if (msg.includes('Could not find the function') || error.code === 'PGRST202') {
          return { claimedCount: 0, proposalIds: [] };
        }
        throw new Error(msg || 'Failed to claim pending invitations.');
      }
      const res = (data ?? {}) as Record<string, unknown>;
      return {
        claimedCount: Number(res.claimed_count ?? 0),
        proposalIds: Array.isArray(res.proposal_ids) ? res.proposal_ids.map(String) : [],
        focusProposalId: res.focus_proposal_id ? String(res.focus_proposal_id) : null,
        expired: Boolean(res.expired),
        requiresVerification: Boolean(res.requires_verification),
      };
    },

    async issueProposalInvitation(params: {
      proposalId: string;
      proposalTitle: string;
      referenceCode: string;
      totalBudget: number;
      inviteeEmail: string;
      inviteeRole: UserRole;
      actorProfile: UserProfile;
      originUrl?: string;
    }): Promise<NonNullable<CreateProposalResult['invitation']>> {
      const supabase = requireClient();
      const email = normalizeEmail(params.inviteeEmail);
      if (!isValidEmail(email)) {
        throw new Error('Provide a valid recipient email address.');
      }
      if (normalizeEmail(params.actorProfile.email) === email) {
        throw new Error('You cannot invite your own email address.');
      }

      const rawToken = generateSecureInviteToken();
      const tokenHash = await sha256Hex(rawToken);
      const { data, error } = await supabase.rpc('create_proposal_invitation', {
        p_proposal_id: params.proposalId,
        p_invitee_email: email,
        p_invitee_role: params.inviteeRole,
        p_token_hash: tokenHash,
        p_expires_in_days: 14,
      });
      if (error) {
        if (error.code === 'PGRST202' || error.message?.includes('Could not find the function')) {
          throw new Error(
            'Database invitation functions are not installed yet. Run supabase/migrations/202612050001_kova_invitations.sql in your Supabase SQL Editor.'
          );
        }
        throw new Error(error.message || 'Failed to issue proposal invitation.');
      }

      const rpcRes = (data ?? {}) as Record<string, unknown>;
      const invitationId = String(rpcRes.invitation_id ?? '');
      const recipientExists = Boolean(rpcRes.recipient_exists);
      const expiresAt = rpcRes.expires_at ? String(rpcRes.expires_at) : undefined;

      const baseOrigin =
        params.originUrl ??
        (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
      const registrationLink = recipientExists
        ? undefined
        : `${baseOrigin.replace(/\/+$/, '')}/register?invite=${rawToken}`;

      let emailDispatched = false;
      if (!recipientExists && registrationLink && typeof fetch === 'function') {
        try {
          const sessionRes = await supabase.auth.getSession();
          const accessToken = sessionRes.data.session?.access_token;
          if (accessToken) {
            const resp = await fetch('/api/invitations/send', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                proposalId: params.proposalId,
                inviteeEmail: email,
                inviteeRole: params.inviteeRole,
                proposalTitle: params.proposalTitle,
                referenceCode: params.referenceCode,
                totalBudget: params.totalBudget,
                inviteUrl: registrationLink,
                inviterName: params.actorProfile.fullName,
                inviterOrg: params.actorProfile.organization,
                expiresAt,
              }),
            });
            if (resp.ok) {
              const payload = (await resp.json()) as { dispatched?: boolean };
              emailDispatched = Boolean(payload.dispatched);
              if (emailDispatched && invitationId) {
                await supabase.rpc('mark_invitation_email_sent', {
                  p_invitation_id: invitationId,
                });
              }
            }
          }
        } catch {
          // Leave emailDispatched false so UI displays the secure registration link truthfully
        }
      }

      return {
        invitationId,
        inviteeEmail: email,
        recipientExists,
        registrationLink,
        emailDispatched,
      };
    },

    // ------------------------------------------------------------------------
    // Mutations
    // ------------------------------------------------------------------------
    async createProposalRecord(params: {
      actorProfile: UserProfile;
      actorRole: UserRole;
      input: CreateProposalInput;
      originUrl?: string;
    }): Promise<CreateProposalResult> {
      const supabase = requireClient();
      const { actorProfile, actorRole, input } = params;
      const targetProviderId = input.targetProviderId?.trim() || undefined;
      const normalizedEmail = input.counterpartyEmail?.trim()
        ? normalizeEmail(input.counterpartyEmail)
        : '';

      if (targetProviderId && targetProviderId === actorProfile.id) {
        throw new Error('You cannot send a proposal to your own account.');
      }

      const preValidation = validateProposalInput({
        title: input.title,
        counterpartyName: input.counterpartyName,
        counterpartyEmail: normalizedEmail || undefined,
        requireCounterpartyEmail: !targetProviderId,
        hasTargetProvider: Boolean(targetProviderId),
        actorEmail: actorProfile.email,
        category: input.category,
        scopeSummary: input.scopeSummary,
        targetEndDate: input.targetEndDate,
        revisionPeriodDays: input.revisionPeriodDays,
        disputeWindowDays: input.disputeWindowDays,
        milestones: input.milestones.map((m) => ({
          title: m.title,
          deliverableSummary: m.deliverableSummary,
          amount: Number(m.amount),
          dueDate: m.dueDate,
        })),
      });
      if (!preValidation.valid) {
        const firstErr = Object.values(preValidation.errors)[0];
        throw new Error(firstErr || 'Proposal terms contain validation errors.');
      }

      if (normalizedEmail) {
        // Prevent duplicate open proposal with the exact same title & recipient email
        const { data: existingProposals, error: dupQueryErr } = await supabase
          .from('proposals')
          .select('id, reference_code, title, status, counterparty_email')
          .eq('created_by', actorProfile.id);
        if (dupQueryErr) throw toServiceError(dupQueryErr, 'Unable to verify existing proposals.');

        const duplicateProposal = ((existingProposals ?? []) as Array<Record<string, unknown>>).find(
          (row) =>
            String(row.status) !== 'accepted' &&
            String(row.status) !== 'declined' &&
            normalizeEmail(String(row.counterparty_email ?? '')) === normalizedEmail &&
            String(row.title ?? '').trim().toLowerCase() === input.title.trim().toLowerCase()
        );
        if (duplicateProposal) {
          throw new Error(
            `Duplicate invitation prevented: proposal ${String(duplicateProposal.reference_code)} ("${String(duplicateProposal.title)}") is already pending for ${normalizedEmail}.`
          );
        }
      } else if (targetProviderId) {
        const { data: existingProposals, error: dupQueryErr } = await supabase
          .from('proposals')
          .select('id, reference_code, title, status, provider_id')
          .eq('created_by', actorProfile.id);
        if (dupQueryErr) throw toServiceError(dupQueryErr, 'Unable to verify existing proposals.');

        const duplicateDirect = ((existingProposals ?? []) as Array<Record<string, unknown>>).find(
          (row) =>
            String(row.status) !== 'accepted' &&
            String(row.status) !== 'declined' &&
            String(row.provider_id ?? '') === targetProviderId &&
            String(row.title ?? '').trim().toLowerCase() === input.title.trim().toLowerCase()
        );
        if (duplicateDirect) {
          throw new Error(
            `Duplicate proposal prevented: proposal ${String(duplicateDirect.reference_code)} ("${String(duplicateDirect.title)}") is already pending for this provider.`
          );
        }
      }

      const milestones: MilestoneDraft[] = input.milestones.map((m, idx) => ({
        id: `ms-${idx + 1}`,
        index: idx + 1,
        title: m.title.trim(),
        deliverableSummary: m.deliverableSummary.trim(),
        acceptanceCriteria: m.acceptanceCriteria.trim() || 'Written acceptance sign-off',
        amount: Number(m.amount),
        dueDate: m.dueDate,
      }));
      const totalBudget = milestones.reduce((sum, m) => sum + m.amount, 0);
      const refCode = generateReferenceCode('KOVA-PRP');
      const counterpartyRole: UserRole = actorRole === 'client' ? 'provider' : 'client';
      const currency = input.currency === 'USDC' ? 'USDC' : 'USD';

      const { data: insertedProposal, error: propError } = await supabase
        .from('proposals')
        .insert({
          reference_code: refCode,
          title: input.title.trim(),
          category: input.category,
          scope_summary: input.scopeSummary.trim(),
          client_id: actorRole === 'client' ? actorProfile.id : null,
          provider_id:
            actorRole === 'provider' ? actorProfile.id : targetProviderId ?? null,
          counterparty_email: normalizedEmail || null,
          client_name:
            actorRole === 'client' ? actorProfile.fullName : input.counterpartyName.trim(),
          client_org:
            actorRole === 'client' ? actorProfile.organization : input.counterpartyOrg.trim(),
          provider_name:
            actorRole === 'provider' ? actorProfile.fullName : input.counterpartyName.trim(),
          provider_org:
            actorRole === 'provider' ? actorProfile.organization : input.counterpartyOrg.trim(),
          initiated_by: actorRole,
          awaiting_response_from: counterpartyRole,
          status: 'pending_review',
          currency,
          total_budget: totalBudget,
          target_end_date: input.targetEndDate,
          revision_period_days: input.revisionPeriodDays,
          dispute_window_days: input.disputeWindowDays,
          created_by: actorProfile.id,
        })
        .select('id')
        .single();

      if (propError) {
        if (
          propError.code === '42501' &&
          targetProviderId &&
          !/permission denied for table/i.test(propError.message ?? '')
        ) {
          throw new Error(
            'Unable to send a direct proposal to this provider (run the updated supabase/migrations/202612070001_kova_profiles_grants_and_proposal_fix.sql in your Supabase SQL Editor, or check that the provider has public discovery enabled).'
          );
        }
        throw toServiceError(propError, 'Unable to create proposal record.');
      }
      const proposalId = String((insertedProposal as { id: string }).id);

      const { error: versionError } = await supabase.from('proposal_versions').insert({
        proposal_id: proposalId,
        version_number: 1,
        proposed_by_id: actorProfile.id,
        proposed_by_role: actorRole,
        proposed_by_name: actorProfile.fullName,
        rationale: 'Initial structured proposal issued.',
        total_budget: totalBudget,
        target_end_date: input.targetEndDate,
        milestones_snapshot: milestones,
        diffs: [],
      });
      if (versionError) throw toServiceError(versionError, 'Unable to save initial proposal version.');

      let invitationResult: CreateProposalResult['invitation'] | undefined;
      if (normalizedEmail) {
        invitationResult = await this.issueProposalInvitation({
          proposalId,
          proposalTitle: input.title.trim(),
          referenceCode: refCode,
          totalBudget,
          inviteeEmail: normalizedEmail,
          inviteeRole: counterpartyRole,
          actorProfile,
          originUrl: params.originUrl,
        });
      }

      try {
        await supabase.from('activity_logs').insert({
          proposal_id: proposalId,
          actor_id: actorProfile.id,
          recipient_id: targetProviderId ?? null,
          actor_name: actorProfile.fullName,
          action: `created Proposal ${refCode} for`,
          subject: input.title.trim(),
          target_path: `/proposals/${proposalId}`,
        });

        if (targetProviderId && !normalizedEmail) {
          await supabase.from('notifications').insert({
            user_id: targetProviderId,
            title: `New proposal received: ${refCode}`,
            description: `${actorProfile.fullName}${actorProfile.organization ? ` (${actorProfile.organization})` : ''} sent "${input.title.trim()}" ($${totalBudget.toLocaleString('en-US')}) for your review.`,
            category: 'proposal',
            target_path: `/proposals/${proposalId}`,
          });
        } else if (!normalizedEmail) {
          await supabase.from('notifications').insert({
            user_id: actorProfile.id,
            title: `Proposal ${refCode} created`,
            description: `${input.title.trim()} ($${totalBudget.toLocaleString('en-US')}) saved as pending review.`,
            category: 'proposal',
            target_path: `/proposals/${proposalId}`,
          });
        }
      } catch {
        // Non-blocking audit/notification write failure should not discard a created proposal
      }

      return { id: proposalId, invitation: invitationResult };
    },

    async submitCounterofferRecord(params: {
      proposal: Proposal;
      actorProfile: UserProfile;
      actorRole: UserRole;
      nextMilestones: MilestoneDraft[];
      nextTargetEndDate: string;
      rationale: string;
      diffs: ProposalDiffItem[];
    }) {
      const supabase = requireClient();
      const { proposal, actorProfile, actorRole, nextMilestones, nextTargetEndDate, rationale, diffs } =
        params;

      const accessCheck = canActorRespondToProposal({
        proposal,
        actorId: actorProfile.id,
        actorEmail: actorProfile.email,
      });
      if (!accessCheck.allowed) {
        throw new Error(accessCheck.reason ?? 'Not authorized to counteroffer on this proposal.');
      }
      if (proposal.awaitingResponseFrom && proposal.awaitingResponseFrom !== actorRole) {
        throw new Error(
          `Awaiting ${proposal.awaitingResponseFrom} response before submitting another counteroffer.`
        );
      }
      if (
        (proposal.awaitingResponseFrom === 'provider' && proposal.client.id === actorProfile.id) ||
        (proposal.awaitingResponseFrom === 'client' && proposal.provider.id === actorProfile.id)
      ) {
        throw new Error('Cannot submit consecutive counteroffers before the counterparty responds.');
      }

      const { error } = await supabase.rpc('submit_proposal_counteroffer', {
        p_proposal_id: proposal.id,
        p_actor_role: actorRole,
        p_target_end_date: nextTargetEndDate,
        p_rationale: rationale.trim(),
        p_milestones: nextMilestones,
        p_diffs: diffs,
      });
      if (error) throwHardeningRpcError(error, 'Failed to submit counteroffer.');
    },

    async acceptProposalRecord(params: {
      proposal: Proposal;
      actorProfile: UserProfile;
      actorRole?: UserRole;
    }): Promise<string> {
      const supabase = requireClient();
      const { proposal, actorProfile, actorRole } = params;

      const accessCheck = canActorRespondToProposal({
        proposal,
        actorId: actorProfile.id,
        actorEmail: actorProfile.email,
      });
      if (!accessCheck.allowed) {
        throw new Error(accessCheck.reason ?? 'Not authorized to accept this proposal.');
      }
      if (actorRole && proposal.awaitingResponseFrom && proposal.awaitingResponseFrom !== actorRole) {
        throw new Error(
          `Awaiting ${proposal.awaitingResponseFrom} response before this proposal can be accepted.`
        );
      }
      if (
        (proposal.awaitingResponseFrom === 'provider' && proposal.client.id === actorProfile.id) ||
        (proposal.awaitingResponseFrom === 'client' && proposal.provider.id === actorProfile.id)
      ) {
        throw new Error('You cannot accept your own pending offer before the counterparty responds.');
      }

      const agreementCode = generateReferenceCode('KOVA-AGR');
      const projectCode = generateReferenceCode('KOVA-PRJ');

      const { data, error } = await supabase.rpc('accept_proposal_agreement', {
        p_proposal_id: proposal.id,
        p_actor_role: actorRole ?? null,
        p_agreement_code: agreementCode,
        p_project_code: projectCode,
      });
      if (error) throwHardeningRpcError(error, 'Failed to accept proposal.');

      const agreementId = String((data as { agreement_id?: string } | null)?.agreement_id ?? '');
      if (!agreementId) {
        throw new Error('Agreement activation did not return an agreement ID.');
      }
      return agreementId;
    },

    async declineProposalRecord(params: {
      proposal: Proposal;
      actorProfile: UserProfile;
      actorRole: UserRole;
      reason: string;
    }) {
      const supabase = requireClient();
      const { proposal, actorProfile, actorRole, reason } = params;

      const accessCheck = canActorRespondToProposal({
        proposal,
        actorId: actorProfile.id,
        actorEmail: actorProfile.email,
      });
      if (!accessCheck.allowed) {
        throw new Error(accessCheck.reason ?? 'Not authorized to decline this proposal.');
      }

      const { error } = await supabase.rpc('decline_proposal', {
        p_proposal_id: proposal.id,
        p_actor_role: actorRole,
        p_reason: reason.trim(),
      });
      if (error) throwHardeningRpcError(error, 'Failed to decline proposal.');
    },

    async submitMilestoneDeliveryRecord(params: {
      project: Project;
      milestone: Milestone;
      actorProfile: UserProfile;
      artifactReference: string;
      summaryNotes: string;
      storageObjectPath?: string;
      verificationHash: string;
    }) {
      const supabase = requireClient();
      const {
        project,
        milestone,
        actorProfile,
        artifactReference,
        summaryNotes,
        storageObjectPath,
        verificationHash,
      } = params;

      if (project.provider.id && project.provider.id !== actorProfile.id) {
        throw new Error('Unauthorized: only the assigned service provider can submit deliverables.');
      }
      if (
        milestone.status !== 'pending' &&
        milestone.status !== 'in_progress' &&
        milestone.status !== 'revision_requested'
      ) {
        throw new Error(`Deliverables cannot be submitted when milestone status is "${milestone.status}".`);
      }
      if (!artifactReference.trim() && !storageObjectPath) {
        throw new Error('Provide an artifact reference URL/tag or upload a deliverable file.');
      }

      const { error } = await supabase.rpc('submit_milestone_deliverable', {
        p_agreement_id: project.id,
        p_milestone_id: milestone.id,
        p_artifact_reference: artifactReference.trim(),
        p_storage_object_path: storageObjectPath ?? null,
        p_summary_notes: summaryNotes.trim(),
        p_verification_hash: verificationHash,
      });
      if (error) throwHardeningRpcError(error, 'Failed to submit milestone deliverable.');
    },

    async approveMilestoneReleaseRecord(params: {
      project: Project;
      milestone: Milestone;
      actorProfile: UserProfile;
    }) {
      const supabase = requireClient();
      const { project, milestone, actorProfile } = params;

      if (project.client.id && project.client.id !== actorProfile.id) {
        throw new Error('Unauthorized: only the project client can approve and release milestone payments.');
      }
      if (project.status === 'disputed') {
        throw new Error('Payment release blocked while an active dispute exists on this agreement.');
      }
      if (milestone.status !== 'submitted' && milestone.status !== 'approved') {
        throw new Error('Milestone deliverables must be submitted before payment can be released.');
      }
      if (!milestone.submission) {
        throw new Error('Cannot release milestone payment without a recorded deliverable submission.');
      }

      const remainingEscrow = Math.max(0, project.escrowFunded - project.escrowReleased);
      if (remainingEscrow < milestone.amount) {
        throw new Error(
          `Insufficient funded escrow ($${remainingEscrow.toLocaleString('en-US')} remaining for $${milestone.amount.toLocaleString('en-US')} milestone). Fund escrow before releasing payment.`
        );
      }

      const { error } = await supabase.rpc('approve_milestone_release', {
        p_agreement_id: project.id,
        p_milestone_id: milestone.id,
      });
      if (error) throwHardeningRpcError(error, 'Failed to approve and release milestone.');
    },

    async requestMilestoneRevisionRecord(params: {
      project: Project;
      milestone: Milestone;
      note: string;
      actorProfile?: UserProfile;
    }) {
      const supabase = requireClient();
      if (params.actorProfile && params.project.client.id && params.project.client.id !== params.actorProfile.id) {
        throw new Error('Unauthorized: only the project client can request revisions.');
      }
      if (params.milestone.status !== 'submitted') {
        throw new Error('Revisions can only be requested on submitted milestones.');
      }
      if (params.note.trim().length < 8) {
        throw new Error('Provide revision instructions (at least 8 characters).');
      }
      const { error } = await supabase.rpc('request_milestone_revision', {
        p_agreement_id: params.project.id,
        p_milestone_id: params.milestone.id,
        p_note: params.note.trim(),
      });
      if (error) throwHardeningRpcError(error, 'Failed to request milestone revision.');
    },

    async openDisputeRecord(params: {
      project: Project;
      milestone: Milestone;
      actorProfile: UserProfile;
      actorRole: UserRole;
      reasonCategory: Dispute['reasonCategory'];
      statement: string;
      evidenceReference: string;
    }) {
      const supabase = requireClient();
      const {
        project,
        milestone,
        actorProfile,
        reasonCategory,
        statement,
        evidenceReference,
      } = params;

      if (
        (project.client.id || project.provider.id) &&
        project.client.id !== actorProfile.id &&
        project.provider.id !== actorProfile.id
      ) {
        throw new Error('Unauthorized: only agreement participants can open a dispute.');
      }
      if (milestone.status === 'released' || milestone.status === 'disputed') {
        throw new Error(`Cannot open a dispute when milestone status is "${milestone.status}".`);
      }
      if (statement.trim().length < 10) {
        throw new Error('Provide a clear factual statement (at least 10 characters).');
      }

      const caseNumber = generateReferenceCode('KOVA-DSP');
      const { error } = await supabase.rpc('open_milestone_dispute', {
        p_agreement_id: project.id,
        p_milestone_id: milestone.id,
        p_case_number: caseNumber,
        p_reason_category: reasonCategory,
        p_statement: statement.trim(),
        p_evidence_references: evidenceReference.trim() ? [evidenceReference.trim()] : [],
      });
      if (error) throwHardeningRpcError(error, 'Failed to open milestone dispute.');
    },

    async resolveDisputeRecord(params: {
      dispute: Dispute;
      outcome: 'resolved_release' | 'resolved_refund' | 'resolved_split';
      resolutionSummary: string;
    }) {
      const supabase = requireClient();
      const { dispute, outcome, resolutionSummary } = params;
      if (dispute.status !== 'open' && dispute.status !== 'evidence_review') {
        throw new Error(`Dispute ${dispute.caseNumber} has already been resolved.`);
      }
      if (resolutionSummary.trim().length < 8) {
        throw new Error('Provide a concise resolution summary (at least 8 characters).');
      }

      const { error } = await supabase.rpc('resolve_milestone_dispute', {
        p_dispute_id: dispute.id,
        p_outcome: outcome,
        p_resolution_summary: resolutionSummary.trim(),
      });
      if (error) throwHardeningRpcError(error, 'Failed to settle milestone dispute.');
    },

    async markNotificationReadRecord(id: string) {
      const supabase = requireClient();
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id);
      if (error) throw toServiceError(error, 'Unable to update notification.');
    },

    async markAllNotificationsReadRecord(userId: string) {
      const supabase = requireClient();
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', userId)
        .eq('is_read', false);
      if (error) throw toServiceError(error, 'Unable to mark notifications read.');
    },

    async recordOnchainTransaction(input: OnchainRecordInput): Promise<void> {
      const supabase = requireClient();
      const { error } = await supabase.rpc('record_onchain_transaction', {
        p_agreement_id: input.agreementId,
        p_milestone_id: input.milestoneId ?? null,
        p_chain_id: input.chainId,
        p_contract_address: input.contractAddress,
        p_tx_hash: input.txHash,
        p_action_type: input.actionType,
        p_amount_usd: input.amountUsd,
        p_amount_okb: input.amountOkb,
        p_tapeout_processor: input.tapeoutProcessor ?? null,
        p_tapeout_circuit_id: input.tapeoutCircuitId ?? null,
        p_tapeout_eval_output: input.tapeoutEvalOutput ?? null,
        p_explorer_url: input.explorerUrl,
      });
      if (error) throwHardeningRpcError(error, 'Failed to record on-chain transaction.');
    },
  };
}

export const kovaService = createKovaService();
