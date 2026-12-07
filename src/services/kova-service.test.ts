import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
  computeFileSha256Hex,
  createKovaService,
  sanitizeStorageFileName,
} from './kova-service.ts';
import type { UserProfile } from '../types/kova.ts';

const MIGRATION_DIR = path.resolve(process.cwd(), 'supabase/migrations');

function readMigration(filename: string): string {
  return fs.readFileSync(path.join(MIGRATION_DIR, filename), 'utf8');
}

interface RecordedCall {
  table: string;
  op: 'select' | 'insert' | 'update' | 'upsert';
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
}

function createMockSupabase(seed?: {
  tables?: Record<string, Array<Record<string, unknown>>>;
  signedUrl?: string;
  currentUser?: { id: string; email: string; emailConfirmed?: boolean };
  strictAuth?: boolean;
}) {
  const calls: RecordedCall[] = [];
  const authCalls: Array<{ method: string; args: unknown }> = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const storageUploads: Array<{ bucket: string; path: string; options: unknown }> = [];
  const strictAuth = Boolean(seed?.strictAuth);
  const currentActor = {
    ...(seed?.currentUser ?? {
      id: 'user-client-1',
      email: 'claire@northstar.co',
      emailConfirmed: true,
    }),
  };
  const tableData: Record<string, Array<Record<string, unknown>>> = {
    profiles: [],
    proposals: [],
    proposal_versions: [],
    proposal_invitations: [],
    agreements: [],
    milestones: [],
    deliverable_submissions: [],
    disputes: [],
    onchain_records: [],
    activity_logs: [],
    notifications: [],
    ...(seed?.tables ?? {}),
  };

  let idSeq = 1;

  const REVOKED_OPS: Record<string, Set<RecordedCall['op']>> = {
    proposals: new Set(['update']),
    proposal_invitations: new Set(['insert', 'update']),
    agreements: new Set(['insert', 'update']),
    milestones: new Set(['insert', 'update']),
    deliverable_submissions: new Set(['insert', 'update']),
    disputes: new Set(['insert', 'update']),
    onchain_records: new Set(['insert', 'update']),
  };

  function makeQueryBuilder(table: string) {
    let op: RecordedCall['op'] = 'select';
    let payload: unknown;
    const filters: Array<[string, string, unknown]> = [];

    const execute = async (mode: 'many' | 'single' | 'maybeSingle') => {
      calls.push({ table, op, payload, filters: [...filters] });
      const rows = tableData[table] ?? [];

      if (REVOKED_OPS[table]?.has(op)) {
        return {
          data: null,
          error: {
            code: '42501',
            message: `permission denied for table ${table} (direct ${op.toUpperCase()} revoked; use SECURITY DEFINER RPC)`,
          },
        };
      }

      if (table === 'proposal_versions' && op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const rec = item as Record<string, unknown>;
          if (Number(rec.version_number) !== 1) {
            return {
              data: null,
              error: {
                code: '42501',
                message: 'new row violates row-level security policy for table "proposal_versions"',
              },
            };
          }
        }
      }

      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => {
          const record = {
            id: (item as Record<string, unknown>).id ?? `${table}-${idSeq++}`,
            created_at: '2026-12-03T10:00:00Z',
            updated_at: '2026-12-03T10:00:00Z',
            opened_at: '2026-12-03T10:00:00Z',
            submitted_at: '2026-12-03T10:00:00Z',
            effective_date: '2026-12-03',
            ...(item as Record<string, unknown>),
          };
          rows.push(record);
          return record;
        });
        tableData[table] = rows;
        if (mode === 'single' || mode === 'maybeSingle') {
          return { data: inserted[0], error: null };
        }
        return { data: inserted, error: null };
      }

      if (op === 'upsert') {
        const record: Record<string, unknown> = {
          created_at: '2026-12-03T10:00:00Z',
          updated_at: '2026-12-03T10:00:00Z',
          ...(payload as Record<string, unknown>),
        };
        const existingIdx = rows.findIndex((r) => r.id === record.id);
        if (existingIdx >= 0) {
          rows[existingIdx] = { ...rows[existingIdx], ...record };
        } else {
          rows.push(record);
        }
        return {
          data: mode === 'many' ? [record] : record,
          error: null,
        };
      }

      const matched = rows.filter((row) =>
        filters.every(([kind, col, val]) => {
          if (kind === 'eq') return row[col] === val;
          if (kind === 'ilike') {
            return String(row[col] ?? '').toLowerCase() === String(val ?? '').toLowerCase();
          }
          return true;
        })
      );

      if (op === 'update') {
        const updates = (payload ?? {}) as Record<string, unknown>;
        if (table === 'profiles') {
          if ('email' in updates || 'id' in updates || 'created_at' in updates) {
            return {
              data: null,
              error: {
                message: 'Unauthorized: profile email is bound to authentication and cannot be modified directly.',
              },
            };
          }
        }
        if (table === 'notifications') {
          const illegalKeys = Object.keys(updates).filter((k) => k !== 'is_read');
          if (illegalKeys.length > 0) {
            return {
              data: null,
              error: {
                message: 'Unauthorized: only notification read status can be updated.',
              },
            };
          }
        }
        for (const row of matched) {
          Object.assign(row, updates);
        }
        if (mode === 'single' || mode === 'maybeSingle') {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      if (mode === 'single') {
        return { data: matched[0] ?? null, error: null };
      }
      if (mode === 'maybeSingle') {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null };
    };

    const builder: Record<string, unknown> = {
      select() {
        return builder;
      },
      insert(nextPayload: unknown) {
        op = 'insert';
        payload = nextPayload;
        return builder;
      },
      update(nextPayload: unknown) {
        op = 'update';
        payload = nextPayload;
        return builder;
      },
      upsert(nextPayload: unknown) {
        op = 'upsert';
        payload = nextPayload;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push(['eq', col, val]);
        return builder;
      },
      ilike(col: string, val: unknown) {
        filters.push(['ilike', col, val]);
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      single() {
        return execute('single');
      },
      maybeSingle() {
        return execute('maybeSingle');
      },
      then(resolve: (val: unknown) => void, reject: (err: unknown) => void) {
        return execute('many').then(resolve, reject);
      },
    };

    return builder;
  }

  const client = {
    auth: {
      async signInWithPassword(args: unknown) {
        authCalls.push({ method: 'signInWithPassword', args });
        return { data: { session: { user: { id: 'user-1' } } }, error: null };
      },
      async signUp(args: unknown) {
        authCalls.push({ method: 'signUp', args });
        return { data: { user: { id: 'user-2' }, session: null }, error: null };
      },
      async signInWithOAuth(args: unknown) {
        authCalls.push({ method: 'signInWithOAuth', args });
        return { data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2/auth' }, error: null };
      },
      async resend(args: unknown) {
        authCalls.push({ method: 'resend', args });
        return { data: {}, error: null };
      },
      async resetPasswordForEmail(email: string, options: unknown) {
        authCalls.push({ method: 'resetPasswordForEmail', args: { email, options } });
        return { data: {}, error: null };
      },
      async updateUser(args: unknown) {
        authCalls.push({ method: 'updateUser', args });
        return { data: { user: { id: 'user-1' } }, error: null };
      },
      async signOut() {
        authCalls.push({ method: 'signOut', args: null });
        return { error: null };
      },
      async getSession() {
        return { data: { session: { access_token: 'mock-jwt-token' } }, error: null };
      },
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === 'create_proposal_invitation') {
        const proposalId = String(args.p_proposal_id);
        const email = String(args.p_invitee_email).trim().toLowerCase();
        const role = args.p_invitee_role === 'client' ? 'client' : 'provider';
        const tokenHash = String(args.p_token_hash);
        const prop = tableData.proposals.find((p) => p.id === proposalId);
        if (!prop) return { data: null, error: { message: 'Proposal not found.' } };
        if (email === currentActor.email.toLowerCase()) {
          return { data: null, error: { message: 'You cannot invite your own email address.' } };
        }
        const existingInv = tableData.proposal_invitations.find(
          (i) => i.proposal_id === proposalId && String(i.invitee_email).toLowerCase() === email
        );
        if (existingInv && (existingInv.status === 'pending' || existingInv.status === 'accepted')) {
          return {
            data: null,
            error: {
              message: `Duplicate invitation blocked: an active invitation already exists for ${email}.`,
            },
          };
        }
        const matchedProfile = tableData.profiles.find(
          (p) => String(p.email ?? '').toLowerCase() === email
        );
        const recipientUserId = matchedProfile ? String(matchedProfile.id) : null;
        const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        const invId = existingInv ? String(existingInv.id) : `inv-${idSeq++}`;
        if (existingInv) {
          Object.assign(existingInv, {
            token_hash: tokenHash,
            status: 'pending',
            recipient_user_id: recipientUserId,
            recipient_exists_at_invite: Boolean(recipientUserId),
            expires_at: expiresAt,
            responded_at: null,
          });
        } else {
          tableData.proposal_invitations.push({
            id: invId,
            proposal_id: proposalId,
            inviter_id: prop.created_by,
            invitee_email: email,
            invitee_role: role,
            token_hash: tokenHash,
            status: 'pending',
            recipient_user_id: recipientUserId,
            recipient_exists_at_invite: Boolean(recipientUserId),
            email_sent_at: null,
            expires_at: expiresAt,
            responded_at: null,
            created_at: new Date().toISOString(),
          });
        }
        prop.counterparty_email = email;
        if (recipientUserId) {
          if (role === 'provider' && !prop.provider_id) prop.provider_id = recipientUserId;
          if (role === 'client' && !prop.client_id) prop.client_id = recipientUserId;
          tableData.notifications.push({
            id: `notif-${idSeq++}`,
            user_id: recipientUserId,
            title: `Proposal invitation: ${String(prop.reference_code)}`,
            description: `You were invited to review "${String(prop.title)}".`,
            category: 'proposal',
            target_path: `/proposals/${proposalId}`,
            is_read: false,
            created_at: new Date().toISOString(),
          });
        }
        return {
          data: {
            invitation_id: invId,
            proposal_id: proposalId,
            invitee_email: email,
            invitee_role: role,
            recipient_exists: Boolean(recipientUserId),
            recipient_user_id: recipientUserId,
            status: 'pending',
            expires_at: expiresAt,
          },
          error: null,
        };
      }
      if (fn === 'lookup_invitation_preview') {
        const tokenHash = String(args.p_token_hash ?? '');
        const inv = tableData.proposal_invitations.find((i) => i.token_hash === tokenHash);
        if (!inv) return { data: { found: false }, error: null };
        const prop = tableData.proposals.find((p) => p.id === inv.proposal_id);
        const inviter = tableData.profiles.find((p) => p.id === inv.inviter_id);
        const isExpired =
          inv.status === 'pending' && Date.parse(String(inv.expires_at)) <= Date.now();
        return {
          data: {
            found: true,
            status: isExpired ? 'expired' : inv.status,
            invitee_role: inv.invitee_role,
            masked_email: `${String(inv.invitee_email)[0]}***@${String(inv.invitee_email).split('@')[1]}`,
            proposal_title: prop?.title ?? 'Proposal',
            reference_code: prop?.reference_code ?? '',
            inviter_name: inviter?.full_name ?? 'KOVA Member',
            inviter_org: inviter?.organization ?? '',
            expires_at: inv.expires_at,
          },
          error: null,
        };
      }
      if (fn === 'claim_pending_proposal_invitations') {
        if (!currentActor.emailConfirmed) {
          return {
            data: { claimed_count: 0, proposal_ids: [], requires_verification: true },
            error: null,
          };
        }
        const email = currentActor.email.toLowerCase();
        const tokenHash = args.p_token_hash ? String(args.p_token_hash) : null;
        let focusId: string | null = null;
        if (tokenHash) {
          const tokInv = tableData.proposal_invitations.find((i) => i.token_hash === tokenHash);
          if (!tokInv) {
            return { data: null, error: { message: 'Invitation token is invalid.' } };
          }
          if (String(tokInv.invitee_email).toLowerCase() !== email) {
            return {
              data: null,
              error: { message: 'This invitation was issued to a different email address.' },
            };
          }
          if (
            tokInv.status === 'expired' ||
            (tokInv.status === 'pending' && Date.parse(String(tokInv.expires_at)) <= Date.now())
          ) {
            tokInv.status = 'expired';
            return { data: { claimed_count: 0, expired: true, proposal_ids: [] }, error: null };
          }
          focusId = String(tokInv.proposal_id);
        }
        const claimedIds: string[] = [];
        for (const inv of tableData.proposal_invitations) {
          if (String(inv.invitee_email).toLowerCase() !== email) continue;
          if (inv.status === 'expired') continue;
          if (Date.parse(String(inv.expires_at)) <= Date.now() && inv.status === 'pending') {
            inv.status = 'expired';
            continue;
          }
          inv.recipient_user_id = currentActor.id;
          const prop = tableData.proposals.find((p) => p.id === inv.proposal_id);
          if (prop) {
            if (inv.invitee_role === 'provider' && !prop.provider_id) prop.provider_id = currentActor.id;
            if (inv.invitee_role === 'client' && !prop.client_id) prop.client_id = currentActor.id;
          }
          if (
            !tableData.notifications.some(
              (n) => n.user_id === currentActor.id && n.target_path === `/proposals/${String(inv.proposal_id)}`
            )
          ) {
            tableData.notifications.push({
              id: `notif-${idSeq++}`,
              user_id: currentActor.id,
              title: `Proposal invitation: ${String(prop?.reference_code ?? '')}`,
              description: `You were invited to review "${String(prop?.title ?? '')}".`,
              category: 'proposal',
              target_path: `/proposals/${String(inv.proposal_id)}`,
              is_read: false,
              created_at: new Date().toISOString(),
            });
          }
          claimedIds.push(String(inv.proposal_id));
        }
        return {
          data: { claimed_count: claimedIds.length, proposal_ids: claimedIds, focus_proposal_id: focusId },
          error: null,
        };
      }
      if (fn === 'mark_invitation_email_sent') {
        const inv = tableData.proposal_invitations.find((i) => i.id === args.p_invitation_id);
        if (inv) inv.email_sent_at = new Date().toISOString();
        return { data: null, error: null };
      }
      if (fn === 'list_discoverable_providers') {
        const list = tableData.profiles
          .filter((pr) => Boolean(pr.is_discoverable))
          .map((pr) => {
            const completedAgrs = tableData.agreements.filter(
              (a) =>
                a.provider_id === pr.id &&
                (a.status === 'fulfilled' || a.project_status === 'completed')
            );
            return {
              id: pr.id,
              full_name: pr.full_name,
              organization: pr.organization ?? '',
              title: pr.title ?? '',
              country: pr.country ?? '',
              location: pr.location ?? '',
              timezone: pr.timezone ?? 'UTC',
              bio: pr.bio ?? '',
              specialties: pr.specialties ?? [],
              avatar_path: pr.avatar_path ?? null,
              availability_status: pr.availability_status ?? 'available',
              hourly_rate: pr.hourly_rate ?? null,
              project_rate_min: pr.project_rate_min ?? null,
              rate_currency: pr.rate_currency ?? 'USD',
              portfolio_items: pr.portfolio_items ?? [],
              completed_projects_count: completedAgrs.length,
              completed_value_total: completedAgrs.reduce(
                (sum, a) => sum + Number(a.total_value ?? 0),
                0
              ),
              verified_work_history: completedAgrs.map((a) => ({
                id: a.id,
                agreement_code: a.agreement_code,
                title: a.title,
                category: a.category,
                effective_date: a.effective_date ?? '',
                target_end_date: a.target_end_date ?? '',
                milestone_count: tableData.milestones.filter((m) => m.agreement_id === a.id).length,
              })),
              created_at: pr.created_at ?? '2026-12-03T10:00:00Z',
              updated_at: pr.updated_at ?? '2026-12-03T10:00:00Z',
            };
          });
        return { data: list, error: null };
      }
      if (fn === 'get_discoverable_provider_profile') {
        const pid = String(args.p_provider_id ?? '');
        const pr = tableData.profiles.find(
          (row) => row.id === pid && (Boolean(row.is_discoverable) || row.id === currentActor.id)
        );
        if (!pr) return { data: { found: false }, error: null };
        const completedAgrs = tableData.agreements.filter(
          (a) =>
            a.provider_id === pr.id &&
            (a.status === 'fulfilled' || a.project_status === 'completed')
        );
        return {
          data: {
            found: true,
            provider: {
              id: pr.id,
              full_name: pr.full_name,
              organization: pr.organization ?? '',
              title: pr.title ?? '',
              country: pr.country ?? '',
              location: pr.location ?? '',
              timezone: pr.timezone ?? 'UTC',
              bio: pr.bio ?? '',
              specialties: pr.specialties ?? [],
              avatar_path: pr.avatar_path ?? null,
              availability_status: pr.availability_status ?? 'available',
              hourly_rate: pr.hourly_rate ?? null,
              project_rate_min: pr.project_rate_min ?? null,
              rate_currency: pr.rate_currency ?? 'USD',
              portfolio_items: pr.portfolio_items ?? [],
              completed_projects_count: completedAgrs.length,
              completed_value_total: completedAgrs.reduce(
                (sum, a) => sum + Number(a.total_value ?? 0),
                0
              ),
              verified_work_history: completedAgrs.map((a) => ({
                id: a.id,
                agreement_code: a.agreement_code,
                title: a.title,
                category: a.category,
                effective_date: a.effective_date ?? '',
                target_end_date: a.target_end_date ?? '',
                milestone_count: tableData.milestones.filter((m) => m.agreement_id === a.id).length,
              })),
              created_at: pr.created_at ?? '2026-12-03T10:00:00Z',
              updated_at: pr.updated_at ?? '2026-12-03T10:00:00Z',
            },
          },
          error: null,
        };
      }
      if (fn === 'submit_proposal_counteroffer') {
        const prop = tableData.proposals.find((p) => p.id === args.p_proposal_id);
        if (!prop) return { data: null, error: { message: 'Proposal not found.' } };
        if (prop.status === 'accepted' || prop.status === 'declined') {
          return { data: null, error: { message: `Cannot counteroffer on a proposal that is already ${prop.status}.` } };
        }
        const actorRole = args.p_actor_role === 'client' ? 'client' : args.p_actor_role === 'provider' ? 'provider' : null;
        if (!actorRole) return { data: null, error: { message: 'Invalid actor role.' } };
        const actorId = strictAuth
          ? currentActor.id
          : actorRole === 'client'
          ? String(prop.client_id ?? currentActor.id)
          : String(prop.provider_id ?? currentActor.id);
        const isClient = prop.client_id === actorId || (!prop.client_id && prop.initiated_by === 'provider' && String(prop.counterparty_email ?? '').toLowerCase() === currentActor.email.toLowerCase());
        const isProvider = prop.provider_id === actorId || (!prop.provider_id && prop.initiated_by === 'client' && String(prop.counterparty_email ?? '').toLowerCase() === currentActor.email.toLowerCase());
        if ((actorRole === 'client' && !isClient) || (actorRole === 'provider' && !isProvider)) {
          return { data: null, error: { message: 'Unauthorized: you are not an authorized party to this proposal.' } };
        }
        if (prop.awaiting_response_from && prop.awaiting_response_from !== actorRole) {
          return { data: null, error: { message: `Awaiting ${prop.awaiting_response_from} response before submitting another counteroffer.` } };
        }
        const milestones = Array.isArray(args.p_milestones) ? (args.p_milestones as Array<Record<string, unknown>>) : [];
        if (milestones.length === 0 || milestones.some((m) => Number(m.amount) <= 0)) {
          return { data: null, error: { message: 'Every milestone must have a positive amount.' } };
        }
        const nextBudget = milestones.reduce((s, m) => s + Number(m.amount), 0);
        const existingVersions = tableData.proposal_versions.filter((v) => v.proposal_id === prop.id);
        const nextVer = existingVersions.length + 1;
        const actorProf = tableData.profiles.find((p) => p.id === actorId);
        prop.status = 'counteroffered';
        prop.awaiting_response_from = actorRole === 'client' ? 'provider' : 'client';
        prop.total_budget = nextBudget;
        prop.target_end_date = args.p_target_end_date;
        prop.updated_at = new Date().toISOString();
        tableData.proposal_versions.push({
          id: `pv-${idSeq++}`,
          proposal_id: prop.id,
          version_number: nextVer,
          proposed_by_id: actorId,
          proposed_by_role: actorRole,
          proposed_by_name: actorProf?.full_name ?? 'KOVA Member',
          rationale: String(args.p_rationale ?? ''),
          total_budget: nextBudget,
          target_end_date: args.p_target_end_date,
          milestones_snapshot: milestones,
          diffs: args.p_diffs ?? [],
          created_at: new Date().toISOString(),
        });
        return { data: { proposal_id: prop.id, version_number: nextVer, total_budget: nextBudget }, error: null };
      }

      if (fn === 'accept_proposal_agreement') {
        const prop = tableData.proposals.find((p) => p.id === args.p_proposal_id);
        if (!prop) return { data: null, error: { message: 'Proposal not found.' } };
        if (prop.status === 'accepted' || prop.status === 'declined') {
          return { data: null, error: { message: `Proposal has already been ${prop.status}.` } };
        }
        const actorId = strictAuth
          ? currentActor.id
          : args.p_actor_role === 'client'
          ? String(prop.client_id ?? currentActor.id)
          : args.p_actor_role === 'provider'
          ? String(prop.provider_id ?? currentActor.id)
          : prop.awaiting_response_from === 'client'
          ? String(prop.client_id ?? currentActor.id)
          : prop.awaiting_response_from === 'provider'
          ? String(prop.provider_id ?? currentActor.id)
          : currentActor.id;
        const isClient = prop.client_id === actorId;
        const isProvider = prop.provider_id === actorId;
        if (!isClient && !isProvider) {
          return { data: null, error: { message: 'Unauthorized: you are not a party to this proposal.' } };
        }
        const effectiveRole = args.p_actor_role
          ? String(args.p_actor_role)
          : isClient && !isProvider
          ? 'client'
          : 'provider';
        if ((effectiveRole === 'client' && !isClient) || (effectiveRole === 'provider' && !isProvider)) {
          return { data: null, error: { message: 'Unauthorized: selected role does not match your account.' } };
        }
        if (prop.awaiting_response_from && prop.awaiting_response_from !== effectiveRole) {
          return { data: null, error: { message: `Awaiting ${prop.awaiting_response_from} response before this proposal can be accepted.` } };
        }
        const versions = tableData.proposal_versions
          .filter((v) => v.proposal_id === prop.id)
          .sort((a, b) => Number(b.version_number) - Number(a.version_number));
        const latestVer = versions[0];
        const msSnap = Array.isArray(latestVer?.milestones_snapshot)
          ? (latestVer.milestones_snapshot as Array<Record<string, unknown>>)
          : [];
        if (msSnap.length === 0) {
          return { data: null, error: { message: 'Proposal has no valid milestone schedule.' } };
        }
        prop.status = 'accepted';
        prop.awaiting_response_from = null;
        for (const inv of tableData.proposal_invitations) {
          if (inv.proposal_id === prop.id && inv.status === 'pending') {
            inv.status = 'accepted';
            inv.responded_at = new Date().toISOString();
          }
        }
        const agreementId = `agreements-${idSeq++}`;
        const agreementCode = String(args.p_agreement_code || `KOVA-AGR-${idSeq}`);
        tableData.agreements.push({
          id: agreementId,
          agreement_code: agreementCode,
          project_code: String(args.p_project_code || `KOVA-PRJ-${idSeq}`),
          proposal_id: prop.id,
          title: prop.title,
          category: prop.category,
          scope_summary: prop.scope_summary,
          client_id: prop.client_id,
          provider_id: prop.provider_id,
          client_name: prop.client_name,
          client_org: prop.client_org,
          provider_name: prop.provider_name,
          provider_org: prop.provider_org,
          status: 'active',
          project_status: 'active',
          currency: prop.currency ?? 'USD',
          total_value: Number(latestVer?.total_budget ?? prop.total_budget),
          escrow_funded: 0,
          escrow_released: 0,
          effective_date: '2026-12-03',
          target_end_date: latestVer?.target_end_date ?? prop.target_end_date,
          revision_window_days: prop.revision_period_days ?? 5,
          dispute_window_days: prop.dispute_window_days ?? 7,
          policy_conditions: [
            'Deliverable proof reference required before client approval',
            `${prop.revision_period_days ?? 5}-day revision window upon formal rejection`,
            `${prop.dispute_window_days ?? 7}-day structured dispute window`,
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        msSnap.forEach((m, idx) => {
          tableData.milestones.push({
            id: `milestones-${idSeq++}`,
            agreement_id: agreementId,
            milestone_index: idx + 1,
            title: m.title,
            deliverable_summary: m.deliverableSummary ?? m.deliverable_summary ?? '',
            acceptance_criteria: m.acceptanceCriteria ?? m.acceptance_criteria ?? '',
            amount: Number(m.amount),
            due_date: m.dueDate ?? m.due_date ?? prop.target_end_date,
            status: idx === 0 ? 'in_progress' : 'pending',
          });
        });
        return { data: { agreement_id: agreementId, agreement_code: agreementCode }, error: null };
      }

      if (fn === 'decline_proposal') {
        const prop = tableData.proposals.find((p) => p.id === args.p_proposal_id);
        if (!prop) return { data: null, error: { message: 'Proposal not found.' } };
        if (prop.status === 'accepted' || prop.status === 'declined') {
          return { data: null, error: { message: `Proposal has already been ${prop.status}.` } };
        }
        const actorId = strictAuth
          ? currentActor.id
          : args.p_actor_role === 'client'
          ? String(prop.client_id ?? currentActor.id)
          : String(prop.provider_id ?? currentActor.id);
        if (prop.client_id !== actorId && prop.provider_id !== actorId) {
          return { data: null, error: { message: 'Unauthorized: you are not a party to this proposal.' } };
        }
        prop.status = 'declined';
        prop.awaiting_response_from = null;
        for (const inv of tableData.proposal_invitations) {
          if (inv.proposal_id === prop.id && inv.status === 'pending') {
            inv.status = 'declined';
            inv.responded_at = new Date().toISOString();
          }
        }
        return { data: { proposal_id: prop.id, status: 'declined' }, error: null };
      }

      if (fn === 'submit_milestone_deliverable') {
        const agr = tableData.agreements.find((a) => a.id === args.p_agreement_id);
        if (!agr) return { data: null, error: { message: 'Agreement not found.' } };
        const actorId = strictAuth ? currentActor.id : String(agr.provider_id ?? '');
        if (agr.provider_id !== actorId) {
          return { data: null, error: { message: 'Unauthorized: only the assigned service provider can submit deliverables.' } };
        }
        if (agr.status !== 'active') {
          return { data: null, error: { message: `Deliverables cannot be submitted when agreement status is "${agr.status}".` } };
        }
        const ms = tableData.milestones.find(
          (m) => m.id === args.p_milestone_id && m.agreement_id === args.p_agreement_id
        );
        if (!ms) return { data: null, error: { message: 'Milestone not found for this agreement.' } };
        if (!['pending', 'in_progress', 'revision_requested'].includes(String(ms.status))) {
          return { data: null, error: { message: `Deliverables cannot be submitted when milestone status is "${ms.status}".` } };
        }
        const subId = `sub-${idSeq++}`;
        const actorProf = tableData.profiles.find((p) => p.id === actorId);
        tableData.deliverable_submissions.push({
          id: subId,
          milestone_id: ms.id,
          agreement_id: agr.id,
          submitted_by: actorId,
          submitted_by_name: actorProf?.full_name ?? 'Service Provider',
          artifact_reference: String(args.p_artifact_reference ?? ''),
          storage_object_path: args.p_storage_object_path ?? null,
          summary_notes: String(args.p_summary_notes ?? ''),
          verification_hash: String(args.p_verification_hash ?? 'sha256:pending'),
          submitted_at: new Date().toISOString(),
        });
        ms.status = 'submitted';
        ms.revision_note = null;
        return { data: { submission_id: subId, milestone_status: 'submitted' }, error: null };
      }

      if (fn === 'request_milestone_revision') {
        const agr = tableData.agreements.find((a) => a.id === args.p_agreement_id);
        if (!agr) return { data: null, error: { message: 'Agreement not found.' } };
        const actorId = strictAuth ? currentActor.id : String(agr.client_id ?? '');
        if (agr.client_id !== actorId) {
          return { data: null, error: { message: 'Unauthorized: only the project client can request revisions.' } };
        }
        const ms = tableData.milestones.find(
          (m) => m.id === args.p_milestone_id && m.agreement_id === args.p_agreement_id
        );
        if (!ms) return { data: null, error: { message: 'Milestone not found.' } };
        if (ms.status !== 'submitted') {
          return { data: null, error: { message: 'Revisions can only be requested on submitted milestones.' } };
        }
        ms.status = 'revision_requested';
        ms.revision_note = String(args.p_note ?? '').trim();
        return { data: { milestone_id: ms.id, status: 'revision_requested' }, error: null };
      }

      if (fn === 'approve_milestone_release') {
        const agr = tableData.agreements.find((a) => a.id === args.p_agreement_id);
        if (!agr) return { data: null, error: { message: 'Agreement not found.' } };
        const actorId = strictAuth ? currentActor.id : String(agr.client_id ?? '');
        if (agr.client_id !== actorId) {
          return { data: null, error: { message: 'Unauthorized: only the project client can approve and release milestone payments.' } };
        }
        if (agr.status === 'disputed' || agr.project_status === 'disputed') {
          return { data: null, error: { message: 'Payment release blocked while an active dispute exists on this agreement.' } };
        }
        const ms = tableData.milestones.find(
          (m) => m.id === args.p_milestone_id && m.agreement_id === args.p_agreement_id
        );
        if (!ms) return { data: null, error: { message: 'Milestone not found.' } };
        if (ms.status !== 'submitted' && ms.status !== 'approved') {
          return { data: null, error: { message: 'Milestone deliverables must be submitted before payment can be released.' } };
        }
        if (!tableData.deliverable_submissions.some((s) => s.milestone_id === ms.id)) {
          return { data: null, error: { message: 'Cannot release milestone payment without a recorded deliverable submission.' } };
        }
        const remaining = Math.max(0, Number(agr.escrow_funded) - Number(agr.escrow_released));
        if (remaining < Number(ms.amount)) {
          return { data: null, error: { message: `Insufficient funded escrow (${remaining} remaining for ${ms.amount} milestone).` } };
        }
        ms.status = 'released';
        ms.released_at = new Date().toISOString();
        const agrMilestones = tableData.milestones
          .filter((m) => m.agreement_id === agr.id)
          .sort((a, b) => Number(a.milestone_index) - Number(b.milestone_index));
        const nextMs = agrMilestones.find(
          (m) => Number(m.milestone_index) > Number(ms.milestone_index) && m.status === 'pending'
        );
        if (nextMs) nextMs.status = 'in_progress';
        const allReleased = agrMilestones.every((m) => m.status === 'released');
        agr.escrow_released = Math.min(Number(agr.escrow_funded), Number(agr.escrow_released) + Number(ms.amount));
        agr.status = allReleased ? 'fulfilled' : 'active';
        agr.project_status = allReleased ? 'completed' : 'active';
        return { data: { milestone_id: ms.id, escrow_released: agr.escrow_released, completed: allReleased }, error: null };
      }

      if (fn === 'open_milestone_dispute') {
        const agr = tableData.agreements.find((a) => a.id === args.p_agreement_id);
        if (!agr) return { data: null, error: { message: 'Agreement not found.' } };
        if (strictAuth && agr.client_id !== currentActor.id && agr.provider_id !== currentActor.id) {
          return { data: null, error: { message: 'Unauthorized: only agreement participants can open a dispute.' } };
        }
        const ms = tableData.milestones.find(
          (m) => m.id === args.p_milestone_id && m.agreement_id === args.p_agreement_id
        );
        if (!ms) return { data: null, error: { message: 'Milestone not found.' } };
        if (ms.status === 'released' || ms.status === 'disputed') {
          return { data: null, error: { message: `Cannot open a dispute when milestone status is "${ms.status}".` } };
        }
        const actorId = strictAuth ? currentActor.id : String(agr.client_id ?? currentActor.id);
        const role = actorId === agr.client_id ? 'client' : 'provider';
        const dspId = `dsp-${idSeq++}`;
        tableData.disputes.push({
          id: dspId,
          case_number: String(args.p_case_number || `KOVA-DSP-${idSeq}`),
          agreement_id: agr.id,
          milestone_id: ms.id,
          opened_by: actorId,
          opened_by_role: role,
          opened_by_name: role === 'client' ? agr.client_name : agr.provider_name,
          counterparty_name: role === 'client' ? agr.provider_name : agr.client_name,
          reason_category: args.p_reason_category,
          statement: args.p_statement,
          evidence_references: args.p_evidence_references ?? [],
          contested_amount: Number(ms.amount),
          currency: agr.currency ?? 'USD',
          status: 'open',
          opened_at: new Date().toISOString(),
        });
        ms.status = 'disputed';
        agr.status = 'disputed';
        agr.project_status = 'disputed';
        return { data: { dispute_id: dspId, case_number: args.p_case_number }, error: null };
      }

      if (fn === 'resolve_milestone_dispute') {
        const dsp = tableData.disputes.find((d) => d.id === args.p_dispute_id);
        if (!dsp) return { data: null, error: { message: 'Dispute not found.' } };
        if (dsp.status !== 'open' && dsp.status !== 'evidence_review') {
          return { data: null, error: { message: `Dispute ${String(dsp.case_number)} has already been resolved.` } };
        }
        const agr = tableData.agreements.find((a) => a.id === dsp.agreement_id)!;
        const ms = tableData.milestones.find((m) => m.id === dsp.milestone_id)!;
        const outcome = String(args.p_outcome);
        if (strictAuth) {
          if (agr.client_id !== currentActor.id && agr.provider_id !== currentActor.id) {
            return { data: null, error: { message: 'Unauthorized: only agreement participants can settle this dispute.' } };
          }
          if ((outcome === 'resolved_release' || outcome === 'resolved_split') && agr.client_id !== currentActor.id) {
            return { data: null, error: { message: 'Unauthorized: only the project client can authorize payout release on a dispute.' } };
          }
          if (
            outcome === 'resolved_refund' &&
            agr.provider_id !== currentActor.id &&
            tableData.deliverable_submissions.some((s) => s.milestone_id === dsp.milestone_id)
          ) {
            return { data: null, error: { message: 'Unauthorized: client cannot unilaterally refund a submitted deliverable without provider concession.' } };
          }
        }
        const payout =
          outcome === 'resolved_split'
            ? Math.round(Number(dsp.contested_amount) / 2)
            : outcome === 'resolved_release'
            ? Number(dsp.contested_amount)
            : 0;
        const avail = Math.max(0, Number(agr.escrow_funded) - Number(agr.escrow_released));
        if (payout > 0 && avail < payout) {
          return { data: null, error: { message: `Insufficient escrow balance (${avail}) for dispute payout of ${payout}.` } };
        }
        dsp.status = outcome;
        dsp.resolution_summary = String(args.p_resolution_summary ?? '').trim();
        dsp.resolved_at = new Date().toISOString();
        ms.status = 'released';
        ms.released_at = dsp.resolved_at;
        const otherOpen = tableData.disputes.some(
          (d) => d.agreement_id === agr.id && d.id !== dsp.id && (d.status === 'open' || d.status === 'evidence_review')
        );
        const allSettled = tableData.milestones
          .filter((m) => m.agreement_id === agr.id)
          .every((m) => m.status === 'released');
        const nextReleased = Number(agr.escrow_released) + payout;
        agr.escrow_released = nextReleased;
        agr.status = otherOpen
          ? 'disputed'
          : outcome === 'resolved_refund' && nextReleased === 0 && allSettled
          ? 'terminated'
          : allSettled
          ? 'fulfilled'
          : 'active';
        agr.project_status = otherOpen
          ? 'disputed'
          : allSettled && agr.status === 'fulfilled'
          ? 'completed'
          : 'active';
        return { data: { dispute_id: dsp.id, outcome, escrow_released: nextReleased }, error: null };
      }

      if (fn === 'record_onchain_transaction') {
        const agr = tableData.agreements.find((a) => a.id === args.p_agreement_id);
        if (!agr) return { data: null, error: { message: 'Agreement not found.' } };
        if (!/^0x[0-9a-fA-F]{64}$/.test(String(args.p_tx_hash ?? ''))) {
          return { data: null, error: { message: 'Invalid transaction hash.' } };
        }
        if (!/^0x[0-9a-fA-F]{40}$/.test(String(args.p_contract_address ?? ''))) {
          return { data: null, error: { message: 'Invalid contract address.' } };
        }
        const actionType = String(args.p_action_type ?? '');
        if (strictAuth) {
          if (agr.client_id !== currentActor.id && agr.provider_id !== currentActor.id) {
            return { data: null, error: { message: 'Unauthorized: only agreement participants can record on-chain transactions.' } };
          }
          if (['agreement_registered', 'escrow_funded', 'deliverable_approved'].includes(actionType) && agr.client_id !== currentActor.id) {
            return { data: null, error: { message: `Unauthorized: only the project client can record ${actionType}.` } };
          }
          if (actionType === 'deliverable_submitted' && agr.provider_id !== currentActor.id) {
            return { data: null, error: { message: 'Unauthorized: only the service provider can record deliverable_submitted.' } };
          }
        }
        const ms = args.p_milestone_id
          ? tableData.milestones.find((m) => m.id === args.p_milestone_id && m.agreement_id === agr.id)
          : undefined;
        if (args.p_milestone_id && !ms) {
          return { data: null, error: { message: 'Milestone does not belong to this agreement.' } };
        }
        if (actionType === 'escrow_funded') {
          const amt = Number(args.p_amount_usd ?? 0);
          if (amt <= 0 || amt > Number(agr.total_value)) {
            return { data: null, error: { message: 'Escrow funding amount must be between 0 and total agreement value.' } };
          }
        }
        if (actionType === 'milestone_released') {
          if (!ms) return { data: null, error: { message: 'Milestone ID is required when recording milestone_released.' } };
          if (agr.status === 'disputed' || ms.status === 'disputed') {
            return { data: null, error: { message: 'Cannot release disputed milestone.' } };
          }
          if (ms.status !== 'submitted' && ms.status !== 'approved') {
            return { data: null, error: { message: 'Milestone must be submitted or approved before recording payment release.' } };
          }
          if (String(args.p_tapeout_eval_output ?? '').toLowerCase() !== '0x01') {
            return { data: null, error: { message: 'TapeOut policy verification output must authorize release (0x01).' } };
          }
          if (Math.max(0, Number(agr.escrow_funded) - Number(agr.escrow_released)) < Number(ms.amount)) {
            return { data: null, error: { message: 'Insufficient funded escrow recorded for this milestone release.' } };
          }
        }
        const recId = `onchain-${idSeq++}`;
        tableData.onchain_records.push({
          id: recId,
          agreement_id: agr.id,
          milestone_id: args.p_milestone_id ?? null,
          recorded_by: currentActor.id,
          chain_id: Number(args.p_chain_id ?? 1952),
          contract_address: args.p_contract_address,
          tx_hash: args.p_tx_hash,
          action_type: actionType,
          amount_usd: actionType === 'milestone_released' && ms ? Number(ms.amount) : Number(args.p_amount_usd ?? 0),
          amount_okb: String(args.p_amount_okb ?? '0'),
          tapeout_processor: args.p_tapeout_processor ?? null,
          tapeout_circuit_id: args.p_tapeout_circuit_id ?? null,
          tapeout_eval_output: args.p_tapeout_eval_output ?? null,
          explorer_url: String(args.p_explorer_url ?? ''),
          created_at: new Date().toISOString(),
        });
        if (actionType === 'agreement_registered' && agr.status === 'pending_signature') {
          agr.status = 'active';
        } else if (actionType === 'escrow_funded') {
          agr.escrow_funded = Math.max(Number(agr.escrow_funded), Math.min(Number(agr.total_value), Number(args.p_amount_usd)));
          if (agr.project_status === 'awaiting_funding') agr.project_status = 'active';
        } else if (actionType === 'deliverable_submitted' && ms) {
          if (['pending', 'in_progress', 'revision_requested'].includes(String(ms.status))) {
            ms.status = 'submitted';
            ms.revision_note = null;
          }
        } else if (actionType === 'deliverable_approved' && ms) {
          if (ms.status !== 'released' && ms.status !== 'disputed') {
            ms.status = 'approved';
          }
        } else if (actionType === 'milestone_released' && ms) {
          ms.status = 'released';
          ms.released_at = new Date().toISOString();
          const agrMs = tableData.milestones
            .filter((m) => m.agreement_id === agr.id)
            .sort((a, b) => Number(a.milestone_index) - Number(b.milestone_index));
          const nextMs = agrMs.find(
            (m) => Number(m.milestone_index) > Number(ms.milestone_index) && m.status === 'pending'
          );
          if (nextMs) nextMs.status = 'in_progress';
          const totalReleased = agrMs.reduce(
            (sum, m) => (m.status === 'released' ? sum + Number(m.amount) : sum),
            0
          );
          const allRel = agrMs.every((m) => m.status === 'released');
          agr.escrow_released = Math.min(Number(agr.escrow_funded), totalReleased);
          agr.status = allRel ? 'fulfilled' : 'active';
          agr.project_status = allRel ? 'completed' : 'active';
        }
        return { data: { record_id: recId, action_type: actionType }, error: null };
      }

      return { data: null, error: null };
    },
    from(table: string) {
      return makeQueryBuilder(table);
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(objectPath: string, _file: unknown, options: unknown) {
            storageUploads.push({ bucket, path: objectPath, options });
            return { data: { path: objectPath }, error: null };
          },
          async createSignedUrl(objectPath: string, expiresIn: number) {
            return {
              data: {
                signedUrl:
                  seed?.signedUrl ??
                  `https://example.supabase.co/storage/v1/object/sign/${bucket}/${objectPath}?expires=${expiresIn}`,
              },
              error: null,
            };
          },
        };
      },
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    calls,
    authCalls,
    rpcCalls,
    storageUploads,
    tableData,
    setCurrentActor(next: { id: string; email: string; emailConfirmed?: boolean }) {
      Object.assign(currentActor, next);
    },
  };
}

test('SQL schema migration defines all 9 KOVA tables, foreign keys, constraints, and indexes', () => {
  const schemaSql = readMigration('202612030001_kova_schema.sql');
  const requiredTables = [
    'profiles',
    'proposals',
    'proposal_versions',
    'agreements',
    'milestones',
    'deliverable_submissions',
    'disputes',
    'activity_logs',
    'notifications',
  ];

  for (const table of requiredTables) {
    assert.match(
      schemaSql,
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`),
      `Missing table definition for ${table}`
    );
  }

  assert.match(schemaSql, /REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
  assert.match(schemaSql, /REFERENCES public\.proposals\(id\) ON DELETE CASCADE/);
  assert.match(schemaSql, /REFERENCES public\.agreements\(id\) ON DELETE CASCADE/);
  assert.match(schemaSql, /REFERENCES public\.milestones\(id\) ON DELETE CASCADE/);
  assert.match(schemaSql, /proposals_at_least_one_party/);
  assert.match(schemaSql, /proposals_distinct_parties/);
  assert.match(schemaSql, /CREATE TRIGGER on_auth_user_created/);
  assert.match(schemaSql, /CREATE INDEX IF NOT EXISTS idx_notifications_user_unread/);
});

test('SQL RLS migration enables row-level security and participant policies on all 9 tables', () => {
  const rlsSql = readMigration('202612030002_kova_rls.sql');
  const tables = [
    'profiles',
    'proposals',
    'proposal_versions',
    'agreements',
    'milestones',
    'deliverable_submissions',
    'disputes',
    'activity_logs',
    'notifications',
  ];

  for (const table of tables) {
    assert.match(
      rlsSql,
      new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`),
      `RLS not enabled on ${table}`
    );
  }

  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.current_user_email\(\)/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.is_proposal_participant\(/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.is_agreement_participant\(/);
  assert.match(rlsSql, /SECURITY DEFINER/);
  assert.match(rlsSql, /CREATE POLICY "proposals_select_participants"/);
  assert.match(rlsSql, /CREATE POLICY "agreements_select_participants"/);
  assert.match(rlsSql, /CREATE POLICY "notifications_select_own"/);

  const grantsSql = readMigration('202612030004_kova_grants.sql');
  for (const table of tables) {
    assert.match(
      grantsSql,
      new RegExp(`GRANT .* ON public\\.${table} TO authenticated;`),
      `Missing authenticated GRANT on ${table}`
    );
  }
  assert.match(grantsSql, /GRANT EXECUTE ON FUNCTION public\.current_user_email\(\) TO authenticated;/);
});

test('SQL storage migration creates private avatar and deliverable buckets with UUID-guarded policies', () => {
  const storageSql = readMigration('202612030003_kova_storage.sql');
  assert.match(storageSql, /'profile-avatars',\s*'profile-avatars',\s*false,/);
  assert.match(storageSql, /'project-deliverables',\s*'project-deliverables',\s*false,/);
  assert.match(storageSql, /CREATE POLICY "avatars_insert_own"/);
  assert.match(storageSql, /CREATE POLICY "deliverables_bucket_select_participants"/);
  assert.match(storageSql, /\^\[0-9a-fA-F-\]\{36\}\$/);
});

test('sanitizeStorageFileName strips path traversal and unsafe characters', async () => {
  assert.equal(sanitizeStorageFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeStorageFileName('final release (v1).zip'), 'final_release__v1_.zip');
  const hash = await computeFileSha256Hex('kova-proof-artifact');
  assert.match(hash, /^sha256:[0-9a-f]{12,32}$/);
});

test('kovaService auth methods wire Supabase email, Google OAuth, verification, and password reset', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  await svc.signInWithEmail(' claire@kova.dev ', 'secret123');
  await svc.signUpWithEmail({
    email: 'elena@vancesystems.io',
    password: 'password123',
    fullName: 'Elena Vance',
    defaultRole: 'provider',
  });
  await svc.signInWithGoogle();
  await svc.resendVerificationEmail('elena@vancesystems.io');
  await svc.requestPasswordReset('elena@vancesystems.io');
  await svc.updateUserPassword('new-strong-password');
  await svc.signOut();

  assert.deepEqual(
    mock.authCalls.map((c) => c.method),
    [
      'signInWithPassword',
      'signUp',
      'signInWithOAuth',
      'resend',
      'resetPasswordForEmail',
      'updateUser',
      'signOut',
    ]
  );
  assert.deepEqual(mock.authCalls[0].args, {
    email: 'claire@kova.dev',
    password: 'secret123',
  });
});

test('kovaService creates profile on first sign-in and validates avatar/deliverable uploads', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  const authUser = {
    id: 'user-uuid-1111',
    email: 'claire@northstar.co',
    email_confirmed_at: '2026-12-03T09:00:00Z',
    user_metadata: {
      full_name: 'Claire Bennett',
      default_role: 'client',
    },
  } as unknown as User;

  const profile = await svc.fetchOrCreateProfile(authUser);
  assert.equal(profile.id, 'user-uuid-1111');
  assert.equal(profile.fullName, 'Claire Bennett');
  assert.equal(profile.verificationStatus, 'Verified Supabase Account');

  const badAvatar = new File(['abc'], 'script.svg', { type: 'image/svg+xml' });
  await assert.rejects(() => svc.uploadProfileAvatar(authUser.id, badAvatar), /PNG, JPEG, or WebP/);

  const goodAvatar = new File(['pngdata'], '../avatar photo.png', { type: 'image/png' });
  const uploadedAvatar = await svc.uploadProfileAvatar(authUser.id, goodAvatar);
  assert.match(uploadedAvatar.avatarPath, /^user-uuid-1111\/\d+_avatar_photo\.png$/);
  assert.ok(uploadedAvatar.avatarUrl?.includes('profile-avatars'));

  const deliverable = new File(['zipdata'], 'release-v1.zip', { type: 'application/zip' });
  const delivPath = await svc.uploadDeliverableFile('agr-1', 'ms-1', deliverable);
  assert.match(delivPath, /^agr-1\/ms-1\/\d+_release-v1\.zip$/);
  const signedDeliv = await svc.getDeliverableSignedUrl(delivPath);
  assert.ok(signedDeliv.includes('project-deliverables'));
});

