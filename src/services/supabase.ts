import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseConfigStatus {
  configured: boolean;
  missingVars: string[];
}

function readViteEnv(
  key: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_ANON_KEY' | 'VITE_SUPABASE_PUBLISHABLE_KEY'
): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return env?.[key];
}

function resolveSupabaseKey(): string | undefined {
  const anon = readViteEnv('VITE_SUPABASE_ANON_KEY')?.trim();
  if (anon) return anon;
  const pub = readViteEnv('VITE_SUPABASE_PUBLISHABLE_KEY')?.trim();
  return pub || undefined;
}

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const url = readViteEnv('VITE_SUPABASE_URL');
  const anonKey = resolveSupabaseKey();
  const missingVars: string[] = [];

  if (!url || !url.trim()) missingVars.push('VITE_SUPABASE_URL');
  if (!anonKey) missingVars.push('VITE_SUPABASE_ANON_KEY');

  return {
    configured: missingVars.length === 0,
    missingVars,
  };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfigStatus().configured;
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }

  if (!cachedClient) {
    const url = readViteEnv('VITE_SUPABASE_URL')!.trim();
    const anonKey = resolveSupabaseKey()!;
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  return cachedClient;
}

export const SUPABASE_BUCKETS = {
  AVATARS: 'profile-avatars',
  DELIVERABLES: 'project-deliverables',
} as const;

export const supabaseArchitectureBlueprint = {
  tables: [
    'profiles',
    'proposals',
    'proposal_versions',
    'agreements',
    'milestones',
    'deliverable_submissions',
    'disputes',
    'activity_logs',
    'notifications',
  ],
  buckets: [SUPABASE_BUCKETS.AVATARS, SUPABASE_BUCKETS.DELIVERABLES],
} as const;
