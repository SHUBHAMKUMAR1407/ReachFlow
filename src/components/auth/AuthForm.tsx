'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Loader2, Send, ShieldCheck, ArrowRight } from 'lucide-react';
import { authClient } from '@/lib/auth/client';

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
      const body = mode === 'reset-password' ? { token, newPassword: password } : { email: form.get('email'), password, name: form.get('name'), redirectTo: `${window.location.origin}/reset-password` };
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
  return <main className="min-h-screen bg-[#F8FAFC] text-[#0F172A] lg:grid lg:grid-cols-2">
    <aside className="hidden flex-col justify-between bg-[#0F172A] p-12 text-white lg:flex xl:p-20">
      <Link href="/login" className="flex items-center gap-3 text-2xl font-semibold"><Send aria-hidden="true" className="text-indigo-400" />ReachFlow</Link>
      <div className="max-w-lg"><p className="mb-5 text-sm font-semibold tracking-widest text-indigo-300">OUTREACH WITH PURPOSE</p><h1 className="text-5xl font-semibold leading-tight tracking-tight">Smarter Outreach.<br />Meaningful Connections.</h1><p className="mt-7 text-lg leading-relaxed text-slate-300">Bring your campaigns, conversations, and team together in one focused workspace.</p><div className="mt-10 flex items-center gap-3 text-sm text-slate-300"><ShieldCheck className="text-emerald-400" aria-hidden="true" />Secure access. Your workspace. Your connections.</div></div>
      <p className="text-sm text-slate-400">ReachFlow · Professional email campaign management</p>
    </aside>
    <section className="flex min-h-screen items-center justify-center px-5 py-12 sm:px-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-10 motion-safe:animate-in motion-safe:fade-in">
        <Link href="/login" className="mb-9 flex items-center gap-2 text-xl font-semibold lg:hidden"><Send className="text-[#4F46E5]" aria-hidden="true" />ReachFlow</Link>
        <h2 className="text-3xl font-semibold tracking-tight">{content.title}</h2><p className="mt-3 text-sm leading-6 text-[#64748B]">{content.description}</p>
        <form onSubmit={submit} className="mt-8 space-y-5">
          {mode === 'register' && <div><label htmlFor="name" className="mb-2 block text-sm font-medium">Full name</label><input id="name" name="name" autoComplete="name" required maxLength={100} className="rf-auth-input" /></div>}
          {['login', 'register', 'forgot-password'].includes(mode) && <div><label htmlFor="email" className="mb-2 block text-sm font-medium">Email address</label><input id="email" name="email" type="email" autoComplete="email" required maxLength={320} className="rf-auth-input" /></div>}
          {passwordField && <div><label htmlFor="password" className="mb-2 block text-sm font-medium">{mode === 'reset-password' ? 'New password' : 'Password'}</label><div className="relative"><input id="password" name="password" type={visible ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? 1 : 12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} aria-describedby={mode !== 'login' ? 'password-guidance' : undefined} className="rf-auth-input pr-12" /><button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} className="absolute inset-y-0 right-0 rounded-r-lg px-3 text-slate-500 focus-visible:outline-2 focus-visible:outline-indigo-500">{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>{mode !== 'login' && <p id="password-guidance" className="mt-2 text-xs leading-5 text-slate-500">Use at least 12 characters. A unique passphrase is stronger than a reused password. {password.length >= 12 ? 'Length requirement met.' : ''}</p>}</div>}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
          <button disabled={loading} className="rf-auth-button">{loading ? <Loader2 className="motion-safe:animate-spin" size={18} aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}{loading ? 'Please wait…' : content.button}</button>
        </form>
        {mode === 'verify-email' && <form className="mt-6 space-y-3 border-t border-slate-100 pt-5" onSubmit={async event => {
          event.preventDefault(); setLoading(true); setError('');
          const email = new FormData(event.currentTarget).get('email');
          try {
            const response = await fetch('/api/auth/send-verification-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, callbackURL: '/login' }) });
            if (!response.ok) throw new Error('Please wait before requesting another email.');
            setMessage('If verification is needed, check your email for a new link.');
          } catch { setError('Verification email could not be requested. Please try again later.'); }
          finally { setLoading(false); }
        }}><label htmlFor="resend-email" className="block text-sm font-medium">Need a new verification link?</label><input id="resend-email" name="email" type="email" autoComplete="email" required className="rf-auth-input" /><button disabled={loading} className="text-sm font-medium text-indigo-600 hover:underline">Resend verification email</button></form>}
        {googleEnabled && ['login', 'register'].includes(mode) && <button type="button" disabled={loading} onClick={google} className="mt-4 w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50">Continue with Google</button>}
        <nav aria-label="Account navigation" className="mt-7 flex flex-wrap justify-between gap-3 text-sm text-[#4F46E5]"><Link className="hover:underline focus-visible:outline-2" href={mode === 'login' ? '/register' : '/login'}>{mode === 'login' ? 'Create an account' : 'Back to sign in'}</Link>{mode === 'login' && <Link className="hover:underline focus-visible:outline-2" href="/forgot-password">Forgot password?</Link>}</nav>
      </div>
    </section>
  </main>;
}