test('kovaService proposal -> counteroffer -> acceptance -> delivery -> release -> dispute lifecycle', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  const clientProfile: UserProfile = {
    id: 'user-client-1',
    fullName: 'Claire Bennett',
    organization: 'Northstar Ops',
    title: 'VP Product',
    email: 'claire@northstar.co',
    location: 'New York',
    timezone: 'EST',
    defaultRole: 'client',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };

  const providerProfile: UserProfile = {
    id: 'user-provider-2',
    fullName: 'Elena Vance',
    organization: 'Vance Studio',
    title: 'Principal Engineer',
    email: 'elena@vance.io',
    location: 'London',
    timezone: 'GMT',
    defaultRole: 'provider',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };
  mock.tableData.profiles.push(
    { id: clientProfile.id, full_name: clientProfile.fullName, email: clientProfile.email },
    { id: providerProfile.id, full_name: providerProfile.fullName, email: providerProfile.email }
  );

  // Provider initiates proposal with unregistered client email -> client_id stays null (does not equal provider_id)
  const unregisteredResult = await svc.createProposalRecord({
    actorProfile: providerProfile,
    actorRole: 'provider',
    input: {
      title: 'Audit Onboarding Flow',
      counterpartyName: 'New Client',
      counterpartyOrg: 'Acme Corp',
      counterpartyEmail: 'newclient@acme.test',
      category: 'Security & Compliance',
      scopeSummary: 'Full security audit of onboarding endpoints and authorization boundaries.',
      targetEndDate: '2027-03-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        {
          title: 'Threat Model',
          deliverableSummary: 'Signed architecture report',
          acceptanceCriteria: 'All endpoints documented',
          amount: 4000,
          dueDate: '2027-02-01',
        },
      ],
    },
  });
  const unregRow = mock.tableData.proposals.find((p) => p.id === unregisteredResult.id);
  assert.equal(unregRow?.client_id, null);
  assert.equal(unregRow?.provider_id, providerProfile.id);
  assert.equal(unregisteredResult.invitation?.recipientExists, false);
  assert.match(unregisteredResult.invitation?.registrationLink ?? '', /\/register\?invite=/);

  // Client creates proposal targeting registered provider
  const propResult = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    input: {
      title: 'Checkout Architecture',
      counterpartyName: 'Elena Vance',
      counterpartyOrg: 'Vance Studio',
      counterpartyEmail: 'elena@vance.io',
      category: 'Backend Architecture',
      scopeSummary: 'Design and implement multi-currency checkout workflow with tests.',
      targetEndDate: '2027-04-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        {
          title: 'Core API',
          deliverableSummary: 'Checkout API endpoints',
          acceptanceCriteria: 'Passing integration tests',
          amount: 5000,
          dueDate: '2027-02-15',
        },
        {
          title: 'Production Hardening',
          deliverableSummary: 'Load test report',
          acceptanceCriteria: 'Zero failed assertions',
          amount: 3000,
          dueDate: '2027-04-01',
        },
      ],
    },
  });

  let workspace = await svc.fetchWorkspaceData(clientProfile.id);
  const createdProposal = workspace.proposals.find((p) => p.id === propResult.id);
  assert.ok(createdProposal);
  assert.equal(createdProposal.totalBudget, 8000);
  assert.equal(createdProposal.provider.id, providerProfile.id);
  assert.equal(propResult.invitation?.recipientExists, true);

  const agreementId = await svc.acceptProposalRecord({
    proposal: createdProposal,
    actorProfile: providerProfile,
  });
  workspace = await svc.fetchWorkspaceData(clientProfile.id);
  const project = workspace.projects.find((p) => p.id === agreementId);
  assert.ok(project);
  assert.equal(project.milestones.length, 2);
  assert.equal(project.milestones[0].status, 'in_progress');
  assert.equal(project.milestones[1].status, 'pending');

  await svc.submitMilestoneDeliveryRecord({
    project,
    milestone: project.milestones[0],
    actorProfile: providerProfile,
    artifactReference: 'repo://vance/checkout#v1.0',
    summaryNotes: 'API endpoints implemented and verified.',
    storageObjectPath: `${agreementId}/${project.milestones[0].id}/report.pdf`,
    verificationHash: 'sha256:abc123def456',
  });

  workspace = await svc.fetchWorkspaceData(clientProfile.id);
  const updatedProject = workspace.projects.find((p) => p.id === agreementId)!;
  assert.equal(updatedProject.milestones[0].status, 'submitted');
  assert.equal(
    updatedProject.milestones[0].submission?.storageObjectPath,
    `${agreementId}/${project.milestones[0].id}/report.pdf`
  );

  // Invalid payment attempts must fail before escrow funding or with wrong role
  await assert.rejects(
    () =>
      svc.approveMilestoneReleaseRecord({
        project: updatedProject,
        milestone: updatedProject.milestones[0],
        actorProfile: providerProfile,
      }),
    /Unauthorized.*client/i
  );
  await assert.rejects(
    () =>
      svc.approveMilestoneReleaseRecord({
        project: updatedProject,
        milestone: updatedProject.milestones[0],
        actorProfile: clientProfile,
      }),
    /Insufficient funded escrow/i
  );

  // Fund escrow before releasing Milestone 1
  await svc.recordOnchainTransaction({
    agreementId,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'22'.repeat(32)}`,
    actionType: 'escrow_funded',
    amountUsd: 8000,
    amountOkb: '0.8000 OKB',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'22'.repeat(32)}`,
  });

  workspace = await svc.fetchWorkspaceData(clientProfile.id);
  const fundedProject = workspace.projects.find((p) => p.id === agreementId)!;

  await svc.approveMilestoneReleaseRecord({
    project: fundedProject,
    milestone: fundedProject.milestones[0],
    actorProfile: clientProfile,
  });

  workspace = await svc.fetchWorkspaceData(clientProfile.id);
  const afterRelease = workspace.projects.find((p) => p.id === agreementId)!;
  assert.equal(afterRelease.milestones[0].status, 'released');
  assert.equal(afterRelease.milestones[1].status, 'in_progress');
  assert.equal(afterRelease.escrowReleased, 5000);

  // Verify on-chain X Layer + TAP-02 synchronization across Milestone 2
  const m2 = afterRelease.milestones[1];
  await svc.recordOnchainTransaction({
    agreementId,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'11'.repeat(32)}`,
    actionType: 'agreement_registered',
    amountUsd: 8000,
    amountOkb: '0.8000 OKB',
    tapeoutProcessor: '0x9746d5c20abd79f744756b988895abd2ce27eef8',
    tapeoutCircuitId: 1,
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'11'.repeat(32)}`,
  });

  await svc.recordOnchainTransaction({
    agreementId,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'22'.repeat(32)}`,
    actionType: 'escrow_funded',
    amountUsd: 8000,
    amountOkb: '0.8000 OKB',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'22'.repeat(32)}`,
  });

  await svc.recordOnchainTransaction({
    agreementId,
    milestoneId: m2.id,
    recordedBy: providerProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'33'.repeat(32)}`,
    actionType: 'deliverable_submitted',
    amountUsd: 0,
    amountOkb: '0',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'33'.repeat(32)}`,
  });

  await svc.recordOnchainTransaction({
    agreementId,
    milestoneId: m2.id,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'44'.repeat(32)}`,
    actionType: 'deliverable_approved',
    amountUsd: 0,
    amountOkb: '0',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'44'.repeat(32)}`,
  });

  await svc.recordOnchainTransaction({
    agreementId,
    milestoneId: m2.id,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'55'.repeat(32)}`,
    actionType: 'milestone_released',
    amountUsd: 3000,
    amountOkb: '0.3000 OKB',
    tapeoutProcessor: '0x9746d5c20abd79f744756b988895abd2ce27eef8',
    tapeoutCircuitId: 1,
    tapeoutEvalOutput: '0x01',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'55'.repeat(32)}`,
  });

  const syncedWorkspace = await svc.fetchWorkspaceData(providerProfile.id);
  const syncedProj = syncedWorkspace.projects.find((p) => p.id === agreementId)!;
  const syncedAgr = syncedWorkspace.agreements.find((a) => a.id === agreementId)!;
  assert.equal(syncedProj.escrowFunded, 8000);
  assert.equal(syncedProj.escrowReleased, 8000);
  assert.equal(syncedProj.status, 'completed');
  assert.equal(syncedProj.milestones[1].status, 'released');
  assert.equal(syncedProj.milestones[1].tapeoutEvalOutput, '0x01');
  assert.equal(syncedProj.milestones[1].onchainReleasedTxHash, `0x${'55'.repeat(32)}`);
  assert.equal(syncedAgr.status, 'fulfilled');
  assert.equal(syncedAgr.xlayerRegistryState, 'anchored_testnet');
  assert.equal(syncedAgr.tapeoutPolicyState, 'verified_tap02');
  assert.ok(
    syncedWorkspace.transactions.some(
      (tx) => tx.txHash === `0x${'55'.repeat(32)}` && tx.tapeoutEvalOutput === '0x01'
    )
  );
});

