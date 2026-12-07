import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Info, Mail } from 'lucide-react';
import { KovaLockup } from '../components/brand/KovaLogo';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label } from '../components/ui/input';
import { InvitationStatusDisplay } from '../components/ui/status-helpers';
import {
  clearStoredInviteToken,
  clearStoredPendingSignupRole,
  readInviteTokenFromUrl,
  readStoredInviteToken,
  storePendingSignupRole,
  useKova,
} from '../context/KovaContext';
import { resolveInitialAuthRole } from '../lib/kova-rules';
import { cn, formatDate } from '../lib/utils';
import { kovaService } from '../services';
import type { InvitationPreview, UserRole } from '../types/kova';

export type AuthMode = 'login' | 'register' | 'forgot_password' | 'reset_password';

export function AuthPage({ initialMode = 'login' }: { initialMode?: AuthMode }) {
  const { navigate, signInDemo, setActiveRole, supabaseConfigured } = useKova();
  const [urlInviteToken] = useState<string | null>(() => readInviteTokenFromUrl());
  const [inviteToken, setInviteToken] = useState<string | null>(() => readStoredInviteToken());
  const [invitePreview, setInvitePreview] = useState<InvitationPreview | null>(null);
  const [mode, setMode] = useState<AuthMode>(() =>
    initialMode === 'login' && readInviteTokenFromUrl() ? 'register' : initialMode
  );
  const [role, setRole] = useState<UserRole>(() =>
    resolveInitialAuthRole({ urlInviteToken: readInviteTokenFromUrl() })
  );
  const roleTouchedRef = useRef(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [needsVerificationEmail, setNeedsVerificationEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken || !supabaseConfigured) return;
    let active = true;
    kovaService
      .lookupInvitationPreview(inviteToken)
      .then((preview) => {
        if (!active) return;
        const staleStoredToken =
          !urlInviteToken &&
          (!preview.found || (preview.status && preview.status !== 'pending'));
        if (staleStoredToken) {
          clearStoredInviteToken();
          setInviteToken(null);
          setInvitePreview(null);
          return;
        }
        setInvitePreview(preview);
        if (
          urlInviteToken &&
          preview.found &&
          preview.status === 'pending' &&
          preview.inviteeRole &&
          !roleTouchedRef.current
        ) {
          setRole(preview.inviteeRole);
        }
      })
      .catch(() => {
        if (active) setInvitePreview(null);
      });
    return () => {
      active = false;
    };
  }, [inviteToken, urlInviteToken, supabaseConfigured]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setNeedsVerificationEmail(null);

    if (!supabaseConfigured) {
      setError(
        'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are not configured yet. Configure .env or use Demonstration Access below.'
      );
      return;
    }

    if (mode === 'reset_password') {
      if (password.trim().length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await kovaService.updateUserPassword(password);
        setNotice('Password updated successfully. Redirecting to your workspace...');
        window.setTimeout(() => navigate('/dashboard'), 800);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to update password.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid work email address.');
      return;
    }

    if (mode === 'forgot_password') {
      setSubmitting(true);
      try {
        await kovaService.requestPasswordReset(email);
        setNotice(
          'Password recovery email sent. Open the link in your inbox to set a new password.'
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to send password recovery email.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (password.trim().length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register' && !fullName.trim()) {
      setError('Enter your full name or organization representative.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        clearStoredPendingSignupRole();
        const res = await kovaService.signInWithEmail(email, password);
        if (res.session) {
          navigate('/dashboard');
        }
      } else {
        storePendingSignupRole(role);
        const res = await kovaService.signUpWithEmail({
          email,
          password,
          fullName,
          defaultRole: role,
          inviteToken: inviteToken ?? undefined,
        });
        if (res.session) {
          setActiveRole(role);
          navigate('/dashboard');
        } else {
          setNeedsVerificationEmail(email.trim());
          setNotice(
            inviteToken
              ? 'Account created. Verify your email via the link sent to your inbox to claim and review your invited proposal.'
              : 'Account created. Check your inbox and click the verification link before signing in.'
          );
        }
      }
    } catch (err) {
      if (mode === 'register') {
        clearStoredPendingSignupRole();
      }
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      if (msg.toLowerCase().includes('email not confirmed')) {
        setNeedsVerificationEmail(email.trim());
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    if (!supabaseConfigured) {
      setError(
        'Google OAuth requires VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to be configured.'
      );
      return;
    }
    if (mode === 'register') {
      storePendingSignupRole(role);
    } else {
      clearStoredPendingSignupRole();
    }
    setSubmitting(true);
    try {
      await kovaService.signInWithGoogle();
    } catch (err) {
      clearStoredPendingSignupRole();
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!needsVerificationEmail) return;
    setError(null);
    setSubmitting(true);
    try {
      await kovaService.resendVerificationEmail(needsVerificationEmail);
      setNotice(`Verification link re-sent to ${needsVerificationEmail}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F2EE] flex flex-col justify-between p-6">
      <div className="max-w-[1100px] w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] rounded"
          aria-label="Back to KOVA Landing Page"
        >
          <KovaLockup variant="primary" height={24} />
        </button>

        <Button variant="ghost" size="sm" onClick={() => navigate('/')}>
          <ArrowLeft className="h-4 w-4" />
          <span>Back to overview</span>
        </Button>
      </div>

      <div className="max-w-md w-full mx-auto my-10">
        <Card>
          <CardHeader className="space-y-3">
            {(mode === 'login' || mode === 'register') && (
              <div className="flex rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setNotice(null);
                  }}
                  className={cn(
                    'flex-1 rounded-sm py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    mode === 'login' ? 'bg-[#14161A] text-[#F3F2EE]' : 'text-[#6B6E76]'
                  )}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setNotice(null);
                  }}
                  className={cn(
                    'flex-1 rounded-sm py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    mode === 'register' ? 'bg-[#14161A] text-[#F3F2EE]' : 'text-[#6B6E76]'
                  )}
                >
                  Create Account
                </button>
              </div>
            )}
            <div>
              <CardTitle>
                {mode === 'login'
                  ? 'Sign in to KOVA'
                  : mode === 'register'
                  ? 'Register a KOVA workspace'
                  : mode === 'forgot_password'
                  ? 'Recover your password'
                  : 'Set a new password'}
              </CardTitle>
              <CardDescription className="mt-1">
                {mode === 'login'
                  ? 'Access agreements, counteroffers, and milestone escrow controls.'
                  : mode === 'register'
                  ? 'Set up your primary Client or Service Provider profile.'
                  : mode === 'forgot_password'
                  ? 'Enter your account email to receive a Supabase recovery link.'
                  : 'Enter a new password for your KOVA account.'}
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            {inviteToken && (
              <div className="rounded-md border border-[#3D5BFF]/30 bg-[#3D5BFF]/5 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#14161A]">
                    <Mail className="h-3.5 w-3.5 text-[#3D5BFF]" />
                    <span>Proposal Invitation</span>
                  </span>
                  {invitePreview?.found && invitePreview.status && (
                    <InvitationStatusDisplay status={invitePreview.status} />
                  )}
                </div>
                {invitePreview?.found ? (
                  <>
                    <p className="font-medium text-[#14161A]">
                      {invitePreview.proposalTitle}{' '}
                      {invitePreview.referenceCode && (
                        <span className="font-mono text-[#6B6E76]">
                          ({invitePreview.referenceCode})
                        </span>
                      )}
                    </p>
                    <p className="text-[#3A3D44]">
                      Invited by {invitePreview.inviterName}
                      {invitePreview.inviterOrg ? ` (${invitePreview.inviterOrg})` : ''} as{' '}
                      <span className="font-medium">
                        {invitePreview.inviteeRole === 'client' ? 'Client' : 'Service Provider'}
                      </span>
                      {invitePreview.maskedEmail ? ` for ${invitePreview.maskedEmail}` : ''}.
                    </p>
                    {invitePreview.status === 'expired' ? (
                      <p className="font-medium text-[#991B1B]">
                        This invitation expired on{' '}
                        {invitePreview.expiresAt ? formatDate(invitePreview.expiresAt) : 'record'}.
                        Ask the sender to re-issue it.
                      </p>
                    ) : (
                      <p className="text-[#6B6E76]">
                        Register and verify your invited email address to open the proposal.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-[#3A3D44]">
                    Register or sign in with your invited email address to automatically link your
                    pending proposal after email verification.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearStoredInviteToken();
                    setInviteToken(null);
                    setInvitePreview(null);
                    if (!roleTouchedRef.current) {
                      setRole('client');
                    }
                  }}
                  className="text-[11px] font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                >
                  Dismiss invitation
                </button>
              </div>
            )}

            {!supabaseConfigured && (
              <div className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-3 flex items-start gap-2.5 text-xs text-[#3A3D44]">
                <Info className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                <span>
                  Supabase credentials are not configured in this environment yet. Add{' '}
                  <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
                  <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to enable live sign-in,
                  or preview with Demonstration Access below.
                </span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <>
                  <div>
                    <Label>Primary Workspace Perspective</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          roleTouchedRef.current = true;
                          setRole('client');
                        }}
                        aria-pressed={role === 'client'}
                        className={cn(
                          'rounded-md border px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer',
                          role === 'client'
                            ? 'border-[#3D5BFF] bg-[#3D5BFF]/8 text-[#14161A]'
                            : 'border-[#E2E0DA] bg-white text-[#6B6E76]'
                        )}
                      >
                        Client
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          roleTouchedRef.current = true;
                          setRole('provider');
                        }}
                        aria-pressed={role === 'provider'}
                        className={cn(
                          'rounded-md border px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer',
                          role === 'provider'
                            ? 'border-[#3D5BFF] bg-[#3D5BFF]/8 text-[#14161A]'
                            : 'border-[#E2E0DA] bg-white text-[#6B6E76]'
                        )}
                      >
                        Service Provider
                      </button>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="auth-fullname">Full Name</Label>
                    <Input
                      id="auth-fullname"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Claire Bennett"
                    />
                  </div>
                </>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'forgot_password') && (
                <div>
                  <Label htmlFor="auth-email">Work Email</Label>
                  <Input
                    id="auth-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                  />
                </div>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'reset_password') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <Label htmlFor="auth-password" className="mb-0">
                      {mode === 'reset_password' ? 'New Password' : 'Password'}
                    </Label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot_password');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <Input
                    id="auth-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>
              )}

              {mode === 'reset_password' && (
                <div>
                  <Label htmlFor="auth-confirm-password">Confirm New Password</Label>
                  <Input
                    id="auth-confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>
              )}

              {error && (
                <p role="alert" className="text-xs font-medium text-[#991B1B]">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="text-xs font-medium text-[#253ECC]">
                  {notice}
                </p>
              )}

              {needsVerificationEmail && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={submitting}
                  onClick={handleResendVerification}
                >
                  Resend verification email
                </Button>
              )}

              <Button type="submit" variant="cobalt" className="w-full" disabled={submitting}>
                {submitting
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                  ? 'Create Account'
                  : mode === 'forgot_password'
                  ? 'Send Recovery Link'
                  : 'Update Password'}
              </Button>
            </form>

            {(mode === 'login' || mode === 'register') && (
              <div className="space-y-3">
                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-[#E2E0DA]" />
                  <span className="mx-3 shrink-0 text-xs text-[#6B6E76]">or</span>
                  <div className="flex-grow border-t border-[#E2E0DA]" />
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={submitting}
                  onClick={handleGoogleSignIn}
                >
                  Continue with Google
                </Button>
              </div>
            )}

            {(mode === 'forgot_password' || mode === 'reset_password') && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
              >
                Return to Sign In
              </button>
            )}

            <div className="border-t border-[#E2E0DA] pt-4 space-y-2">
              <p className="text-xs text-[#6B6E76]">Demonstration Preview (No Database Write)</p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" onClick={() => signInDemo('client')}>
                  Enter as Client
                </Button>
                <Button variant="outline" size="sm" onClick={() => signInDemo('provider')}>
                  Enter as Provider
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="max-w-[1100px] w-full mx-auto text-center text-xs text-[#6B6E76]">
        KOVA · Programmable Work Agreements &amp; Milestone Escrow
      </div>
    </div>
  );
}
