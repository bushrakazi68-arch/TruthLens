import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  BadgeCheck,
  Bell,
  Briefcase,
  Building2,
  CheckCircle2,
  Compass,
  Edit3,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Save,
  User as UserIcon,
  Volume2,
  X,
} from 'lucide-react';
import { canEditFeature, type AuthUser, type MainAppPage } from '../types';
import { PageHeader } from '../components/ui/PageHeader';
import { LANGUAGES, type Lang } from '../i18n/translations';
import { useLanguage } from '../context/LanguageContext';
import {
  isFactCheckerOrJournalist,
  loadAlertPreferences,
  saveAlertPreferences,
  triggerAlertCue,
  unlockAlertAudio,
  type AlertMinSeverity,
  type AlertPreferences,
  type AlertVoiceLanguage,
} from '../lib/alertCue';

interface ProfilePageProps {
  currentUser: AuthUser | null;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
  onSessionExpired?: () => void;
  onNavigate: (page: MainAppPage) => void;
  onReplayTour?: () => void;
}

const AlertPreferencesCard: React.FC<{ currentUser: AuthUser }> = ({ currentUser }) => {
  const { tr, lang } = useLanguage();
  const [prefs, setPrefs] = useState<AlertPreferences>(() => loadAlertPreferences(currentUser));
  const isPro = isFactCheckerOrJournalist(currentUser);

  useEffect(() => {
    setPrefs(loadAlertPreferences(currentUser));
  }, [currentUser.id, currentUser.role, currentUser.is_journalist]);

  const updatePrefs = (patch: Partial<AlertPreferences>) => {
    const next: AlertPreferences = { ...prefs, ...patch, explicitlySet: true };
    saveAlertPreferences(next);
    setPrefs(next);
  };

  return (
    <div className="pt-5 border-t border-[var(--border-subtle)] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-[var(--page-fg)] flex items-center gap-1.5">
          <Bell className="w-4 h-4 text-[var(--accent-primary)]" />
          <span>{tr('Alert Buzzer & Voice Cues')}</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
            {isPro ? tr('Default ON for your role') : tr('Default OFF for your role')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            unlockAlertAudio();
            triggerAlertCue(
              {
                level: 'critical',
                cueKind: 'test_critical',
                lang,
                force: true,
              },
              currentUser,
              prefs,
            );
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-sunken)] hover:border-[var(--accent-primary)]/60 text-xs font-medium text-[var(--page-fg)] cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>{tr('Test Alert')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] cursor-pointer">
          <span className="text-[var(--page-fg)] font-medium">{tr('Buzzer / Chime Sound')}</span>
          <input
            type="checkbox"
            checked={prefs.soundEnabled}
            onChange={(e) => {
              if (e.target.checked) unlockAlertAudio();
              updatePrefs({ soundEnabled: e.target.checked });
            }}
            className="accent-[#14E6B8] w-4 h-4 cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] cursor-pointer">
          <span className="text-[var(--page-fg)] font-medium">{tr('Voice Cue (Spoken)')}</span>
          <input
            type="checkbox"
            checked={prefs.voiceEnabled}
            onChange={(e) => {
              if (e.target.checked) unlockAlertAudio();
              updatePrefs({ voiceEnabled: e.target.checked });
            }}
            className="accent-[#14E6B8] w-4 h-4 cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)]">
          <span className="text-[var(--text-muted)] shrink-0">{tr('Trigger For')}</span>
          <select
            value={prefs.minSeverity}
            onChange={(e) => updatePrefs({ minSeverity: e.target.value as AlertMinSeverity })}
            className="bg-transparent text-[var(--page-fg)] font-medium outline-none cursor-pointer"
          >
            <option value="critical">{tr('Critical only')}</option>
            <option value="high">{tr('High & Critical')}</option>
            <option value="all">{tr('All severities')}</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)]">
          <span className="text-[var(--text-muted)] shrink-0">{tr('Voice Language')}</span>
          <select
            value={prefs.voiceLang}
            onChange={(e) => updatePrefs({ voiceLang: e.target.value as AlertVoiceLanguage })}
            className="bg-transparent text-[var(--page-fg)] font-medium outline-none cursor-pointer"
          >
            <option value="auto">{tr('Auto (UI language)')}</option>
            <option value="en">English</option>
            <option value="hi">हिंदी (Hindi)</option>
            <option value="te">తెలుగు (Telugu)</option>
            <option value="all">{tr('All (EN + HI + TE)')}</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-[var(--text-muted)]">{tr('Quick critical voice test:')}</span>
        {(
          [
            ['en', 'English'],
            ['hi', 'हिंदी'],
            ['te', 'తెలుగు'],
            ['all', 'EN + HI + TE'],
          ] as Array<[AlertVoiceLanguage, string]>
        ).map(([code, label]) => (
          <button
            key={code}
            type="button"
            onClick={() => {
              unlockAlertAudio();
              triggerAlertCue(
                {
                  level: 'critical',
                  cueKind: 'test_critical',
                  voiceLangOverride: code,
                  lang,
                  force: true,
                },
                currentUser,
                { ...prefs, voiceEnabled: true },
              );
            }}
            className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sunken)] hover:border-rose-500/50 hover:text-rose-400 text-[var(--page-fg)] font-medium cursor-pointer transition-colors"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};

function formatEpoch(epoch?: number): string {
  if (!epoch || epoch <= 0) return '—';
  try {
    return new Date(epoch * 1000).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function initialsOf(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  currentUser,
  onUserUpdated,
  onLogout,
  onSessionExpired,
  onNavigate,
  onReplayTour,
}) => {
  const { tr, setLang } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const [name, setName] = useState('');
  const [organization, setOrganization] = useState('');
  const [location, setLocation] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [website, setWebsite] = useState('');
  const [bio, setBio] = useState('');

  const syncFormFromUser = (u: AuthUser) => {
    setName(u.name || '');
    setOrganization(u.organization || '');
    setLocation(u.location || '');
    setPreferredLanguage(u.preferred_language || 'en');
    setWebsite(u.website || '');
    setBio(u.bio || '');
  };

  useEffect(() => {
    if (currentUser && !editing) {
      syncFormFromUser(currentUser);
    }
  }, [currentUser, editing]);

  const startEditing = () => {
    if (!currentUser) return;
    syncFormFromUser(currentUser);
    setError('');
    setSavedNotice('');
    setEditing(true);
  };

  const cancelEditing = () => {
    if (currentUser) syncFormFromUser(currentUser);
    setError('');
    setEditing(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setError('');
    setSavedNotice('');

    if (name.trim().length < 2) {
      setError(tr('Full name must be at least 2 characters.'));
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: name.trim(),
          organization: organization.trim(),
          location: location.trim(),
          preferred_language: preferredLanguage || 'en',
          website: website.trim(),
          bio: bio.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (!res.ok) {
        setError(data?.detail || data?.error || tr('Could not save profile changes.'));
        return;
      }
      if (data?.user) {
        const updated = data.user as AuthUser;
        onUserUpdated(updated);
        if (LANGUAGES.some((l) => l.code === updated.preferred_language)) {
          setLang(updated.preferred_language as Lang);
        }
        setEditing(false);
        setSavedNotice(tr('Profile saved to Neo4j.'));
      }
    } catch {
      setError(tr('Unable to reach backend to update profile.'));
    } finally {
      setSaving(false);
    }
  };

  const languageDisplay =
    LANGUAGES.find((l) => l.code === (currentUser?.preferred_language || 'en'))?.label ||
    'English (UK)';

  if (!currentUser) {
    return (
      <div className="space-y-6">
        <PageHeader
          kicker={tr('Account')}
          title={tr('User Profile')}
          subtitle={tr('Sign in or create an account to save and manage your profile.')}
        />

        <div className="max-w-xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-full bg-[var(--accent-primary)]/12 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-primary)] shrink-0">
              <UserIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[var(--page-fg)]">
                {tr('Not signed in')}
              </h2>
              <p className="text-sm text-[var(--text-muted)]">
                {tr('Sign in with Google or your email account to view and edit your profile.')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="px-5 py-2.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>{tr('Sign in or create account')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        kicker={tr('Account')}
        title={tr('User Profile')}
        subtitle={tr('Your TruthLens account and workspace details stored in Neo4j.')}
        actions={
          !editing ? (
            <button
              type="button"
              onClick={startEditing}
              className="px-4 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              <span>{tr('Edit Profile')}</span>
            </button>
          ) : undefined
        }
      />

      {savedNotice && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Profile Card */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        {/* Identity Banner */}
        <div className="p-6 sm:p-7 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {currentUser.avatar_url ? (
              <img
                src={currentUser.avatar_url}
                alt={currentUser.name}
                className="w-16 h-16 rounded-full object-cover border border-[var(--border-strong)] shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/40 flex items-center justify-center text-lg font-bold text-[var(--accent-primary)] shrink-0">
                {initialsOf(currentUser.name)}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold text-[var(--page-fg)] truncate">
                  {currentUser.name}
                </h2>
                {currentUser.professional_verified && currentUser.assigned_badge && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
                    <Award className="w-3.5 h-3.5 shrink-0" />
                    <span>{currentUser.assigned_badge}</span>
                  </span>
                )}
                {currentUser.is_journalist && !currentUser.professional_verified && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>{tr('Pending Verification')}</span>
                  </span>
                )}
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[var(--text-muted)]">
                  {currentUser.provider === 'google' ? tr('Google Account') : tr('Email Account')}
                </span>
              </div>
              <div className="text-sm text-[var(--text-muted)] truncate flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>{currentUser.email}</span>
              </div>
              {(currentUser.role || currentUser.organization) && (
                <div className="text-xs text-[var(--text-muted)]">
                  {[currentUser.role, currentUser.organization].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onReplayTour && (
              <button
                type="button"
                onClick={onReplayTour}
                className="px-3.5 py-2 rounded-lg border border-[#F5B98E] bg-[#FFF4EC] hover:bg-[#FFE6D5] text-xs font-semibold text-[#A83800] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tr('Replay Tour')}</span>
              </button>
            )}
            {!canEditFeature(currentUser, 'profile') ? (
              <span className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-medium">
                {tr('View only')}
              </span>
            ) : !editing ? (
              <button
                type="button"
                onClick={startEditing}
                className="px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-sunken)] hover:border-[var(--accent-primary)]/50 text-xs font-medium text-[var(--page-fg)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{tr('Edit Profile')}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] hover:border-rose-500/40 text-xs font-medium text-[var(--text-muted)] hover:text-rose-500 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{tr('Sign out')}</span>
            </button>
          </div>
        </div>

        {/* Body: View vs Edit Mode */}
        {editing ? (
          <form onSubmit={handleSave} className="p-6 sm:p-7 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="prof-name" className="block text-xs font-medium text-[var(--page-fg)]">
                  {tr('Full name')} *
                </label>
                <input
                  id="prof-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prof-email" className="block text-xs font-medium text-[var(--text-muted)]">
                  {tr('Email address')}
                </label>
                <input
                  id="prof-email"
                  type="email"
                  value={currentUser.email}
                  disabled
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)]/60 border border-[var(--border-subtle)] text-sm text-[var(--text-muted)] cursor-not-allowed"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prof-role-readonly" className="block text-xs font-medium text-[var(--text-muted)]">
                  {tr('Account Role')}
                </label>
                <input
                  id="prof-role-readonly"
                  type="text"
                  value={currentUser.is_journalist ? tr('Journalist (Verified Demo)') : currentUser.role || tr('Member')}
                  disabled
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)]/60 border border-[var(--border-subtle)] text-sm text-[var(--text-muted)] cursor-not-allowed"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prof-org" className="block text-xs font-medium text-[var(--page-fg)]">
                  {tr('Organization or Newsroom')}
                </label>
                <input
                  id="prof-org"
                  type="text"
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder={tr('e.g. TruthLens Desk')}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prof-location" className="block text-xs font-medium text-[var(--page-fg)]">
                  {tr('Location')}
                </label>
                <input
                  id="prof-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={tr('e.g. Mumbai, India')}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prof-lang" className="block text-xs font-medium text-[var(--page-fg)]">
                  {tr('Preferred language')}
                </label>
                <select
                  id="prof-lang"
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.native})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prof-website" className="block text-xs font-medium text-[var(--page-fg)]">
                {tr('Website or Desk URL')}
              </label>
              <input
                id="prof-website"
                type="url"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://asjadkhan.in"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prof-bio" className="block text-xs font-medium text-[var(--page-fg)]">
                {tr('Coverage Focus / Bio')}
              </label>
              <textarea
                id="prof-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder={tr('Beats, regional languages, or verification focus areas...')}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-strong)] text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={cancelEditing}
                disabled={saving}
                className="px-4 py-2 rounded-lg border border-[var(--border-strong)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--page-fg)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>{tr('Cancel')}</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-[var(--accent-fg)] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{saving ? tr('Saving...') : tr('Save Changes')}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="p-6 sm:p-7 space-y-6">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 text-sm">
              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <UserIcon className="w-3.5 h-3.5" />
                  <span>{tr('Full name')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)]">{currentUser.name || '—'}</dd>
              </div>

              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5" />
                  <span>{tr('Email address')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)] break-all">{currentUser.email || '—'}</dd>
              </div>

              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5" />
                  <span>{tr('Account Role')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)] inline-flex flex-wrap items-center gap-2">
                  {currentUser.professional_verified ? (
                    <>
                      <BadgeCheck className="w-4 h-4 text-[var(--accent-primary)]" />
                      <span>{currentUser.role || tr('Professional Journalist')}</span>
                      {currentUser.assigned_badge && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                          <Award className="w-3.5 h-3.5" />
                          <span>{currentUser.assigned_badge}</span>
                        </span>
                      )}
                    </>
                  ) : currentUser.is_journalist ? (
                    <>
                      <span>{currentUser.role || tr('Professional Journalist')}</span>
                      <span className="text-xs text-rose-600 dark:text-rose-400 font-normal">
                        ({tr('Badge pending admin review')})
                      </span>
                    </>
                  ) : (
                    <span>{currentUser.role || tr('General Citizen')}</span>
                  )}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>{tr('Organization or Newsroom')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)]">
                  {currentUser.organization || <span className="text-[var(--text-muted)] font-normal">{tr('Not set')}</span>}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{tr('Location')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)]">
                  {currentUser.location || <span className="text-[var(--text-muted)] font-normal">{tr('Not set')}</span>}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  <span>{tr('Preferred language')}</span>
                </dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)]">{languageDisplay}</dd>
              </div>

              <div className="sm:col-span-2">
                <dt className="text-xs text-[var(--text-muted)]">{tr('Website or Desk URL')}</dt>
                <dd className="mt-1 font-medium text-[var(--page-fg)]">
                  {currentUser.website ? (
                    <a
                      href={currentUser.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--accent-primary)] hover:underline break-all"
                    >
                      {currentUser.website}
                    </a>
                  ) : (
                    <span className="text-[var(--text-muted)] font-normal">{tr('Not set')}</span>
                  )}
                </dd>
              </div>

              <div className="sm:col-span-2">
                <dt className="text-xs text-[var(--text-muted)]">{tr('Coverage Focus / Bio')}</dt>
                <dd className="mt-1 text-[var(--page-fg)] leading-relaxed whitespace-pre-line">
                  {currentUser.bio || <span className="text-[var(--text-muted)]">{tr('No bio added yet. Click Edit Profile to add details.')}</span>}
                </dd>
              </div>
            </dl>

            {(currentUser.is_journalist || currentUser.professional_verified || currentUser.assigned_badge) && (
              <div className="pt-5 border-t border-[var(--border-subtle)] space-y-4">
                <div className="text-xs font-semibold text-[var(--page-fg)] flex items-center gap-1.5">
                  <BadgeCheck className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>{tr('Professional & Verification Details')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start text-sm">
                  <div>
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5" />
                      <span>{tr('Assigned Profession Badge')}</span>
                    </div>
                    <div className="mt-1 font-medium text-[var(--page-fg)]">
                      {currentUser.assigned_badge ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/35 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
                          <Award className="w-3.5 h-3.5" />
                          <span>{currentUser.assigned_badge}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-rose-600 dark:text-rose-400">{tr('Pending Admin Approval')}</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5" />
                      <span>{tr('Submitted Profession')}</span>
                    </div>
                    <div className="mt-1 font-medium text-[var(--page-fg)]">
                      {currentUser.profession || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" />
                      <span>{tr('Phone Number')}</span>
                    </div>
                    <div className="mt-1 font-medium text-[var(--page-fg)]">
                      {currentUser.phone_number || '—'}
                    </div>
                  </div>
                  {currentUser.id_card_photo && (
                    <div>
                      <div className="text-xs text-[var(--text-muted)] mb-1">{tr('ID Card Photo')}</div>
                      <img
                        src={currentUser.id_card_photo}
                        alt="Journalist ID card"
                        className="h-16 w-28 rounded-lg object-cover border border-[var(--border-strong)]"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Alert Buzzer & Voice Cue Preferences */}
            <AlertPreferencesCard currentUser={currentUser} />

            {/* Neo4j Account Metadata Footer */}
            <div className="pt-5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="text-[var(--text-muted)]">{tr('Account ID (Neo4j)')}</div>
                <div className="mt-0.5 font-mono-code text-[var(--page-fg)]">{currentUser.id}</div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">{tr('Member Since')}</div>
                <div className="mt-0.5 text-[var(--page-fg)]">{formatEpoch(currentUser.created_at)}</div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">{tr('Last Sign-In')}</div>
                <div className="mt-0.5 text-[var(--page-fg)]">{formatEpoch(currentUser.last_login_at)}</div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