test('SQL invitation migration provisions proposal_invitations, duplicate prevention, RLS, and verified claim RPCs', () => {
  const invSql = readMigration('202612050001_kova_invitations.sql');
  assert.match(invSql, /CREATE TABLE IF NOT EXISTS public\.proposal_invitations/);
  assert.match(invSql, /idx_proposal_invitations_unique_pair/);
  assert.match(invSql, /ALTER TABLE public\.proposal_invitations ENABLE ROW LEVEL SECURITY/);
  assert.match(invSql, /CREATE OR REPLACE FUNCTION public\.create_proposal_invitation\(/);
  assert.match(invSql, /CREATE OR REPLACE FUNCTION public\.lookup_invitation_preview\(/);
  assert.match(invSql, /CREATE OR REPLACE FUNCTION public\.claim_pending_proposal_invitations\(/);
  assert.match(invSql, /REVOKE ALL ON public\.proposal_invitations FROM PUBLIC, anon/);
  assert.match(invSql, /GRANT EXECUTE ON FUNCTION public\.create_proposal_invitation\(/);
  assert.match(invSql, /GRANT EXECUTE ON FUNCTION public\.lookup_invitation_preview\(/);
});

test('invitation flow: existing user notification, new provider signup + verification + claim, counteroffer/accept/decline, and duplicate/unauthorized guards', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  const clientProfile: UserProfile = {
    id: 'user-client-1',
    fullName: 'Claire Bennett',
    organization: 'Northstar Ops',
    title: 'VP Product',
    email: 'claire@northstar.co',
    location: 'New York',
    timezone: 'EST',
    defaultRole: 'client',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };
  const existingProvider: UserProfile = {
    id: 'user-provider-existing',
    fullName: 'Elena Vance',
    organization: 'Vance Studio',
    title: 'Principal Engineer',
    email: 'elena@vance.io',
    location: 'London',
    timezone: 'GMT',
    defaultRole: 'provider',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };
  mock.tableData.profiles.push(
    { id: clientProfile.id, full_name: clientProfile.fullName, organization: clientProfile.organization, email: clientProfile.email },
    { id: existingProvider.id, full_name: existingProvider.fullName, organization: existingProvider.organization, email: existingProvider.email }
  );

  // 1. Existing user invitation -> in-app notification + duplicate protection
  const existingProp = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    input: {
      title: 'Treasury API Refactor',
      counterpartyName: 'Elena Vance',
      counterpartyOrg: 'Vance Studio',
      counterpartyEmail: 'elena@vance.io',
      category: 'Backend Architecture',
      scopeSummary: 'Refactor settlement ledger endpoints with full verification coverage.',
      targetEndDate: '2027-05-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        { title: 'API Spec', deliverableSummary: 'OpenAPI spec', acceptanceCriteria: 'Approved', amount: 3000, dueDate: '2027-03-01' },
      ],
    },
  });
  assert.equal(existingProp.invitation?.recipientExists, true);
  assert.equal(existingProp.invitation?.registrationLink, undefined);
  assert.ok(
    mock.tableData.notifications.some(
      (n) => n.user_id === existingProvider.id && String(n.target_path).includes(existingProp.id)
    )
  );

  // Duplicate invitation on same proposal or duplicate active title+email rejected
  await assert.rejects(
    () =>
      svc.issueProposalInvitation({
        proposalId: existingProp.id,
        proposalTitle: 'Treasury API Refactor',
        referenceCode: 'KOVA-PRP-1',
        totalBudget: 3000,
        inviteeEmail: 'elena@vance.io',
        inviteeRole: 'provider',
        actorProfile: clientProfile,
      }),
    /Duplicate invitation/
  );
  await assert.rejects(
    () =>
      svc.createProposalRecord({
        actorProfile: clientProfile,
        actorRole: 'client',
        input: {
          title: 'Treasury API Refactor',
          counterpartyName: 'Elena Vance',
          counterpartyOrg: 'Vance Studio',
          counterpartyEmail: 'elena@vance.io',
          category: 'Backend Architecture',
          scopeSummary: 'Duplicate active proposal for same recipient.',
          targetEndDate: '2027-05-01',
          revisionPeriodDays: 5,
          disputeWindowDays: 7,
          milestones: [
            { title: 'API Spec', deliverableSummary: 'OpenAPI spec', acceptanceCriteria: 'Approved', amount: 3000, dueDate: '2027-03-01' },
          ],
        },
      }),
    /Duplicate invitation prevented/
  );

  // Existing provider submits counteroffer then declines
  let wsExisting = await svc.fetchWorkspaceData(existingProvider.id);
  const existingPropObj = wsExisting.proposals.find((p) => p.id === existingProp.id)!;
  assert.equal(existingPropObj.invitation?.status, 'pending');

  await svc.submitCounterofferRecord({
    proposal: existingPropObj,
    actorProfile: existingProvider,
    actorRole: 'provider',
    nextMilestones: [{ ...existingPropObj.milestones[0], amount: 3500 }],
    nextTargetEndDate: '2027-05-10',
    rationale: 'Expanded load test scope requires additional sprint.',
    diffs: [{ field: 'Total Agreement Value', previousValue: '$3,000', nextValue: '$3,500' }],
  });
  wsExisting = await svc.fetchWorkspaceData(existingProvider.id);
  const counterofferedObj = wsExisting.proposals.find((p) => p.id === existingProp.id)!;
  assert.equal(counterofferedObj.status, 'counteroffered');
  assert.equal(counterofferedObj.totalBudget, 3500);

  await svc.declineProposalRecord({
    proposal: counterofferedObj,
    actorProfile: existingProvider,
    actorRole: 'provider',
    reason: 'Schedule conflict for Q2.',
  });
  wsExisting = await svc.fetchWorkspaceData(existingProvider.id);
  assert.equal(wsExisting.proposals.find((p) => p.id === existingProp.id)?.invitation?.status, 'declined');

  // 2. Newly registered service provider flow
  const newPropRes = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    originUrl: 'http://localhost:3000',
    input: {
      title: 'Zero-Knowledge Settlement Portal',
      counterpartyName: 'Sora Takahashi',
      counterpartyOrg: 'Takahashi Labs',
      counterpartyEmail: 'sora@takahashi.dev',
      category: 'Product & Frontend Engineering',
      scopeSummary: 'Build full client and provider milestone portal with proof uploads.',
      targetEndDate: '2027-06-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        { title: 'UI Architecture', deliverableSummary: 'React workspace', acceptanceCriteria: 'E2E checks pass', amount: 4500, dueDate: '2027-04-15' },
      ],
    },
  });

  assert.equal(newPropRes.invitation?.recipientExists, false);
  const regUrl = new URL(newPropRes.invitation?.registrationLink ?? '');
  const inviteToken = regUrl.searchParams.get('invite')!;
  assert.ok(inviteToken && inviteToken.length >= 32);

  // Preview lookup works with token without exposing full proposal financial table
  const preview = await svc.lookupInvitationPreview(inviteToken);
  assert.equal(preview.found, true);
  assert.equal(preview.status, 'pending');
  assert.equal(preview.inviteeRole, 'provider');
  assert.equal(preview.proposalTitle, 'Zero-Knowledge Settlement Portal');
  assert.equal(preview.maskedEmail, 's***@takahashi.dev');

  // SignUp carries ?invite= token in redirect URL
  await svc.signUpWithEmail({
    email: 'sora@takahashi.dev',
    password: 'StrongPassword123!',
    fullName: 'Sora Takahashi',
    defaultRole: 'provider',
    inviteToken,
  });
  const signUpArgs = mock.authCalls.find((c) => c.method === 'signUp')?.args as {
    options?: { emailRedirectTo?: string };
  };
  assert.ok(signUpArgs?.options?.emailRedirectTo?.includes(inviteToken));

  // Unverified account cannot claim invitation
  const newProviderId = 'user-provider-sora';
  mock.setCurrentActor({ id: newProviderId, email: 'sora@takahashi.dev', emailConfirmed: false });
  const unverifiedClaim = await svc.claimPendingInvitations({
    id: newProviderId,
    email: 'sora@takahashi.dev',
  } as unknown as User, inviteToken);
  assert.equal(unverifiedClaim.requiresVerification, true);
  assert.equal(unverifiedClaim.claimedCount, 0);

  // Mismatched verified email cannot claim Sora's invitation
  mock.setCurrentActor({ id: 'user-intruder', email: 'intruder@evil.test', emailConfirmed: true });
  await assert.rejects(
    () =>
      svc.claimPendingInvitations(
        {
          id: 'user-intruder',
          email: 'intruder@evil.test',
          email_confirmed_at: '2026-12-05T12:00:00Z',
        } as unknown as User,
        inviteToken
      ),
    /different email/
  );

  // Verified Sora claims pending invitation automatically
  mock.setCurrentActor({ id: newProviderId, email: 'sora@takahashi.dev', emailConfirmed: true });
  mock.tableData.profiles.push({
    id: newProviderId,
    full_name: 'Sora Takahashi',
    organization: 'Takahashi Labs',
    email: 'sora@takahashi.dev',
  });
  const claimed = await svc.claimPendingInvitations(
    {
      id: newProviderId,
      email: 'sora@takahashi.dev',
      email_confirmed_at: '2026-12-05T12:00:00Z',
    } as unknown as User,
    inviteToken
  );
  assert.equal(claimed.claimedCount, 1);
  assert.equal(claimed.focusProposalId, newPropRes.id);

  // Newly registered provider reviews and accepts proposal -> agreement active & invitation Accepted
  const soraWs = await svc.fetchWorkspaceData(newProviderId);
  const soraProposal = soraWs.proposals.find((p) => p.id === newPropRes.id)!;
  assert.equal(soraProposal.provider.id, newProviderId);

  const outsiderProfile: UserProfile = {
    ...existingProvider,
    id: 'user-outsider-99',
    email: 'outsider@other.co',
  };
  await assert.rejects(
    () => svc.acceptProposalRecord({ proposal: soraProposal, actorProfile: outsiderProfile }),
    /Unauthorized/
  );

  const agreementId = await svc.acceptProposalRecord({
    proposal: soraProposal,
    actorProfile: {
      ...existingProvider,
      id: newProviderId,
      fullName: 'Sora Takahashi',
      email: 'sora@takahashi.dev',
    },
  });
  assert.ok(agreementId);

  const soraAfterAccept = await svc.fetchWorkspaceData(newProviderId);
  assert.equal(
    soraAfterAccept.proposals.find((p) => p.id === newPropRes.id)?.invitation?.status,
    'accepted'
  );
  assert.ok(soraAfterAccept.projects.some((p) => p.id === agreementId));
});

