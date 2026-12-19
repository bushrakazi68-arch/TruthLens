import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Eye,
  EyeOff,
  Loader2,
  Mail,
} from 'lucide-react';
import {
  type AuthUser,
  type MainAppPage,
  type RoleDefinition,
} from '../types';
import { TruthLensEyeMark } from '../components/GlassIcons3D';
import { LanguageDropdown } from '../components/LanguageDropdown';
import {
  JournalistCredentialsFields,
  validateJournalistForm,
  type JournalistFormState,
} from '../components/JournalistCredentialsFields';
import { useLanguage } from '../context/LanguageContext';

interface AuthPageProps {
  initialError?: string;
  onAuthenticated: (user: AuthUser, expiresAt?: number | null) => void;
  onNavigate: (page: MainAppPage) => void;
}

const GoogleGIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3.01c-1.08.72-2.46 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28V6.61H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4-3.11Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.27 6.61l4 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
    />
  </svg>
);

export const AuthPage: React.FC<AuthPageProps> = ({
  initialError = '',
  onAuthenticated,
  onNavigate,
}) => {
  const { tr } = useLanguage();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [availableRoles, setAvailableRoles] = useState<RoleDefinition[]>([
    {
      id: 'role_general_citizen',
      name: 'General Citizen',
      features: ['dashboard', 'live_claims', 'investigation', 'evidence_review', 'submit_claim', 'upload_verify', 'voice_ai', 'profile'],
      requires_verification: false,
    },
    {
      id: 'role_professional_journalist',
      name: 'Professional Journalist',
      features: ['dashboard', 'live_claims', 'investigation', 'spread_intelligence', 'evidence_review', 'human_review', 'counter_narrative', 'submit_claim', 'upload_verify', 'voice_ai', 'pull_live', 'profile'],
      requires_verification: true,
    },
  ]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('role_general_citizen');
  const [journalistForm, setJournalistForm] = useState<JournalistFormState>({
    idCardPhoto: '',
    idCardFileName: '',
    phoneNumber: '',
    location: '',
    profession: '',
    organization: '',
  });
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState(initialError);

  const selectedRole =
    availableRoles.find((r) => r.id === selectedRoleId) || availableRoles[0];
  const needsVerification = Boolean(
    selectedRole?.requires_verification || selectedRole?.id === 'role_professional_journalist',
  );

  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  useEffect(() => {
    fetch('/api/auth/config', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.google_enabled === 'boolean') {
          setGoogleEnabled(data.google_enabled);
        }
      })
      .catch(() => setGoogleEnabled(false));
  }, []);

  useEffect(() => {
    if (mode !== 'register') return;
    fetch('/api/auth/roles', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.roles) && data.roles.length > 0) {
          setAvailableRoles(data.roles as RoleDefinition[]);
          setSelectedRoleId((curr) =>
            data.roles.some((r: RoleDefinition) => r.id === curr) ? curr : data.roles[0].id,
          );
        }
      })
      .catch(() => {});
  }, [mode]);

  const switchMode = (nextMode: 'signin' | 'register') => {
    setMode(nextMode);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError(tr('Enter your email address and password.'));
      return;
    }

    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError(tr('Please enter your full name (at least 2 characters).'));
        return;
      }
      if (needsVerification) {
        const jErr = validateJournalistForm(journalistForm, tr);
        if (jErr) {
          setError(jErr);
          return;
        }
      }
      if (password.length < 8) {
        setError(tr('Password must be at least 8 characters long.'));
        return;
      }
      if (password !== confirmPassword) {
        setError(tr('Passwords do not match.'));
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? {
              name: name.trim(),
              email: cleanEmail,
              password,
              role_id: selectedRole?.id || '',
              is_journalist: needsVerification,
              id_card_photo: needsVerification ? journalistForm.idCardPhoto : '',
              phone_number: needsVerification ? journalistForm.phoneNumber.trim() : '',
              location: needsVerification ? journalistForm.location.trim() : '',
              profession: needsVerification ? journalistForm.profession.trim() : '',
              organization: needsVerification ? journalistForm.organization.trim() : '',
            }
          : { email: cleanEmail, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || data?.error || tr('Unable to complete request. Please try again.'));
        return;
      }
      if (data?.user) {
        onAuthenticated(data.user as AuthUser, typeof data.expires_at === 'number' ? data.expires_at : null);
      }
    } catch {
      setError(tr('Unable to reach the authentication server. Please verify the backend is running.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleContinue = () => {
    setError('');
    window.location.href = '/api/auth/google/start';
  };

  return (
    <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] relative overflow-x-hidden flex flex-col">
      {/* Subtle sculpted horizon wave curves matching landing theme */}
      <div
        className="ln-wave pointer-events-none absolute inset-x-0 top-[220px] h-[420px] overflow-hidden opacity-75"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 1440 420"
          preserveAspectRatio="none"
          className="w-full h-full"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M-60,310 C220,165 560,210 880,145 C1150,90 1320,175 1500,115 L1500,420 L-60,420 Z"
            fill="var(--ln-wave-a)"
            opacity="0.7"
          />
          <path
            d="M-60,360 C310,235 660,295 1020,215 C1240,165 1380,220 1500,185 L1500,420 L-60,420 Z"
            fill="var(--ln-wave-b)"
            opacity="0.7"
          />
        </svg>
      </div>

      {/* Minimal Top Bar */}
      <header className="relative z-20 w-full border-b border-[var(--ln-line)] bg-[var(--ln-bar)] backdrop-blur-md">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--ln-body)] hover:text-[var(--ln-heading)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{tr('Back to home')}</span>
            </button>
            <span className="h-4 w-px bg-[var(--ln-line)] hidden sm:inline-block" />
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="hidden sm:flex items-center gap-2 cursor-pointer focus:outline-none"
            >
              <TruthLensEyeMark className="w-7 h-7 shrink-0" />
              <span className="text-[17px] font-bold tracking-tight text-[var(--ln-heading)]">
                Truth<span className="text-[var(--ln-accent)]">Lens</span>
              </span>
            </button>
          </div>
          <LanguageDropdown variant="hero" />
        </div>
      </header>

      {/* Main Centered Auth Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-[440px]">
          <div className="hero-glass-card rounded-2xl p-6 sm:p-8 border border-[var(--ln-line-strong)]">
            <div className="space-y-6">
                {/* Brand & Heading */}
                <div className="text-center space-y-2">
                  <div className="inline-flex items-center justify-center gap-2 mb-1 sm:hidden">
                    <TruthLensEyeMark className="w-7 h-7" />
                    <span className="text-[18px] font-bold tracking-tight text-[var(--ln-heading)]">
                      Truth<span className="text-[var(--ln-accent)]">Lens</span>
                    </span>
                  </div>
                  <h1 className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[var(--ln-heading)]">
                    {mode === 'signin' ? tr('Sign in to TruthLens') : tr('Create your account')}
                  </h1>
                  <p className="text-[13.5px] text-[var(--ln-body)] leading-relaxed">
                    {mode === 'signin'
                      ? tr('Access live claim verification, evidence review, and investigation tools.')
                      : tr('Register to manage claims, review evidence, and track breaking stories.')}
                  </p>
                </div>

                {/* Segmented Mode Tabs */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--ln-panel)] border border-[var(--ln-line)]">
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className={`py-2 rounded-lg text-[13.5px] font-semibold transition-all cursor-pointer ${
                      mode === 'signin'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--ln-body)] hover:text-[var(--ln-heading)]'
                    }`}
                  >
                    {tr('Sign in')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`py-2 rounded-lg text-[13.5px] font-semibold transition-all cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--ln-body)] hover:text-[var(--ln-heading)]'
                    }`}
                  >
                    {tr('Create account')}
                  </button>
                </div>

                {/* Error Alert */}
                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-700 dark:text-rose-300 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{error}</span>
                  </div>
                )}

                {/* Google OAuth Button */}
                <div>
                  <button
                    type="button"
                    onClick={handleGoogleContinue}
                    className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-50 text-[#0B1924] border border-slate-300 font-semibold text-[14px] inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
                  >
                    <GoogleGIcon className="w-4 h-4 shrink-0" />
                    <span>{tr('Continue with Google')}</span>
                  </button>
                  {googleEnabled === false && (
                    <p className="mt-1.5 text-[11.5px] text-[var(--ln-muted)] text-center">
                      {tr('Google Sign-In activates once GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are added to .env.')}
                    </p>
                  )}
                </div>

                {/* Divider */}
                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-[var(--ln-line)]" />
                  <span className="mx-3 text-[11.5px] text-[var(--ln-muted)]">
                    {tr('or continue with email')}
                  </span>
                  <div className="flex-grow border-t border-[var(--ln-line)]" />
                </div>

                {/* Local Sign In / Registration Form */}
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                  {mode === 'register' && (
                    <>
                      <div className="space-y-1.5">
                        <label htmlFor="auth-name" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                          {tr('Full name')}
                        </label>
                        <input
                          id="auth-name"
                          type="text"
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={tr('First name Middle name Last name')}
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                        />
                      </div>

                      {/* Dynamic Role Selector synced live from Admin Panel */}
                      <div className="rounded-xl border border-[var(--ln-line-strong)] bg-[var(--ln-panel)] p-3.5 space-y-3">
                        <div className="space-y-1.5">
                          <label htmlFor="auth-role-select" className="text-[13px] font-semibold text-[var(--ln-heading)] flex items-center gap-1.5">
                            <BadgeCheck className="w-4 h-4 text-[var(--ln-accent)] shrink-0" />
                            <span>{tr('Select Account Role')}</span>
                          </label>
                          <select
                            id="auth-role-select"
                            value={selectedRole?.id || ''}
                            onChange={(e) => {
                              setSelectedRoleId(e.target.value);
                              setError('');
                            }}
                            className="w-full px-3 py-2.5 rounded-lg bg-[var(--ln-bar)] border border-[var(--ln-line-strong)] text-[13.5px] font-medium text-[var(--ln-heading)] focus:outline-none focus:border-[#14E6B8] cursor-pointer"
                          >
                            {availableRoles.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {needsVerification && (
                          <div className="pt-3 border-t border-[var(--ln-line)]">
                            <JournalistCredentialsFields
                              idPrefix="auth"
                              value={journalistForm}
                              onChange={(patch) => setJournalistForm((prev) => ({ ...prev, ...patch }))}
                              onError={setError}
                            />

                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="auth-email" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                      {tr('Email address')}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@organization.org"
                        className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[#14E6B8] transition-colors"
                      />
                      <Mail className="w-4 h-4 text-[var(--ln-muted)] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="auth-password" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                      {tr('Password')}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? tr('At least 8 characters') : tr('Enter your password')}
                        className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? tr('Hide password') : tr('Show password')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--ln-muted)] hover:text-[var(--ln-heading)] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-confirm-password"
                        className="block text-[12.5px] font-medium text-[var(--ln-strong)]"
                      >
                        {tr('Confirm password')}
                      </label>
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={tr('Re-enter your password')}
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-[var(--accent-fg)] font-semibold text-[14.5px] inline-flex items-center justify-center gap-2 shadow-[0_10px_28px_-6px_rgba(var(--accent-rgb),0.4)] transition-all cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{mode === 'signin' ? tr('Signing in...') : tr('Creating account...')}</span>
                      </>
                    ) : (
                      <>
                        <span>{mode === 'signin' ? tr('Sign in') : tr('Create account')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Bottom Switch Link */}
                <p className="text-center text-[13px] text-[var(--ln-body)]">
                  {mode === 'signin' ? (
                    <>
                      {tr("Don't have an account?")}{' '}
                      <button
                        type="button"
                        onClick={() => switchMode('register')}
                        className="text-[var(--ln-accent)] font-semibold hover:underline cursor-pointer"
                      >
                        {tr('Create one')}
                      </button>
                    </>
                  ) : (
                    <>
                      {tr('Already have an account?')}{' '}
                      <button
                        type="button"
                        onClick={() => switchMode('signin')}
                        className="text-[var(--ln-accent)] font-semibold hover:underline cursor-pointer"
                      >
                        {tr('Sign in')}
                      </button>
                    </>
                  )}
                </p>
              </div>
          </div>
        </div>
      </main>
    </div>
  );
};
