import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Loader2,
  LogOut,
  Shield,
  Sparkles,
  User,
} from 'lucide-react';
import {
  summarizeRoleAccess,
  type AuthUser,
  type MainAppPage,
  type RoleDefinition,
  type WebsiteFeatureInfo,
} from '../types';
import { TruthLensEyeMark } from '../components/GlassIcons3D';
import { LanguageDropdown } from '../components/LanguageDropdown';
import {
  JournalistCredentialsFields,
  validateJournalistForm,
  type JournalistFormState,
} from '../components/JournalistCredentialsFields';
import { useLanguage } from '../context/LanguageContext';

interface RoleSelectionPageProps {
  currentUser: AuthUser | null;
  onRoleSelected: (user: AuthUser, expiresAt?: number | null) => void;
  onLogout: () => Promise<void>;
  onNavigate: (page: MainAppPage) => void;
}

const DEFAULT_ROLES: RoleDefinition[] = [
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
];

export const RoleSelectionPage: React.FC<RoleSelectionPageProps> = ({
  currentUser,
  onRoleSelected,
  onLogout,
  onNavigate,
}) => {
  const { tr } = useLanguage();
  const [roles, setRoles] = useState<RoleDefinition[]>(DEFAULT_ROLES);
  const [featureInfo, setFeatureInfo] = useState<WebsiteFeatureInfo[]>([]);
  const [loadingRoles, setLoadingRoles] = useState(true);
  const [verificationRole, setVerificationRole] = useState<RoleDefinition | null>(null);
  const [journalistForm, setJournalistForm] = useState<JournalistFormState>({
    idCardPhoto: currentUser?.id_card_photo || '',
    idCardFileName: currentUser?.id_card_photo ? 'Uploaded ID card' : '',
    phoneNumber: currentUser?.phone_number || '',
    location: currentUser?.location || '',
    profession: currentUser?.profession || '',
    organization: currentUser?.organization || '',
  });
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/auth/roles', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (Array.isArray(data?.roles) && data.roles.length > 0) {
          setRoles(data.roles as RoleDefinition[]);
        }
        if (Array.isArray(data?.available_features)) {
          setFeatureInfo(data.available_features as WebsiteFeatureInfo[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingRoles(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!currentUser) {
    return (
      <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] flex items-center justify-center p-6">
        <div className="hero-glass-card rounded-2xl p-7 max-w-md w-full text-center space-y-4">
          <p className="text-sm text-[var(--ln-body)]">
            {tr('Please sign in first to select your role.')}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="px-5 py-2.5 rounded-lg bg-[#14E6B8] text-[#04211A] text-sm font-semibold cursor-pointer"
          >
            {tr('Go to Sign in')}
          </button>
        </div>
      </div>
    );
  }

  const submitRole = async (role: RoleDefinition) => {
    setError('');
    const needsVerif = Boolean(
      role.requires_verification || role.id === 'role_professional_journalist',
    );
    if (needsVerif) {
      const err = validateJournalistForm(journalistForm, tr);
      if (err) {
        setError(err);
        return;
      }
    }
    setSubmittingId(role.id);
    try {
      const payload = needsVerif
        ? {
            role_id: role.id,
            account_type: 'journalist',
            id_card_photo: journalistForm.idCardPhoto,
            phone_number: journalistForm.phoneNumber.trim(),
            location: journalistForm.location.trim(),
            profession: journalistForm.profession.trim(),
            organization: journalistForm.organization.trim(),
          }
        : {
            role_id: role.id,
            account_type: role.id === 'role_general_citizen' ? 'citizen' : '',
          };

      const res = await fetch('/api/auth/select-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Could not save your role selection.'));
        return;
      }
      if (data?.user) {
        onRoleSelected(data.user as AuthUser, typeof data.expires_at === 'number' ? data.expires_at : null);
      }
    } catch {
      setError(tr('Unable to reach TruthLens server. Please try again.'));
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] relative overflow-x-hidden flex flex-col">
      {/* Top Bar */}
      <header className="relative z-20 border-b border-[var(--ln-line)] bg-[var(--ln-bar)] backdrop-blur-md">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-[68px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <TruthLensEyeMark className="w-7 h-7 shrink-0" />
            <span className="text-[18px] font-bold tracking-tight text-[var(--ln-heading)]">
              Truth<span className="text-[var(--ln-accent)]">Lens</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <LanguageDropdown variant="hero" />
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--ln-line-strong)] bg-[var(--ln-hover)] text-xs font-medium text-[var(--ln-strong)] hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{tr('Sign out')}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[920px] hero-glass-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#14E6B8]/35 bg-[#14E6B8]/10 text-xs font-medium text-[var(--ln-accent)]">
              <span>{tr('Signed in as')}</span>
              <strong className="text-[var(--ln-heading)]">{currentUser.name}</strong>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[var(--ln-heading)]">
              {verificationRole
                ? tr(`Complete your ${verificationRole.name} Verification Details`)
                : tr('Choose how you want to continue')}
            </h1>
            <p className="text-sm text-[var(--ln-body)] max-w-xl mx-auto">
              {verificationRole
                ? tr(
                    'All five credential fields are required. Your details are sent encrypted to TruthLens Admin for verification and profession badge approval.',
                  )
                : tr('Select one of the active TruthLens roles below to enter the workspace.')}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-400 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {verificationRole ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitRole(verificationRole);
              }}
              className="space-y-5"
              noValidate
            >
              <div className="rounded-xl border border-[var(--ln-line-strong)] bg-[var(--ln-panel)] p-4 sm:p-5">
                <JournalistCredentialsFields
                  idPrefix="rolesel"
                  value={journalistForm}
                  onChange={(patch) => setJournalistForm((prev) => ({ ...prev, ...patch }))}
                  onError={setError}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setVerificationRole(null);
                    setError('');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[var(--ln-line-strong)] text-xs font-medium text-[var(--ln-body)] hover:text-[var(--ln-heading)] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{tr('Change role')}</span>
                </button>

                <button
                  type="submit"
                  disabled={submittingId !== null}
                  className="px-6 py-2.5 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] disabled:opacity-60 text-[#04211A] text-sm font-semibold inline-flex items-center gap-2 shadow-[0_10px_28px_-6px_rgba(20,230,184,0.4)] cursor-pointer"
                >
                  {submittingId === verificationRole.id ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{tr('Saving credentials...')}</span>
                    </>
                  ) : (
                    <>
                      <span>{tr(`Submit & Continue as ${verificationRole.name}`)}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              {loadingRoles && (
                <div className="text-xs text-[var(--ln-muted)] text-center inline-flex items-center justify-center gap-1.5 w-full">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{tr('Syncing configured roles...')}</span>
                </div>
              )}

              <div className={`grid grid-cols-1 ${roles.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2'} gap-4`}>
                {roles.map((role) => {
                  const needsVerif = Boolean(
                    role.requires_verification || role.id === 'role_professional_journalist',
                  );
                  const isCitizen = role.id === 'role_general_citizen';
                  const isCustom = !isCitizen && role.id !== 'role_professional_journalist';
                  const stats = summarizeRoleAccess(role);
                  const isSubmitting = submittingId === role.id;

                  return (
                    <button
                      key={role.id}
                      type="button"
                      disabled={submittingId !== null}
                      onClick={() => {
                        setError('');
                        if (needsVerif) {
                          setVerificationRole(role);
                        } else {
                          void submitRole(role);
                        }
                      }}
                      className={`group text-left rounded-2xl border p-6 flex flex-col justify-between gap-5 transition-all cursor-pointer disabled:opacity-60 ${
                        needsVerif
                          ? 'border-[#14E6B8]/40 hover:border-[#14E6B8] bg-[#14E6B8]/[0.05]'
                          : 'border-[var(--ln-line-strong)] hover:border-[#14E6B8]/60 bg-[var(--ln-panel)]'
                      }`}
                    >
                      <div className="space-y-3">
                        <div
                          className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
                            needsVerif
                              ? 'bg-[#14E6B8]/18 border-[#14E6B8]/45 text-[#14E6B8]'
                              : isCitizen
                              ? 'bg-sky-500/15 border-sky-400/35 text-sky-400'
                              : 'bg-indigo-500/15 border-indigo-400/35 text-indigo-300'
                          }`}
                        >
                          {needsVerif ? (
                            <BadgeCheck className="w-5 h-5" />
                          ) : isCitizen ? (
                            <User className="w-5 h-5" />
                          ) : (
                            <Sparkles className="w-5 h-5" />
                          )}
                        </div>

                        <div>
                          <h2 className="text-[17px] font-semibold text-[var(--ln-heading)] group-hover:text-[var(--ln-accent)] transition-colors">
                            {isCitizen ? tr('Continue as Civilian') : tr(`Continue as ${role.name}`)}
                          </h2>
                          <p
                            className={`text-xs mt-0.5 flex items-center gap-1 ${
                              needsVerif ? 'text-[var(--ln-accent)]' : 'text-[var(--ln-muted)]'
                            }`}
                          >
                            {needsVerif ? (
                              <>
                                <Shield className="w-3 h-3" />
                                <span>{tr('Requires ID & workplace form')}</span>
                              </>
                            ) : (
                              <span>
                                {isCitizen
                                  ? `${role.name} · ${stats.total} ${tr('features')}`
                                  : `${stats.viewEdit} ${tr('view & edit')}${stats.viewOnly ? ` · ${stats.viewOnly} ${tr('view only')}` : ''}`}
                              </span>
                            )}
                          </p>
                        </div>

                        <p className="text-[12.5px] text-[var(--ln-body)] leading-relaxed">
                          {needsVerif
                            ? tr(
                                'Fill your ID card photo, phone, location, profession, and workplace details to unlock journalist review and badge verification.',
                              )
                            : isCitizen
                            ? tr(
                                'Access the Dashboard, browse live claims, upload media/files for verification, and ask questions via Voice AI.',
                              )
                            : tr(
                                `Configured custom role with ${stats.total} authorized TruthLens feature(s).`,
                              )}
                        </p>

                        {(isCustom || featureInfo.length > 0) && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {role.features.slice(0, 6).map((fid) => {
                              const label = featureInfo.find((f) => f.id === fid)?.label || fid;
                              const viewOnly = role.feature_permissions?.[fid] === 'view';
                              return (
                                <span
                                  key={fid}
                                  className={`px-2 py-0.5 rounded text-[10px] border ${
                                    viewOnly
                                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-300'
                                      : 'border-[var(--ln-line-strong)] bg-white/[0.03] text-[var(--ln-muted)]'
                                  }`}
                                >
                                  {label}
                                  {viewOnly ? ` (${tr('View')})` : ''}
                                </span>
                              );
                            })}
                            {role.features.length > 6 && (
                              <span className="px-2 py-0.5 rounded text-[10px] text-[var(--ln-muted)]">
                                +{role.features.length - 6} {tr('more')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="pt-3 border-t border-[var(--ln-line)] flex items-center justify-between text-xs font-semibold text-[#14E6B8]">
                        <span>
                          {isSubmitting
                            ? tr('Continuing...')
                            : needsVerif
                            ? tr(`Fill ${role.name} Form`)
                            : isCitizen
                            ? tr('Enter as Civilian')
                            : tr(`Enter as ${role.name}`)}
                        </span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