test('SQL discovery migration adds profile fields, privacy-safe RPCs without PII, and discoverable avatar policy', () => {
  const discoverySql = readMigration('202612050002_kova_provider_discovery.sql');
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS is_discoverable boolean NOT NULL DEFAULT false/);
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT ''/);
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS availability_status text/);
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS hourly_rate numeric\(10, 2\)/);
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS project_rate_min numeric\(10, 2\)/);
  assert.match(discoverySql, /ADD COLUMN IF NOT EXISTS portfolio_items jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(discoverySql, /CREATE OR REPLACE FUNCTION public\.list_discoverable_providers\(\)/);
  assert.match(discoverySql, /CREATE OR REPLACE FUNCTION public\.get_discoverable_provider_profile\(/);
  assert.match(discoverySql, /pr\.is_discoverable = true/);
  assert.match(discoverySql, /REVOKE ALL ON FUNCTION public\.list_discoverable_providers\(\) FROM PUBLIC, anon/);
  assert.match(discoverySql, /GRANT EXECUTE ON FUNCTION public\.list_discoverable_providers\(\) TO authenticated/);
  // Verify private PII fields are never projected inside discovery RPC payloads
  assert.doesNotMatch(discoverySql, /'email',\s*pr\.email/);
  assert.doesNotMatch(discoverySql, /wallet_address/);
});

