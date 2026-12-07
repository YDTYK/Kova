import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createKovaApiRouter, escapeHtml, validateInviteUrl } from './server.ts';

function startTestServer(router: express.Router): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use('/api', router);
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

test('validateInviteUrl enforces http/https, /register path, hex invite token, and optional origin lock', () => {
  const valid = validateInviteUrl('https://kova.app/register?invite=0123456789abcdef0123456789abcdef');
  assert.equal(valid, 'https://kova.app/register?invite=0123456789abcdef0123456789abcdef');

  assert.equal(validateInviteUrl('javascript:alert(1)'), null);
  assert.equal(validateInviteUrl('https://evil.example/phish?invite=0123456789abcdef0123456789abcdef'), null);
  assert.equal(validateInviteUrl('https://kova.app/register?invite=bad-token'), null);
  assert.equal(
    validateInviteUrl(
      'https://kova.app/register?invite=0123456789abcdef0123456789abcdef',
      'https://kova.app'
    ),
    'https://kova.app/register?invite=0123456789abcdef0123456789abcdef'
  );
  assert.equal(
    validateInviteUrl(
      'https://phish.example/register?invite=0123456789abcdef0123456789abcdef',
      'https://kova.app'
    ),
    null
  );
});

test('escapeHtml neutralizes HTML injection characters', () => {
  assert.equal(
    escapeHtml('<script>alert("xss") & \'quote\'</script>'),
    '&lt;script&gt;alert(&quot;xss&quot;) &amp; &#39;quote&#39;&lt;/script&gt;'
  );
});

test('POST /api/invitations/send enforces auth, participant ownership, payload validation, and escaped email dispatch', async () => {
  const sentResendPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
  let currentUserResponse: { status: number; body: unknown } = {
    status: 200,
    body: { id: 'client-1', email: 'claire@northstar.co' },
  };
  let proposalRows: Array<Record<string, unknown>> = [
    {
      id: 'prop-1',
      created_by: 'client-1',
      client_id: 'client-1',
      provider_id: null,
      counterparty_email: 'sora@takahashi.dev',
    },
  ];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/auth/v1/user')) {
      return new Response(JSON.stringify(currentUserResponse.body), {
        status: currentUserResponse.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/proposals')) {
      return new Response(JSON.stringify(proposalRows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://api.resend.com/emails') {
      sentResendPayloads.push({
        url,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ id: 'msg_resend_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  };

  const basePayload = {
    proposalId: 'prop-1',
    inviteeEmail: 'sora@takahashi.dev',
    inviteeRole: 'provider',
    proposalTitle: 'Settlement <Portal> & Ledger',
    referenceCode: 'KOVA-PRP-42',
    totalBudget: 6500,
    inviteUrl: 'http://localhost:3000/register?invite=0123456789abcdef0123456789abcdef0123456789abcdef',
    inviterName: 'Claire Bennett',
    inviterOrg: 'Northstar Ops',
    expiresAt: '2026-12-19T00:00:00Z',
  };

  // 1. Without RESEND_API_KEY configured
  const serverNoEmail = await startTestServer(
    createKovaApiRouter({
      fetchImpl: mockFetch,
      env: {
        VITE_SUPABASE_URL: 'https://demo.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-key',
      },
    })
  );

  try {
    // Missing Bearer token -> 401
    const unauth = await fetch(`${serverNoEmail.baseUrl}/api/invitations/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(unauth.status, 401);

    // Invalid inviteUrl -> 400
    const badUrl = await fetch(`${serverNoEmail.baseUrl}/api/invitations/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify({ ...basePayload, inviteUrl: 'https://evil.test/login?invite=abc' }),
    });
    assert.equal(badUrl.status, 400);

    // Non-participant -> 403
    proposalRows = [
      {
        id: 'prop-1',
        created_by: 'other-user',
        client_id: 'other-user',
        provider_id: null,
        counterparty_email: 'sora@takahashi.dev',
      },
    ];
    const forbidden = await fetch(`${serverNoEmail.baseUrl}/api/invitations/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify(basePayload),
    });
    assert.equal(forbidden.status, 403);

    // Authorized caller without RESEND_API_KEY -> honest 200 dispatched: false
    proposalRows = [
      {
        id: 'prop-1',
        created_by: 'client-1',
        client_id: 'client-1',
        provider_id: null,
        counterparty_email: 'sora@takahashi.dev',
      },
    ];
    const noProvider = await fetch(`${serverNoEmail.baseUrl}/api/invitations/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify(basePayload),
    });
    assert.equal(noProvider.status, 200);
    const noProviderJson = (await noProvider.json()) as { dispatched: boolean; reason: string };
    assert.equal(noProviderJson.dispatched, false);
    assert.equal(noProviderJson.reason, 'email_provider_not_configured');
  } finally {
    await serverNoEmail.close();
  }

  // 2. With RESEND_API_KEY configured -> dispatches HTML-escaped email
  const serverWithEmail = await startTestServer(
    createKovaApiRouter({
      fetchImpl: mockFetch,
      env: {
        VITE_SUPABASE_URL: 'https://demo.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-key',
        RESEND_API_KEY: 're_test_key',
        RESEND_FROM_EMAIL: 'KOVA <noreply@kova.test>',
      },
    })
  );

  try {
    currentUserResponse = { status: 200, body: { id: 'client-1', email: 'claire@northstar.co' } };
    const sent = await fetch(`${serverWithEmail.baseUrl}/api/invitations/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify(basePayload),
    });
    assert.equal(sent.status, 200);
    const sentJson = (await sent.json()) as { dispatched: boolean; messageId: string };
    assert.equal(sentJson.dispatched, true);
    assert.equal(sentJson.messageId, 'msg_resend_123');
    assert.equal(sentResendPayloads.length, 1);
    const html = String(sentResendPayloads[0].body.html);
    assert.ok(html.includes('Settlement &lt;Portal&gt; &amp; Ledger'));
    assert.ok(!html.includes('Settlement <Portal> & Ledger'));
  } finally {
    await serverWithEmail.close();
  }
});
