import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CheckCircle2,
  KeyRound,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {
  loginSchema,
  passwordResetSchema,
  passwordResetConfirmSchema,
  signupSchema,
  type LoginInput,
  type PasswordResetInput,
  type PasswordResetConfirmInput,
  type SignupInput,
} from '@findora/shared';
import { AppShell } from '../components/layout/AppShell';
import { FormField, INPUT_CLASSES } from '../components/forms/FormField';
import { ErrorNotice } from '../components/ui/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/apiClient';

type AuthTab = 'login' | 'signup' | 'reset' | 'confirmReset';

export function AuthPage() {
  const location = useLocation();
  const resetTokenFromHash = new URLSearchParams(location.hash.slice(1)).get('resetToken') ?? '';
  const [tab, setTab] = useState<AuthTab>(resetTokenFromHash ? 'confirmReset' : 'login');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const { user, loading, login, signup, logout } = useAuth();
  const navigate = useNavigate();

  const loginForm = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const signupForm = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: '',
      email: '',
      campusId: '',
      password: '',
      confirmPassword: '',
    },
  });

  const resetForm = useForm<PasswordResetInput>({
    resolver: zodResolver(passwordResetSchema),
    defaultValues: { email: '' },
  });

  const confirmResetForm = useForm<PasswordResetConfirmInput>({
    resolver: zodResolver(passwordResetConfirmSchema),
    defaultValues: { token: resetTokenFromHash, newPassword: '' },
  });
  const resetConfirmFormValues = confirmResetForm.reset;

  useEffect(() => {
    if (!resetTokenFromHash) return;
    setTab('confirmReset');
    resetConfirmFormValues({ token: resetTokenFromHash, newPassword: '' });
    window.history.replaceState(
      window.history.state,
      '',
      `${location.pathname}${location.search}`,
    );
  }, [location.pathname, location.search, resetConfirmFormValues, resetTokenFromHash]);

  const onLogin = async (data: LoginInput) => {
    setServerError(null);
    setStatusMessage(null);
    try {
      const loggedIn = await login(data.email, data.password);
      setStatusMessage(`Authenticated via HttpOnly session cookie as ${loggedIn.fullName} (${loggedIn.role}).`);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError ? err.message : 'Unable to reach authentication server.',
      );
    }
  };

  const onSignup = async (data: SignupInput) => {
    setServerError(null);
    setStatusMessage(null);
    try {
      const created = await signup(data);
      setStatusMessage(`Account persisted to SQLite database for ${created.fullName} (${created.campusId}).`);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError ? err.message : 'Unable to complete registration.',
      );
    }
  };

  const onReset = async (data: PasswordResetInput) => {
    setServerError(null);
    setStatusMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      setStatusMessage(res.message);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError ? err.message : 'Unable to submit password reset request.',
      );
    }
  };

  const onConfirmReset = async (data: PasswordResetConfirmInput) => {
    setServerError(null);
    setStatusMessage(null);
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      setTab('login');
      confirmResetForm.reset({ token: '', newPassword: '' });
      setStatusMessage('Your password has been reset. Sign in with your new password.');
    } catch (err) {
      setServerError(
        err instanceof ApiClientError ? err.message : 'Unable to reset your password.',
      );
    }
  };

  const quickLoginDemo = async (email: string, password: string) => {
    loginForm.setValue('email', email);
    loginForm.setValue('password', password);
    setTab('login');
    await onLogin({ email, password });
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-cyan-300">
              Identity &amp; Access Control · SQLite Session Auth
            </span>
            <h1 className="font-display mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
              Campus Authentication
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Authenticated with scrypt password hashing, HttpOnly SameSite=Lax cookies, and server-side CSRF validation.
            </p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 rounded-2xl border border-slate-800/90 bg-[#0D1322] p-6 lg:col-span-7">
            <div role="tablist" aria-label="Authentication methods" className="mb-5 flex flex-wrap gap-2 border-b border-slate-800 pb-4">
              {(
                [
                  { id: 'login', label: 'Sign In', icon: LogIn },
                  { id: 'signup', label: 'Create Account', icon: UserPlus },
                  { id: 'reset', label: 'Recover Password', icon: KeyRound },
                  ...(resetTokenFromHash
                    ? [{ id: 'confirmReset' as const, label: 'Set New Password', icon: KeyRound }]
                    : []),
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(item.id);
                      setStatusMessage(null);
                      setServerError(null);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#090E1A] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </div>

            {serverError ? (
              <div className="mb-5">
                <ErrorNotice
                  title={
                    tab === 'reset'
                      ? 'Password Reset Unavailable'
                      : tab === 'confirmReset'
                        ? 'Password Reset Failed'
                        : 'Authentication Failed'
                  }
                  message={serverError}
                />
              </div>
            ) : null}

            {statusMessage ? (
              <div
                role="status"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-100"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                <span>{statusMessage}</span>
              </div>
            ) : null}

            {tab === 'login' ? (
              <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4" noValidate>
                <FormField
                  label="Campus Email"
                  htmlFor="login-email"
                  required
                  error={loginForm.formState.errors.email?.message}
                >
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    placeholder="maya.chen@campus.edu"
                    className={INPUT_CLASSES}
                    {...loginForm.register('email')}
                  />
                </FormField>

                <FormField
                  label="Password"
                  htmlFor="login-password"
                  required
                  error={loginForm.formState.errors.password?.message}
                >
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Minimum 8 characters"
                    className={INPUT_CLASSES}
                    {...loginForm.register('password')}
                  />
                </FormField>

                <button
                  type="submit"
                  disabled={loginForm.formState.isSubmitting}
                  className="w-full rounded-lg bg-cyan-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-60"
                >
                  {loginForm.formState.isSubmitting ? 'Signing In...' : 'Sign In'}
                </button>
              </form>
            ) : null}

            {tab === 'signup' ? (
              <form onSubmit={signupForm.handleSubmit(onSignup)} className="space-y-4" noValidate>
                <FormField
                  label="Full Name"
                  htmlFor="signup-name"
                  required
                  error={signupForm.formState.errors.fullName?.message}
                >
                  <input
                    id="signup-name"
                    type="text"
                    placeholder="Maya Chen"
                    className={INPUT_CLASSES}
                    {...signupForm.register('fullName')}
                  />
                </FormField>

                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    label="Campus Email"
                    htmlFor="signup-email"
                    required
                    error={signupForm.formState.errors.email?.message}
                  >
                    <input
                      id="signup-email"
                      type="email"
                      placeholder="student@campus.edu"
                      className={INPUT_CLASSES}
                      {...signupForm.register('email')}
                    />
                  </FormField>
                  <FormField
                    label="Campus ID"
                    htmlFor="signup-campus-id"
                    required
                    error={signupForm.formState.errors.campusId?.message}
                  >
                    <input
                      id="signup-campus-id"
                      type="text"
                      placeholder="STU-2026-419"
                      className={INPUT_CLASSES}
                      {...signupForm.register('campusId')}
                    />
                  </FormField>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    label="Password"
                    htmlFor="signup-password"
                    required
                    error={signupForm.formState.errors.password?.message}
                  >
                    <input
                      id="signup-password"
                      type="password"
                      className={INPUT_CLASSES}
                      {...signupForm.register('password')}
                    />
                  </FormField>
                  <FormField
                    label="Confirm Password"
                    htmlFor="signup-confirm"
                    required
                    error={signupForm.formState.errors.confirmPassword?.message}
                  >
                    <input
                      id="signup-confirm"
                      type="password"
                      className={INPUT_CLASSES}
                      {...signupForm.register('confirmPassword')}
                    />
                  </FormField>
                </div>

                <button
                  type="submit"
                  disabled={signupForm.formState.isSubmitting}
                  className="w-full rounded-lg bg-cyan-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-60"
                >
                  {signupForm.formState.isSubmitting ? 'Creating Account...' : 'Create Student Account'}
                </button>
              </form>
            ) : null}

            {tab === 'reset' ? (
              <form onSubmit={resetForm.handleSubmit(onReset)} className="space-y-4" noValidate>
                <p className="text-xs leading-relaxed text-slate-400">
                  If the address belongs to an account, a reset link may be sent. This page cannot confirm account existence or email delivery.
                </p>
                <FormField
                  label="Registered Campus Email"
                  htmlFor="reset-email"
                  required
                  error={resetForm.formState.errors.email?.message}
                >
                  <input
                    id="reset-email"
                    type="email"
                    placeholder="maya.chen@campus.edu"
                    className={INPUT_CLASSES}
                    {...resetForm.register('email')}
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={resetForm.formState.isSubmitting}
                  className="w-full rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-60"
                >
                  {resetForm.formState.isSubmitting ? 'Requesting Reset Link...' : 'Request Password Reset Link'}
                </button>
              </form>
            ) : null}

            {tab === 'confirmReset' ? (
              <form
                onSubmit={confirmResetForm.handleSubmit(onConfirmReset)}
                className="space-y-4"
                noValidate
              >
                <p className="text-xs leading-relaxed text-slate-400">
                  Choose a new password. Reset links expire after 15 minutes and can only be used once.
                </p>
                <input type="hidden" {...confirmResetForm.register('token')} />
                <FormField
                  label="New Password"
                  htmlFor="reset-new-password"
                  required
                  error={confirmResetForm.formState.errors.newPassword?.message}
                >
                  <input
                    id="reset-new-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    className={INPUT_CLASSES}
                    {...confirmResetForm.register('newPassword')}
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={confirmResetForm.formState.isSubmitting}
                  className="w-full rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-60"
                >
                  {confirmResetForm.formState.isSubmitting ? 'Resetting Password...' : 'Set New Password'}
                </button>
              </form>
            ) : null}
          </div>

          <div className="min-w-0 space-y-4 lg:col-span-5">
            <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-5">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Active Server Session
              </h2>
              {loading ? (
                <p className="mt-3 text-xs text-slate-400">Checking session cookie...</p>
              ) : user ? (
                <div className="mt-3 space-y-3">
                  <div className="rounded-lg border border-slate-800 bg-[#090E1A] p-3.5 text-xs">
                    <p className="font-medium text-slate-100">{user.fullName}</p>
                    <p className="mt-0.5 text-slate-400">{user.email}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular rounded border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] uppercase text-cyan-300">
                        Role: {user.role}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-400">
                        {user.campusId}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate('/dashboard')}
                      className="flex-1 rounded-lg border border-slate-700 bg-[#131B2E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
                    >
                      Go to Dashboard
                    </button>
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-400">
                  No active session cookie. Sign in below or register a new student account.
                </p>
              )}

              {import.meta.env.DEV ? (
                <div className="mt-4 space-y-2 border-t border-slate-800 pt-4">
                  <p className="text-[11px] font-medium text-slate-300">
                    Seeded Demo Accounts (Real Server Auth):
                  </p>
                  <div className="grid gap-2">
                    <button
                      type="button"
                      onClick={() => void quickLoginDemo('maya.chen@campus.edu', 'FindoraStudent2026!')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign In as Demo Student (Maya)
                    </button>
                    <button
                      type="button"
                      onClick={() => void quickLoginDemo('mod.safety@campus.edu', 'FindoraMod2026!')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-500/12 px-3 py-2 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign In as Demo Moderator (Alex)
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            <div className="rounded-xl border border-slate-800 bg-[#090E1A] p-4 text-[11px] leading-relaxed text-slate-400">
              <p className="font-semibold text-slate-200">Server-Side Security Active</p>
              <p className="mt-1">
                Roles cannot be escalated from the browser. Moderator endpoints verify your DB-backed session role on every request.
              </p>
              <Link to="/moderator" className="mt-2 inline-block text-cyan-300 hover:underline">
                Open Moderator Console →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