test('provider discovery flow: visibility control, PII exclusion, verified work history, and direct proposal submission', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  const clientProfile: UserProfile = {
    id: 'user-client-1',
    fullName: 'Claire Bennett',
    organization: 'Northstar Ops',
    title: 'VP Product',
    email: 'claire@northstar.co',
    location: 'New York, United States',
    country: 'United States',
    timezone: 'EST',
    defaultRole: 'client',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };

  mock.tableData.profiles.push(
    {
      id: clientProfile.id,
      full_name: clientProfile.fullName,
      organization: clientProfile.organization,
      email: clientProfile.email,
      is_discoverable: false,
    },
    {
      id: 'user-provider-henrik',
      full_name: 'Henrik Lindqvist',
      organization: 'Kestrel Digital Practice',
      title: 'Principal Product Engineer',
      email: 'private-henrik@kestrel.secret',
      country: 'Sweden',
      location: 'Stockholm, Sweden',
      timezone: 'Europe/Stockholm',
      bio: 'Builds treasury interfaces and accessible financial dashboards.',
      specialties: ['React & TypeScript', 'Treasury UI'],
      is_discoverable: false,
      availability_status: 'available',
      hourly_rate: 175,
      project_rate_min: 6500,
      rate_currency: 'USD',
      portfolio_items: [],
    }
  );

  mock.tableData.agreements.push({
    id: 'agr-completed-1',
    agreement_code: 'KOVA-AGR-901',
    title: 'Quarterly LP Data Room',
    category: 'Financial Operations',
    client_id: clientProfile.id,
    provider_id: 'user-provider-henrik',
    status: 'fulfilled',
    project_status: 'completed',
    total_value: 9500,
    effective_date: '2026-09-18',
    target_end_date: '2026-10-30',
  });
  mock.tableData.milestones.push({ id: 'm-comp-1', agreement_id: 'agr-completed-1' });

  // Hidden profile does not appear in discovery list
  let listed = await svc.fetchDiscoverableProviders();
  assert.equal(listed.length, 0);

  // Provider toggles discovery visibility on, adds skills and portfolio (unsafe javascript: URL gets sanitized)
  const updatedProvider = await svc.updateProfileRecord('user-provider-henrik', {
    isDiscoverable: true,
    availabilityStatus: 'limited',
    hourlyRate: 185,
    portfolioItems: [
      {
        id: 'pf-1',
        title: 'Treasury Cashflow Matrix',
        summary: 'Deterministic reconciliation dashboard.',
        deliverableType: 'Frontend',
        year: '2026',
        externalUrl: 'https://kestrel.example/work',
      },
      {
        id: 'pf-unsafe',
        title: 'XSS Attempt',
        summary: 'Should strip javascript protocol.',
        deliverableType: 'Frontend',
        year: '2026',
        externalUrl: 'javascript:alert(1)',
      },
    ],
  });
  assert.equal(updatedProvider.isDiscoverable, true);
  assert.equal(updatedProvider.portfolioItems?.[1]?.externalUrl, undefined);

  listed = await svc.fetchDiscoverableProviders();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].fullName, 'Henrik Lindqvist');
  assert.equal(listed[0].completedProjectsCount, 1);
  assert.equal(listed[0].completedValueTotal, 9500);
  assert.equal(listed[0].verifiedWorkHistory[0].agreementCode, 'KOVA-AGR-901');
  // Strict PII boundary: email must never be exposed on discovery objects
  assert.equal('email' in (listed[0] as unknown as Record<string, unknown>), false);
  assert.equal(JSON.stringify(listed[0]).includes('private-henrik@kestrel.secret'), false);

  const singleProfile = await svc.fetchProviderDiscoveryProfile('user-provider-henrik');
  assert.ok(singleProfile);
  assert.equal(singleProfile.hourlyRate, 185);
  assert.equal(singleProfile.availabilityStatus, 'limited');

  // Self-proposal blocked
  await assert.rejects(
    () =>
      svc.createProposalRecord({
        actorProfile: clientProfile,
        actorRole: 'client',
        input: {
          title: 'Self Hire Attempt',
          counterpartyName: clientProfile.fullName,
          counterpartyOrg: clientProfile.organization,
          targetProviderId: clientProfile.id,
          category: 'Design Systems',
          scopeSummary: 'Attempt to send proposal to self.',
          targetEndDate: '2027-02-01',
          revisionPeriodDays: 5,
          disputeWindowDays: 7,
          milestones: [
            { title: 'M1', deliverableSummary: 'Work', acceptanceCriteria: 'Done', amount: 1000, dueDate: '2027-01-15' },
          ],
        },
      }),
    /own account/i
  );

  // Client initiates direct proposal from Henrik's profile without needing email
  const directProp = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    input: {
      title: 'Treasury Reporting V2',
      counterpartyName: singleProfile.fullName,
      counterpartyOrg: singleProfile.organization,
      targetProviderId: singleProfile.id,
      category: 'Product & Frontend Engineering',
      scopeSummary: 'Build multi-entity variance dashboard from discovery profile.',
      targetEndDate: '2027-03-15',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        {
          title: 'Architecture & UI Spec',
          deliverableSummary: 'Component layout and ledger schema',
          acceptanceCriteria: 'Approved by client ops lead',
          amount: 4500,
          dueDate: '2027-02-15',
        },
      ],
    },
  });

  const propRow = mock.tableData.proposals.find((p) => p.id === directProp.id);
  assert.equal(propRow?.provider_id, 'user-provider-henrik');
  assert.equal(propRow?.client_id, clientProfile.id);
  assert.equal(propRow?.counterparty_email, null);
  assert.ok(
    mock.tableData.notifications.some(
      (n) => n.user_id === 'user-provider-henrik' && String(n.target_path).includes(directProp.id)
    )
  );

  // Duplicate direct proposal with same title for same provider blocked
  await assert.rejects(
    () =>
      svc.createProposalRecord({
        actorProfile: clientProfile,
        actorRole: 'client',
        input: {
          title: 'Treasury Reporting V2',
          counterpartyName: singleProfile.fullName,
          counterpartyOrg: singleProfile.organization,
          targetProviderId: singleProfile.id,
          category: 'Product & Frontend Engineering',
          scopeSummary: 'Duplicate proposal for the same discovered provider.',
          targetEndDate: '2027-03-15',
          revisionPeriodDays: 5,
          disputeWindowDays: 7,
          milestones: [
            { title: 'M1', deliverableSummary: 'Spec', acceptanceCriteria: 'Done', amount: 4500, dueDate: '2027-02-15' },
          ],
        },
      }),
    /Duplicate proposal prevented/
  );
});

