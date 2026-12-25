'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, ArrowRight, CheckCircle2, MailCheck } from 'lucide-react';
import { authClient } from '@/lib/auth/client';
import { AuthShell, AuthFormCard } from './AuthShell';
import { AuthInput, PasswordField, OAuthButton } from './AuthFields';

export type AuthPage = 'login' | 'register' | 'forgot-password' | 'reset-password' | 'verify-email';
const copy: Record<AuthPage, { title: string; description: string; button: string }> = {
  login: { title: 'Welcome back', description: 'Sign in to your ReachFlow workspace.', button: 'Sign in' },
  register: { title: 'Make your next connection', description: 'Create your account and start with a personal workspace.', button: 'Create account' },
  'forgot-password': { title: 'Forgot your password?', description: 'We’ll send a secure reset link if an account exists.', button: 'Send reset link' },
  'reset-password': { title: 'Choose a new password', description: 'Use a unique passphrase you haven’t used elsewhere.', button: 'Reset password' },
  'verify-email': { title: 'Verify your email', description: 'Confirm your email address to activate your workspace.', button: 'Verify email' },
};

export function AuthForm({ mode, googleEnabled = false }: { mode: AuthPage; googleEnabled?: boolean }) {
  const router = useRouter();
  const [visible, setVisible] = useState(false), [loading, setLoading] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const content = copy[mode];
  const passwordField = ['login', 'register', 'reset-password'].includes(mode);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setLoading(true); setError(''); setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const token = new URL(window.location.href).searchParams.get('token') || '';
      if (['verify-email', 'reset-password'].includes(mode) && !token) throw new Error('This link is missing its secure token. Request a new email.');
      const path = mode === 'login' ? 'sign-in/email' : mode === 'register' ? 'sign-up/email' : mode === 'forgot-password' ? 'request-password-reset' : mode === 'reset-password' ? 'reset-password' : `verify-email?token=${encodeURIComponent(token)}`;
      const body = mode === 'reset-password' ? { token, newPassword: password } : { email: form.get('email'), password, name: form.get('name'), redirectTo: `${window.location.origin}/reset-password`, ...(mode === 'login' ? { rememberMe: form.get('rememberMe') === 'on' } : {}) };
      const response = await fetch(`/api/auth/${path}`, { method: mode === 'verify-email' ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(mode !== 'verify-email' ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) throw new Error(response.status === 429 ? 'Too many attempts. Please try again later.' : mode === 'login' ? 'Unable to sign in. Check your details and verify your email.' : 'This request could not be completed. The link may have expired.');
      if (mode === 'login') { router.replace('/onboarding'); router.refresh(); return; }
      setMessage(mode === 'register' ? 'If registration can proceed, check your email to verify your account.' : mode === 'forgot-password' ? 'If an account exists, a password reset link is on its way.' : mode === 'verify-email' ? 'Email verified. You can now sign in.' : 'Password updated. Sign in with your new password.');
    } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    finally { setLoading(false); }
  }
  async function google() {
    setLoading(true); setError('');
    try { const result = await authClient.signIn.social({ provider: 'google', callbackURL: '/onboarding' }); if (result.error) throw new Error('Google sign-in could not be started.'); }
    catch { setError('Google sign-in could not be started.'); setLoading(false); }
  }
  const modeLink = mode === 'register' ? { href: '/login', label: 'Sign in' } : mode === 'login' ? { href: '/register', label: 'Create account' } : { href: '/login', label: 'Sign in' };
  return <AuthShell><AuthFormCard modeLink={modeLink}>
    <div className="rf-auth-form-heading">
      {mode === 'verify-email' && <span className="rf-auth-confirm-icon"><MailCheck size={24} aria-hidden="true" /></span>}
      <span className="rf-auth-form-kicker">{mode === 'login' ? 'YOUR OUTREACH STARTS HERE' : mode === 'register' ? 'MORE MEANINGFUL CONNECTIONS' : 'YOUR ACCOUNT, PROTECTED'}</span>
      <h1 id="auth-heading">{content.title}</h1><p>{content.description}</p>
    </div>
    <form onSubmit={submit} className="rf-auth-form" aria-busy={loading}>
      {mode === 'register' && <AuthInput label="Full name" id="name" name="name" placeholder="Alex Morgan" autoComplete="name" required maxLength={100} />}
      {['login', 'register', 'forgot-password'].includes(mode) && <AuthInput label="Email address" id="email" name="email" type="email" placeholder="you@company.com" autoComplete="email" required maxLength={320} />}
      {passwordField && <div><PasswordField label={mode === 'reset-password' ? 'New password' : 'Password'} visible={visible} onToggle={() => setVisible(!visible)} placeholder={mode === 'login' ? 'Enter your password' : 'Create a unique passphrase'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? 1 : 12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} aria-describedby={mode !== 'login' ? 'password-guidance' : undefined} />
        {mode !== 'login' && <div className="rf-auth-password-help"><div className="rf-auth-password-meter" aria-hidden="true"><span data-filled={password.length > 0} /><span data-filled={password.length >= 8} /><span data-filled={password.length >= 12} /></div><p id="password-guidance">Use 12 or more characters and a unique passphrase. {password.length >= 12 ? 'Length requirement met.' : ''}</p></div>}
      </div>}
      {mode === 'login' && <div className="rf-auth-options"><label><input type="checkbox" name="rememberMe" defaultChecked />Remember me</label><Link href="/forgot-password">Forgot password?</Link></div>}
      {error && <p role="alert" className="rf-auth-notice rf-auth-notice-error">{error}</p>}
      {message && <p role="status" className="rf-auth-notice rf-auth-notice-success"><CheckCircle2 size={17} aria-hidden="true" /><span>{message}</span></p>}
      <button disabled={loading} className="rf-auth-button"><span>{loading ? 'Please wait?' : content.button}</span>{loading ? <Loader2 className="motion-safe:animate-spin" size={17} aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}</button>
    </form>
    {mode === 'verify-email' && <form className="rf-auth-resend" aria-busy={loading} onSubmit={async event => {
      event.preventDefault(); setLoading(true); setError('');
      const email = new FormData(event.currentTarget).get('email');
      try {
        const response = await fetch('/api/auth/send-verification-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, callbackURL: '/login' }) });
        if (!response.ok) throw new Error('Please wait before requesting another email.');
        setMessage('If verification is needed, check your email for a new link.');
      } catch { setError('Verification email could not be requested. Please try again later.'); }
      finally { setLoading(false); }
    }}><AuthInput label="Need a new verification link?" id="resend-email" name="email" type="email" placeholder="you@company.com" autoComplete="email" required /><button disabled={loading} className="rf-auth-text-button">Resend verification email<ArrowRight size={14} aria-hidden="true" /></button></form>}
    {googleEnabled && ['login', 'register'].includes(mode) && <OAuthButton loading={loading} onClick={google} />}
    <nav aria-label="Account navigation" className="rf-auth-footer-links">{mode === 'login' ? <p>New to ReachFlow? <Link href="/register">Create an account</Link></p> : mode === 'register' ? <p>Already have an account? <Link href="/login">Sign in</Link></p> : <Link href="/login">Back to sign in</Link>}</nav>
  </AuthFormCard></AuthShell>;
}
