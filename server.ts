import 'dotenv/config';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface InvitationEmailPayload {
  proposalId: string;
  inviteeEmail: string;
  inviteeRole: 'client' | 'provider';
  proposalTitle: string;
  referenceCode: string;
  totalBudget: number;
  inviteUrl: string;
  inviterName: string;
  inviterOrg?: string;
  expiresAt?: string;
}

export interface ServerDeps {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX_TOKEN_RE = /^[0-9a-f]{32,128}$/i;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validateInviteUrl(rawUrl: string, allowedOrigin?: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.pathname !== '/register') {
      return null;
    }
    const token = parsed.searchParams.get('invite') ?? '';
    if (!HEX_TOKEN_RE.test(token)) {
      return null;
    }
    if (allowedOrigin) {
      const expected = new URL(allowedOrigin);
      if (parsed.origin !== expected.origin) {
        return null;
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createKovaApiRouter(deps: ServerDeps = {}): express.Router {
  const router = express.Router();
  const fetchFn = deps.fetchImpl ?? fetch;
  const env = deps.env ?? process.env;

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true, emailConfigured: Boolean(env.RESEND_API_KEY?.trim()) });
  });

  router.post('/invitations/send', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization ?? '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        res.status(401).json({ error: 'Missing Authorization Bearer token.' });
        return;
      }

      const supabaseUrl = (env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
      const supabaseAnonKey = (
        env.VITE_SUPABASE_ANON_KEY ??
        env.VITE_SUPABASE_PUBLISHABLE_KEY ??
        ''
      ).trim();

      if (!supabaseUrl || !supabaseAnonKey) {
        res.status(503).json({ error: 'Supabase server configuration is unavailable.' });
        return;
      }

      const rawAppUrl = (env.APP_URL ?? '').trim();
      const configuredOrigin =
        rawAppUrl &&
        !rawAppUrl.includes('MY_APP_URL') &&
        (rawAppUrl.startsWith('https://') || rawAppUrl.startsWith('http://'))
          ? rawAppUrl
          : undefined;

      const body = (req.body ?? {}) as Partial<InvitationEmailPayload>;
      const proposalId = String(body.proposalId ?? '').trim();
      const inviteeEmail = String(body.inviteeEmail ?? '').trim().toLowerCase();
      const inviteeRole = body.inviteeRole === 'client' ? 'client' : 'provider';
      const proposalTitle = String(body.proposalTitle ?? '').trim();
      const referenceCode = String(body.referenceCode ?? '').trim();
      const totalBudget = Number(body.totalBudget ?? 0);
      const inviterName = String(body.inviterName ?? 'KOVA Member').trim();
      const inviterOrg = String(body.inviterOrg ?? '').trim();
      const expiresAt = String(body.expiresAt ?? '').trim();
      const safeInviteUrl = validateInviteUrl(
        String(body.inviteUrl ?? '').trim(),
        configuredOrigin
      );

      if (!proposalId || !EMAIL_RE.test(inviteeEmail) || !proposalTitle || !safeInviteUrl) {
        res.status(400).json({ error: 'Invalid invitation email payload or registration link.' });
        return;
      }

      // 1. Verify caller session with Supabase Auth
      const userRes = await fetchFn(`${supabaseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${token}`,
        },
      });
      if (!userRes.ok) {
        res.status(401).json({ error: 'Invalid or expired authentication session.' });
        return;
      }
      const callerUser = (await userRes.json()) as { id?: string; email?: string };
      if (!callerUser?.id) {
        res.status(401).json({ error: 'Authenticated user could not be verified.' });
        return;
      }

      // 2. Enforce participant authorization via caller's RLS-scoped Supabase query
      const propRes = await fetchFn(
        `${supabaseUrl}/rest/v1/proposals?id=eq.${encodeURIComponent(
          proposalId
        )}&select=id,created_by,client_id,provider_id,counterparty_email`,
        {
          method: 'GET',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${token}`,
          },
        }
      );
      if (!propRes.ok) {
        res.status(403).json({ error: 'Unable to verify proposal authorization.' });
        return;
      }
      const rows = (await propRes.json()) as Array<{
        id: string;
        created_by: string;
        client_id: string | null;
        provider_id: string | null;
        counterparty_email: string | null;
      }>;
      const proposalRow = rows[0];
      if (
        !proposalRow ||
        (proposalRow.created_by !== callerUser.id &&
          proposalRow.client_id !== callerUser.id &&
          proposalRow.provider_id !== callerUser.id)
      ) {
        res.status(403).json({ error: 'You are not authorized to invite counterparties for this proposal.' });
        return;
      }
      if (
        proposalRow.counterparty_email &&
        proposalRow.counterparty_email.trim().toLowerCase() !== inviteeEmail
      ) {
        res.status(400).json({ error: 'Invitation email does not match proposal recipient email.' });
        return;
      }

      // 3. Dispatch real outbound email if RESEND_API_KEY is configured
      const resendApiKey = (env.RESEND_API_KEY ?? '').trim();
      if (!resendApiKey) {
        res.status(200).json({
          dispatched: false,
          reason: 'email_provider_not_configured',
        });
        return;
      }

      const fromEmail = (env.RESEND_FROM_EMAIL ?? 'KOVA Agreements <onboarding@resend.dev>').trim();
      const roleLabel = inviteeRole === 'provider' ? 'Service Provider' : 'Client';
      const formattedBudget = Number.isFinite(totalBudget) && totalBudget > 0
        ? `$${totalBudget.toLocaleString('en-US')}`
        : 'Structured milestone terms';
      const inviterDisplay = inviterOrg ? `${inviterName} (${inviterOrg})` : inviterName;
      const expiryDisplay = expiresAt ? expiresAt.slice(0, 10) : '14 days';

      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; color: #14161A; background: #F3F2EE; padding: 24px;">
          <div style="background: #FBFAF7; border: 1px solid #E2E0DA; border-radius: 6px; padding: 24px;">
            <p style="font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #3D5BFF; margin: 0 0 8px;">KOVA Proposal Invitation</p>
            <h1 style="font-size: 20px; margin: 0 0 12px; color: #14161A;">${escapeHtml(proposalTitle)}</h1>
            <p style="font-size: 14px; line-height: 1.5; color: #3A3D44; margin: 0 0 16px;">
              <strong>${escapeHtml(inviterDisplay)}</strong> invited you as <strong>${escapeHtml(roleLabel)}</strong> to review proposal
              <strong>${escapeHtml(referenceCode)}</strong> (${escapeHtml(formattedBudget)}).
            </p>
            <p style="font-size: 13px; color: #6B6E76; margin: 0 0 20px;">
              Register and verify your email address (${escapeHtml(inviteeEmail)}) to review milestones, submit a counteroffer, or accept terms. Invitation valid through ${escapeHtml(expiryDisplay)}.
            </p>
            <a href="${escapeHtml(safeInviteUrl)}" style="display: inline-block; background: #3D5BFF; color: #FFFFFF; text-decoration: none; font-size: 14px; font-weight: 600; padding: 10px 18px; border-radius: 6px;">
              Review Invitation &amp; Register
            </a>
            <p style="font-size: 12px; color: #6B6E76; margin: 20px 0 0; word-break: break-all;">
              Direct registration link: ${escapeHtml(safeInviteUrl)}
            </p>
          </div>
        </div>
      `;

      const textBody = [
        `KOVA Proposal Invitation: ${proposalTitle} (${referenceCode})`,
        `${inviterDisplay} invited you as ${roleLabel} (${formattedBudget}).`,
        `Register and verify ${inviteeEmail} to review, counteroffer, or accept:`,
        safeInviteUrl,
        `Valid until: ${expiryDisplay}`,
      ].join('\n\n');

      const emailRes = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [inviteeEmail],
          subject: `KOVA Proposal Invitation: ${proposalTitle} (${referenceCode})`,
          html: htmlBody,
          text: textBody,
        }),
      });

      if (!emailRes.ok) {
        const detail = await emailRes.text();
        res.status(502).json({
          dispatched: false,
          reason: 'email_provider_error',
          error: `Email provider returned ${emailRes.status}: ${detail.slice(0, 200)}`,
        });
        return;
      }

      const emailJson = (await emailRes.json()) as { id?: string };
      res.status(200).json({
        dispatched: true,
        provider: 'resend',
        messageId: emailJson.id ?? null,
      });
    } catch (err) {
      res.status(500).json({
        dispatched: false,
        error: err instanceof Error ? err.message : 'Failed to dispatch invitation email.',
      });
    }
  });

  return router;
}

export async function createServerApp(): Promise<Express> {
  const app = express();
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', createKovaApiRouter());

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  return app;
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  const port = Number(process.env.PORT ?? 3000);
  createServerApp()
    .then((app) => {
      app.listen(port, '0.0.0.0', () => {
        console.log(`KOVA server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start KOVA server:', err);
      process.exit(1);
    });
}