test('security & accounting: turn enforcement, revision cycle, invalid payment rejection, and dispute refund ledger', async () => {
  const mock = createMockSupabase();
  const svc = createKovaService(mock.client);

  const clientProfile: UserProfile = {
    id: 'user-client-sec',
    fullName: 'Claire Bennett',
    organization: 'Northstar Ops',
    title: 'VP Product',
    email: 'claire@northstar.co',
    location: 'New York',
    timezone: 'EST',
    defaultRole: 'client',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };
  const providerProfile: UserProfile = {
    id: 'user-provider-sec',
    fullName: 'Marcus Reid',
    organization: 'Reid Security',
    title: 'Auditor',
    email: 'marcus@reid.sec',
    location: 'Toronto',
    timezone: 'EST',
    defaultRole: 'provider',
    bio: '',
    specialties: [],
    isDiscoverable: true,
    verificationStatus: 'Verified Supabase Account',
  };
  mock.tableData.profiles.push(
    { id: clientProfile.id, full_name: clientProfile.fullName, organization: clientProfile.organization, email: clientProfile.email, is_discoverable: false },
    { id: providerProfile.id, full_name: providerProfile.fullName, organization: providerProfile.organization, email: providerProfile.email, is_discoverable: true }
  );

  // Client issues proposal -> awaiting provider response
  const created = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    input: {
      title: 'Protocol Security Review',
      counterpartyName: providerProfile.fullName,
      counterpartyOrg: providerProfile.organization,
      targetProviderId: providerProfile.id,
      category: 'Security & Compliance',
      scopeSummary: 'Comprehensive security verification and remediation review.',
      targetEndDate: '2027-04-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        { title: 'Threat Analysis', deliverableSummary: 'Findings PDF', acceptanceCriteria: 'Signed review', amount: 2000, dueDate: '2027-02-15' },
        { title: 'Retest Signoff', deliverableSummary: 'Final verification', acceptanceCriteria: 'Zero criticals', amount: 2000, dueDate: '2027-04-01' },
      ],
    },
  });

  let clientWs = await svc.fetchWorkspaceData(clientProfile.id);
  const propV1 = clientWs.proposals.find((p) => p.id === created.id)!;

  // Client CANNOT self-accept or counteroffer out of turn while awaiting provider
  await assert.rejects(
    () => svc.acceptProposalRecord({ proposal: propV1, actorProfile: clientProfile, actorRole: 'client' }),
    /Awaiting provider response/i
  );
  await assert.rejects(
    () =>
      svc.submitCounterofferRecord({
        proposal: propV1,
        actorProfile: clientProfile,
        actorRole: 'client',
        nextMilestones: propV1.milestones,
        nextTargetEndDate: propV1.targetEndDate,
        rationale: 'Trying to modify before counterparty responds.',
        diffs: [],
      }),
    /Awaiting provider response/i
  );

  // Provider submits counteroffer -> now awaiting client response
  const providerWs = await svc.fetchWorkspaceData(providerProfile.id);
  const propForProvider = providerWs.proposals.find((p) => p.id === created.id)!;
  await svc.submitCounterofferRecord({
    proposal: propForProvider,
    actorProfile: providerProfile,
    actorRole: 'provider',
    nextMilestones: [
      { ...propForProvider.milestones[0], amount: 2500 },
      propForProvider.milestones[1],
    ],
    nextTargetEndDate: propForProvider.targetEndDate,
    rationale: 'Expanded fuzzing suite for Milestone 1.',
    diffs: [{ field: 'Total Agreement Value', previousValue: '$4,000', nextValue: '$4,500' }],
  });

  // Provider CANNOT self-accept their own counteroffer
  const propAfterCounter = (await svc.fetchWorkspaceData(providerProfile.id)).proposals.find(
    (p) => p.id === created.id
  )!;
  await assert.rejects(
    () =>
      svc.acceptProposalRecord({
        proposal: propAfterCounter,
        actorProfile: providerProfile,
        actorRole: 'provider',
      }),
    /Awaiting client response/i
  );

  // Client accepts counteroffer -> activates agreement
  clientWs = await svc.fetchWorkspaceData(clientProfile.id);
  const agreementId = await svc.acceptProposalRecord({
    proposal: clientWs.proposals.find((p) => p.id === created.id)!,
    actorProfile: clientProfile,
    actorRole: 'client',
  });

  // Fund partial escrow ($2,500 only covers M1)
  await svc.recordOnchainTransaction({
    agreementId,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'77'.repeat(32)}`,
    actionType: 'escrow_funded',
    amountUsd: 2500,
    amountOkb: '0.2500 OKB',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'77'.repeat(32)}`,
  });

  // Unauthorized client cannot submit deliverable
  let proj = (await svc.fetchWorkspaceData(providerProfile.id)).projects.find((p) => p.id === agreementId)!;
  await assert.rejects(
    () =>
      svc.submitMilestoneDeliveryRecord({
        project: proj,
        milestone: proj.milestones[0],
        actorProfile: clientProfile,
        artifactReference: 'https://evil.example/fake',
        summaryNotes: 'Impersonating provider.',
        verificationHash: 'sha256:0000',
      }),
    /Unauthorized.*provider/i
  );

  // Provider submits M1 -> Client requests revision -> Provider resubmits -> Client approves & releases M1
  await svc.submitMilestoneDeliveryRecord({
    project: proj,
    milestone: proj.milestones[0],
    actorProfile: providerProfile,
    artifactReference: 'repo://reid/findings-v1.pdf',
    summaryNotes: 'Initial threat report.',
    verificationHash: 'sha256:111111111111',
  });
  proj = (await svc.fetchWorkspaceData(clientProfile.id)).projects.find((p) => p.id === agreementId)!;
  await svc.requestMilestoneRevisionRecord({
    project: proj,
    milestone: proj.milestones[0],
    actorProfile: clientProfile,
    note: 'Please include invariant property checklist in section 4.',
  });
  proj = (await svc.fetchWorkspaceData(providerProfile.id)).projects.find((p) => p.id === agreementId)!;
  assert.equal(proj.milestones[0].status, 'revision_requested');

  await svc.submitMilestoneDeliveryRecord({
    project: proj,
    milestone: proj.milestones[0],
    actorProfile: providerProfile,
    artifactReference: 'repo://reid/findings-v2.pdf',
    summaryNotes: 'Updated with invariant checklist.',
    verificationHash: 'sha256:222222222222',
  });
  proj = (await svc.fetchWorkspaceData(clientProfile.id)).projects.find((p) => p.id === agreementId)!;
  await svc.approveMilestoneReleaseRecord({
    project: proj,
    milestone: proj.milestones[0],
    actorProfile: clientProfile,
  });

  // M2 dispute + refund settlement must update ledger as escrow_refund, not milestone_release
  await svc.recordOnchainTransaction({
    agreementId,
    recordedBy: clientProfile.id,
    chainId: 1952,
    contractAddress: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    txHash: `0x${'88'.repeat(32)}`,
    actionType: 'escrow_funded',
    amountUsd: 4500,
    amountOkb: '0.4500 OKB',
    explorerUrl: `https://www.oklink.com/xlayer-test/tx/0x${'88'.repeat(32)}`,
  });
  proj = (await svc.fetchWorkspaceData(clientProfile.id)).projects.find((p) => p.id === agreementId)!;
  await svc.openDisputeRecord({
    project: proj,
    milestone: proj.milestones[1],
    actorProfile: clientProfile,
    actorRole: 'client',
    reasonCategory: 'missed_deadline',
    statement: 'Milestone 2 delivery stalled beyond agreed schedule.',
    evidenceReference: 'clause-6',
  });
  let afterDisputeWs = await svc.fetchWorkspaceData(clientProfile.id);
  const disputedProj = afterDisputeWs.projects.find((p) => p.id === agreementId)!;
  const openDsp = afterDisputeWs.disputes.find((d) => d.projectId === agreementId)!;

  await assert.rejects(
    () =>
      svc.approveMilestoneReleaseRecord({
        project: disputedProj,
        milestone: disputedProj.milestones[1],
        actorProfile: clientProfile,
      }),
    /active dispute/i
  );

  await svc.resolveDisputeRecord({
    dispute: openDsp,
    outcome: 'resolved_refund',
    resolutionSummary: 'Refunded remaining Milestone 2 allocation to client per mutually agreed cancellation.',
  });

  // Double-resolution rejected
  const resolvedDsp = (await svc.fetchWorkspaceData(clientProfile.id)).disputes.find(
    (d) => d.id === openDsp.id
  )!;
  await assert.rejects(
    () =>
      svc.resolveDisputeRecord({
        dispute: resolvedDsp,
        outcome: 'resolved_release',
        resolutionSummary: 'Attempt duplicate resolution.',
      }),
    /already been resolved/i
  );

  afterDisputeWs = await svc.fetchWorkspaceData(clientProfile.id);
  const refundTx = afterDisputeWs.transactions.find((t) => t.id === `tx-rel-${disputedProj.milestones[1].id}`);
  assert.equal(refundTx?.type, 'escrow_refund');
  assert.equal(refundTx?.amount, 2000);
  const finalProj = afterDisputeWs.projects.find((p) => p.id === agreementId)!;
  assert.equal(finalProj.escrowReleased, 2500);
});

test('SQL security hardening migration (008) revokes direct mutations, protects immutable columns, and defines SECURITY DEFINER RPCs', () => {
  const hardeningSql = readMigration('202612060001_kova_security_hardening.sql');
  for (const tbl of [
    'proposal_invitations',
    'agreements',
    'milestones',
    'deliverable_submissions',
    'disputes',
    'onchain_records',
  ]) {
    assert.match(
      hardeningSql,
      new RegExp(`REVOKE INSERT, UPDATE, DELETE ON public\\.${tbl} FROM authenticated;`)
    );
  }
  assert.match(hardeningSql, /REVOKE UPDATE ON public\.proposals FROM authenticated;/);
  assert.match(hardeningSql, /trg_profiles_protect_immutable/);
  assert.match(hardeningSql, /trg_notifications_protect_immutable/);
  for (const rpcName of [
    'submit_proposal_counteroffer',
    'accept_proposal_agreement',
    'decline_proposal',
    'submit_milestone_deliverable',
    'request_milestone_revision',
    'approve_milestone_release',
    'open_milestone_dispute',
    'resolve_milestone_dispute',
    'record_onchain_transaction',
  ]) {
    assert.match(
      hardeningSql,
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${rpcName}\\(`)
    );
    assert.match(
      hardeningSql,
      new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpcName}\\(.*TO authenticated;`)
    );
  }
});

test('multi-account strictAuth security tests block direct table tampering, role spoofing, invalid payouts, and outsider attacks', async () => {
  const clientActor = { id: 'sec-client', email: 'client@kova.test', emailConfirmed: true };
  const providerActor = { id: 'sec-provider', email: 'provider@kova.test', emailConfirmed: true };
  const outsiderActor = { id: 'sec-outsider', email: 'outsider@kova.test', emailConfirmed: true };

  const mock = createMockSupabase({ currentUser: clientActor, strictAuth: true });
  const svc = createKovaService(mock.client);

  mock.tableData.profiles.push(
    {
      id: clientActor.id,
      full_name: 'Claire Client',
      organization: 'Northstar Ops',
      email: clientActor.email,
      is_discoverable: false,
    },
    {
      id: providerActor.id,
      full_name: 'Elena Provider',
      organization: 'Vance Studio',
      email: providerActor.email,
      is_discoverable: true,
    },
    {
      id: outsiderActor.id,
      full_name: 'Mallory Outsider',
      organization: 'Other Org',
      email: outsiderActor.email,
      is_discoverable: false,
    }
  );

  // Direct email mutation on profiles blocked (prevents invitation email hijacking)
  const { error: emailTamperErr } = await mock.client
    .from('profiles')
    .update({ email: 'victim@kova.test' })
    .eq('id', outsiderActor.id);
  assert.match(String(emailTamperErr?.message), /email is bound to authentication/i);

  // Direct mutation on notifications title/target_path blocked
  const { error: notifTamperErr } = await mock.client
    .from('notifications')
    .update({ title: 'Spoofed' })
    .eq('id', 'n-1');
  assert.match(String(notifTamperErr?.message), /only notification read status/i);

  // Client creates proposal targeting discoverable provider
  const clientProfile: UserProfile = {
    id: clientActor.id,
    fullName: 'Claire Client',
    organization: 'Northstar Ops',
    title: 'VP Product',
    email: clientActor.email,
    location: 'NY',
    timezone: 'EST',
    defaultRole: 'client',
    bio: '',
    specialties: [],
    verificationStatus: 'Verified Supabase Account',
  };
  const propRes = await svc.createProposalRecord({
    actorProfile: clientProfile,
    actorRole: 'client',
    input: {
      title: 'Hardening Verification Contract',
      counterpartyName: 'Elena Provider',
      counterpartyOrg: 'Vance Studio',
      targetProviderId: providerActor.id,
      category: 'Security & Compliance',
      scopeSummary: 'End-to-end hardened contract.',
      targetEndDate: '2027-06-01',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      milestones: [
        {
          title: 'Milestone Alpha',
          deliverableSummary: 'Audit report',
          acceptanceCriteria: 'Signed',
          amount: 5000,
          dueDate: '2027-04-01',
        },
      ],
    },
  });

  // Outsider cannot counteroffer, accept, or decline
  mock.setCurrentActor(outsiderActor);
  const { error: outsiderCounterErr } = await mock.client.rpc('submit_proposal_counteroffer', {
    p_proposal_id: propRes.id,
    p_actor_role: 'provider',
    p_target_end_date: '2027-06-01',
    p_rationale: 'Hijack attempt',
    p_milestones: [{ title: 'Fake', amount: 999999 }],
    p_diffs: [],
  });
  assert.match(String(outsiderCounterErr?.message), /Unauthorized/i);

  // Provider accepts proposal
  mock.setCurrentActor(providerActor);
  const { data: acceptData, error: acceptErr } = await mock.client.rpc('accept_proposal_agreement', {
    p_proposal_id: propRes.id,
    p_actor_role: 'provider',
    p_agreement_code: 'KOVA-AGR-SEC1',
    p_project_code: 'KOVA-PRJ-SEC1',
  });
  assert.equal(acceptErr, null);
  const agreementId = String((acceptData as { agreement_id: string }).agreement_id);
  const milestoneId = String(mock.tableData.milestones.find((m) => m.agreement_id === agreementId)!.id);

  // Direct table tampering on agreements/milestones/onchain_records/disputes must fail (42501)
  const { error: directAgrErr } = await mock.client
    .from('agreements')
    .update({ status: 'fulfilled', project_status: 'completed', escrow_funded: 999999 })
    .eq('id', agreementId);
  assert.equal(directAgrErr?.code, '42501');

  const { error: directMsErr } = await mock.client
    .from('milestones')
    .update({ amount: 999999, status: 'released' })
    .eq('id', milestoneId);
  assert.equal(directMsErr?.code, '42501');

  const { error: directOnchainErr } = await mock.client
    .from('onchain_records')
    .insert({ agreement_id: agreementId, action_type: 'escrow_funded' });
  assert.equal(directOnchainErr?.code, '42501');

  // Client funds escrow legitimately; provider CANNOT forge escrow_funded
  const { error: provFundErr } = await mock.client.rpc('record_onchain_transaction', {
    p_agreement_id: agreementId,
    p_chain_id: 1952,
    p_contract_address: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    p_tx_hash: `0x${'ab'.repeat(32)}`,
    p_action_type: 'escrow_funded',
    p_amount_usd: 5000,
    p_amount_okb: '0.5000 OKB',
  });
  assert.match(String(provFundErr?.message), /only the project client/i);

  mock.setCurrentActor(clientActor);
  const { error: clientFundErr } = await mock.client.rpc('record_onchain_transaction', {
    p_agreement_id: agreementId,
    p_chain_id: 1952,
    p_contract_address: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    p_tx_hash: `0x${'ab'.repeat(32)}`,
    p_action_type: 'escrow_funded',
    p_amount_usd: 5000,
    p_amount_okb: '0.5000 OKB',
  });
  assert.equal(clientFundErr, null);

  // Client CANNOT forge deliverable submission; only provider can
  const { error: clientSubErr } = await mock.client.rpc('submit_milestone_deliverable', {
    p_agreement_id: agreementId,
    p_milestone_id: milestoneId,
    p_artifact_reference: 'repo://spoof',
  });
  assert.match(String(clientSubErr?.message), /only the assigned service provider/i);

  mock.setCurrentActor(providerActor);
  const { error: provSubErr } = await mock.client.rpc('submit_milestone_deliverable', {
    p_agreement_id: agreementId,
    p_milestone_id: milestoneId,
    p_artifact_reference: 'repo://vance/audit-final',
    p_verification_hash: 'sha256:abcdef123456',
  });
  assert.equal(provSubErr, null);

  // Provider CANNOT approve/release milestone payment to themselves
  const { error: provRelErr } = await mock.client.rpc('approve_milestone_release', {
    p_agreement_id: agreementId,
    p_milestone_id: milestoneId,
  });
  assert.match(String(provRelErr?.message), /only the project client/i);

  // Recording milestone_released requires TapeOut eval output === '0x01'
  mock.setCurrentActor(clientActor);
  const { error: badEvalErr } = await mock.client.rpc('record_onchain_transaction', {
    p_agreement_id: agreementId,
    p_milestone_id: milestoneId,
    p_chain_id: 1952,
    p_contract_address: '0x886cadad687d2d65fb190f8834cd7ab6394c3d29',
    p_tx_hash: `0x${'cd'.repeat(32)}`,
    p_action_type: 'milestone_released',
    p_amount_usd: 5000,
    p_amount_okb: '0.5000 OKB',
    p_tapeout_eval_output: '0x00',
  });
  assert.match(String(badEvalErr?.message), /0x01/);

  // Client opens dispute on submitted deliverable
  const { data: dspData, error: dspErr } = await mock.client.rpc('open_milestone_dispute', {
    p_agreement_id: agreementId,
    p_milestone_id: milestoneId,
    p_case_number: 'KOVA-DSP-SEC1',
    p_reason_category: 'deliverable_mismatch',
    p_statement: 'Testing bilateral dispute settlement authorization.',
  });
  assert.equal(dspErr, null);
  const disputeId = String((dspData as { dispute_id: string }).dispute_id);

  // Client CANNOT unilaterally refund themselves once deliverable was submitted
  const { error: unilateralRefundErr } = await mock.client.rpc('resolve_milestone_dispute', {
    p_dispute_id: disputeId,
    p_outcome: 'resolved_refund',
    p_resolution_summary: 'Trying unilateral refund after submission.',
  });
  assert.match(String(unilateralRefundErr?.message), /unilaterally refund/i);

  // Provider CANNOT force full payout release to themselves
  mock.setCurrentActor(providerActor);
  const { error: provForceRelErr } = await mock.client.rpc('resolve_milestone_dispute', {
    p_dispute_id: disputeId,
    p_outcome: 'resolved_release',
    p_resolution_summary: 'Trying to force payout without client.',
  });
  assert.match(String(provForceRelErr?.message), /only the project client/i);

  // Client authorizes split resolution legitimately
  mock.setCurrentActor(clientActor);
  const { error: splitOkErr } = await mock.client.rpc('resolve_milestone_dispute', {
    p_dispute_id: disputeId,
    p_outcome: 'resolved_split',
    p_resolution_summary: 'Mutually settled 50/50 split following audit review.',
  });
  assert.equal(splitOkErr, null);
  const finalAgr = mock.tableData.agreements.find((a) => a.id === agreementId)!;
  assert.equal(finalAgr.escrow_released, 2500);
  assert.equal(finalAgr.status, 'fulfilled');
});

test('SQL migration (009) restores profiles/proposals grants and moves profiles checks into SECURITY DEFINER helpers', () => {
  const schemaSql = readMigration('202612030001_kova_schema.sql');
  assert.match(schemaSql, /DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public\.profiles;/);
  assert.match(schemaSql, /DROP TRIGGER IF EXISTS trg_proposals_updated_at ON public\.proposals;/);

  const fixSql = readMigration('202612070001_kova_profiles_grants_and_proposal_fix.sql');
  assert.match(fixSql, /GRANT USAGE ON SCHEMA public TO anon, authenticated;/);
  assert.match(fixSql, /GRANT SELECT, INSERT, UPDATE ON public\.profiles TO authenticated;/);
  assert.match(fixSql, /GRANT SELECT, INSERT, DELETE ON public\.proposals TO authenticated;/);
  assert.match(fixSql, /GRANT SELECT, INSERT ON public\.proposal_versions TO authenticated;/);
  assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.can_propose_to_provider\(/);
  assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.is_discoverable_provider\(/);
  assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.is_invited_to_proposal\(/);
  assert.match(fixSql, /GRANT EXECUTE ON FUNCTION public\.can_propose_to_provider\(uuid\) TO authenticated;/);
  assert.match(fixSql, /GRANT EXECUTE ON FUNCTION public\.is_invited_to_proposal\(uuid\) TO authenticated;/);
  assert.match(fixSql, /CREATE POLICY "proposals_select_participants"/);
  assert.match(fixSql, /created_by = auth\.uid\(\)/);
  assert.doesNotMatch(fixSql, /USING\s*\(\s*public\.is_proposal_participant\(id\)/);
  assert.match(fixSql, /public\.can_propose_to_provider\(provider_id\)/);
  assert.match(fixSql, /public\.is_discoverable_provider\(/);
  // Ensure revoked direct writes from 008 remain read-only
  assert.match(fixSql, /GRANT SELECT ON public\.agreements TO authenticated;/);
  assert.doesNotMatch(fixSql, /GRANT .*UPDATE.* ON public\.proposals TO authenticated/);
  assert.doesNotMatch(fixSql, /GRANT .*INSERT.* ON public\.agreements TO authenticated/);
});

test('kovaService wraps PostgREST 42501 permission denied for table profiles into actionable Error instances', async () => {
  const permissionDeniedClient = {
    from() {
      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        update() {
          return builder;
        },
        insert() {
          return builder;
        },
        eq() {
          return builder;
        },
        maybeSingle: async () => ({
          data: null,
          error: {
            code: '42501',
            message: 'permission denied for table profiles',
          },
        }),
        single: async () => ({
          data: null,
          error: {
            code: '42501',
            message: 'permission denied for table profiles',
          },
        }),
        then(resolve: (val: unknown) => void) {
          return Promise.resolve({
            data: null,
            error: {
              code: '42501',
              message: 'permission denied for table profiles',
            },
          }).then(resolve);
        },
      };
      return builder;
    },
    storage: {
      from() {
        return {
          createSignedUrl: async () => ({ data: { signedUrl: undefined }, error: null }),
        };
      },
    },
  } as unknown as SupabaseClient;

  const svc = createKovaService(permissionDeniedClient);

  await assert.rejects(
    () =>
      svc.fetchOrCreateProfile({
        id: 'user-1',
        email: 'client@kova.test',
        email_confirmed_at: '2026-12-06T00:00:00Z',
        user_metadata: {},
      } as unknown as User),
    (err: unknown) =>
      err instanceof Error &&
      /permission denied for table profiles/i.test(err.message) &&
      /202612070001_kova_profiles_grants_and_proposal_fix\.sql/.test(err.message)
  );

  await assert.rejects(
    () => svc.updateProfileRecord('user-1', { fullName: 'Claire Updated' }),
    (err: unknown) =>
      err instanceof Error &&
      /permission denied for table profiles/i.test(err.message) &&
      /202612070001_kova_profiles_grants_and_proposal_fix\.sql/.test(err.message)
  );

  await assert.rejects(
    () =>
      svc.createProposalRecord({
        actorProfile: {
          id: 'user-1',
          fullName: 'Claire Client',
          organization: 'Northstar Ops',
          title: 'Lead',
          email: 'client@kova.test',
          location: 'NYC',
          timezone: 'UTC',
          defaultRole: 'client',
          bio: '',
          specialties: [],
          verificationStatus: 'Verified Supabase Account',
        },
        actorRole: 'client',
        input: {
          title: 'API Milestone',
          counterpartyName: 'Elena Vance',
          counterpartyOrg: 'Vance Studio',
          targetProviderId: 'user-provider-2',
          category: 'Backend Architecture',
          scopeSummary: 'Deliver payment service endpoints.',
          targetEndDate: '2027-04-01',
          revisionPeriodDays: 5,
          disputeWindowDays: 7,
          milestones: [
            {
              title: 'Phase 1',
              deliverableSummary: 'Endpoints',
              acceptanceCriteria: 'Signed',
              amount: 2000,
              dueDate: '2027-03-01',
            },
          ],
        },
      }),
    (err: unknown) =>
      err instanceof Error &&
      /permission denied for table profiles/i.test(err.message) &&
      /202612070001_kova_profiles_grants_and_proposal_fix\.sql/.test(err.message)
  );
});
