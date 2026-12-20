import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react';
import { canEditFeature, hasFeatureAccess, type AuthUser, type MainAppPage } from '../types';
import { useLanguage } from '../context/LanguageContext';

export const onboardingStorageKey = (userId: string) => `truthlens_onboarding_done_${userId}`;

export function hasCompletedOnboarding(userId?: string | null): boolean {
  if (!userId) return true;
  try {
    return window.localStorage.getItem(onboardingStorageKey(userId)) === '1';
  } catch {
    return true;
  }
}

export function markOnboardingDone(userId?: string | null): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(onboardingStorageKey(userId), '1');
  } catch {
    /* storage unavailable */
  }
}

export function resetOnboarding(userId?: string | null): void {
  if (!userId) return;
  try {
    window.localStorage.removeItem(onboardingStorageKey(userId));
  } catch {
    /* storage unavailable */
  }
}

interface TourStep {
  id: string;
  page: MainAppPage;
  selector: string;
  title: string;
  body: string;
}

function buildRoleSteps(user: AuthUser): TourStep[] {
  const isReviewer = /\breviewer\b/i.test(user.role || '');
  const isAnalyst = /\banalyst\b/i.test(user.role || '');
  const canEditReview = canEditFeature(user, 'human_review') && !isReviewer;
  const steps: TourStep[] = [];

  if (hasFeatureAccess(user, 'dashboard')) {
    steps.push({
      id: 'dashboard',
      page: 'dashboard',
      selector: '[data-tour="nav-dashboard"]',
      title: 'Dashboard Overview',
      body: 'Start here for real-time KPI counts, severity breakdown, and trending misinformation claims tailored to your role.',
    });
  }

  if (hasFeatureAccess(user, 'live_claims')) {
    steps.push({
      id: 'live_claims',
      page: 'live_claims',
      selector: '[data-tour="live-claims-btn"]',
      title: 'Live Claims Feed',
      body: 'Incoming news and viral rumours appear here in real time. Tap any item to inspect its full timeline and sources.',
    });
  }

  if (hasFeatureAccess(user, 'investigation')) {
    steps.push({
      id: 'investigation',
      page: 'investigation',
      selector: '[data-tour="nav-investigation"]',
      title: 'Origin & Live Investigation',
      body: 'Trace where a claim appeared first, explore outlet sightings, and ask follow-up questions in the live investigation panel.',
    });
  }

  if (hasFeatureAccess(user, 'human_review')) {
    steps.push({
      id: 'human_review',
      page: 'human_review',
      selector: '[data-tour="nav-human_review"]',
      title: isReviewer ? 'Reviewer Desk (View Only)' : isAnalyst ? 'Analyst Evidence & Voting' : 'Human Review Desk',
      body: isReviewer
        ? 'You can view live claim votes and inspect Analyst evidence here. Claims accepted by Admin appear below for final classification.'
        : canEditReview
        ? 'Vote on live unclaimed news and submit verified evidence with source links for Admin review.'
        : 'Browse live claim tallies and verified evidence submitted by analysts.',
    });
  } else if (hasFeatureAccess(user, 'evidence_review')) {
    steps.push({
      id: 'evidence_review',
      page: 'evidence_review',
      selector: '[data-tour="nav-evidence_review"]',
      title: 'Evidence Review',
      body: 'Search trusted fact-check sources and inspect the records supporting or contradicting each claim.',
    });
  }

  if (steps.length < 5 && hasFeatureAccess(user, 'profile')) {
    steps.push({
      id: 'profile',
      page: 'profile',
      selector: '[data-tour="nav-profile"]',
      title: 'Your Profile & Tour Replay',
      body: 'Manage your account details, check your assigned role badge, and replay this walkthrough anytime from your Profile page.',
    });
  }

  return steps.slice(0, 5);
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface OnboardingTourProps {
  user: AuthUser;
  isOpen: boolean;
  onNavigate: (page: MainAppPage) => void;
  onClose: () => void;
}

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  user,
  isOpen,
  onNavigate,
  onClose,
}) => {
  const { tr } = useLanguage();
  const steps = useMemo(() => buildRoleSteps(user), [user]);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [transitioning, setTransitioning] = useState(false);

  const activeStep = steps[stepIdx] ?? steps[0];

  useEffect(() => {
    if (!isOpen) {
      setStepIdx(0);
      setRect(null);
    }
  }, [isOpen]);

  // Navigate to the step's page smoothly and measure its highlighted feature target
  useEffect(() => {
    if (!isOpen || !activeStep) return;
    setTransitioning(true);
    onNavigate(activeStep.page);

    const measure = () => {
      const el = document.querySelector(activeStep.selector) as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setRect({
            top: Math.max(6, r.top - 6),
            left: Math.max(6, r.left - 6),
            width: r.width + 12,
            height: r.height + 12,
          });
        } else {
          setRect(null);
        }
      } else {
        setRect(null);
      }
      setTransitioning(false);
    };

    const timer = window.setTimeout(measure, 240);
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', measure);
    };
  }, [isOpen, activeStep?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markOnboardingDone(user.id);
        onClose();
      } else if (e.key === 'ArrowRight') {
        if (stepIdx < steps.length - 1) setStepIdx((i) => i + 1);
        else {
          markOnboardingDone(user.id);
          onClose();
        }
      } else if (e.key === 'ArrowLeft' && stepIdx > 0) {
        setStepIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, stepIdx, steps.length, user.id, onClose]);

  if (!isOpen || !activeStep) return null;

  const isLast = stepIdx === steps.length - 1;
  const finishTour = () => {
    markOnboardingDone(user.id);
    onClose();
  };

  // Compute responsive dialogue box position next to the spotlight cutout
  const dialogStyle: React.CSSProperties = (() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const boxW = Math.min(360, vw - 32);

    if (!rect || vw < 640) {
      return {
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        width: `${boxW}px`,
      };
    }

    const spaceRight = vw - (rect.left + rect.width);
    const spaceBelow = vh - (rect.top + rect.height);

    if (spaceRight >= boxW + 28) {
      return {
        left: `${Math.min(vw - boxW - 16, rect.left + rect.width + 18)}px`,
        top: `${Math.max(16, Math.min(vh - 260, rect.top))}px`,
        width: `${boxW}px`,
      };
    }

    if (spaceBelow >= 240) {
      return {
        left: `${Math.max(16, Math.min(vw - boxW - 16, rect.left + rect.width / 2 - boxW / 2))}px`,
        top: `${rect.top + rect.height + 16}px`,
        width: `${boxW}px`,
      };
    }

    return {
      left: `${Math.max(16, Math.min(vw - boxW - 16, rect.left - boxW - 18))}px`,
      top: `${Math.max(16, Math.min(vh - 260, rect.top))}px`,
      width: `${boxW}px`,
    };
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr('TruthLens Guided Tour')}
      className="fixed inset-0 z-[120] transition-opacity duration-300"
    >
      {/* Semi-transparent black shade overlay (when no spotlight rect, cover full viewport) */}
      {!rect && (
        <div
          className="fixed inset-0 bg-black/55 transition-opacity duration-300"
          aria-hidden="true"
        />
      )}

      {/* Animated spotlight cutout using a huge translucent black box-shadow */}
      {rect && (
        <div
          aria-hidden="true"
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)',
          }}
          className="fixed rounded-xl border-2 border-[#FFB27A] pointer-events-none transition-all duration-300 ease-out"
        />
      )}

      {/* Very light orange dialogue box appearing next to the highlighted feature */}
      <div
        style={dialogStyle}
        className={`fixed rounded-2xl border border-[#F5B98E] bg-[#FFF4EC] text-[#1F2933] shadow-2xl p-5 space-y-4 transition-all duration-300 ease-out ${
          transitioning ? 'opacity-80 scale-[0.98]' : 'opacity-100 scale-100'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFE2CC] border border-[#F5B98E] text-[11px] font-semibold text-[#A83800]">
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {tr('Step')} {stepIdx + 1} / {steps.length}
                {user.role ? ` · ${user.role}` : ''}
              </span>
            </span>
            <h2 className="text-[17px] font-bold text-[#1A202C] leading-snug">
              {tr(activeStep.title)}
            </h2>
          </div>

          <button
            type="button"
            onClick={finishTour}
            aria-label={tr('Close tour')}
            className="p-1.5 rounded-lg text-[#7A5238] hover:text-[#1A202C] hover:bg-[#FFE2CC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[13.5px] leading-relaxed text-[#3D4852]">
          {tr(activeStep.body)}
        </p>

        {/* Progress dots */}
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {steps.map((s, idx) => (
            <span
              key={s.id}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                idx === stepIdx ? 'w-6 bg-[#C43E00]' : 'w-2 bg-[#F2C3A0]'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={finishTour}
            className="text-xs font-medium text-[#7A5238] hover:text-[#1A202C] underline-offset-2 hover:underline cursor-pointer px-1 py-1.5"
          >
            {tr('Skip tour')}
          </button>

          <div className="flex items-center gap-2">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5B08A] bg-white/80 hover:bg-white text-xs font-semibold text-[#5C361C] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tr('Back')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isLast) finishTour();
                else setStepIdx((i) => Math.min(steps.length - 1, i + 1));
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#C43E00] hover:bg-[#A33300] text-white text-xs font-semibold shadow-sm cursor-pointer transition-colors"
            >
              <span>{isLast ? tr('Finish') : tr('Next')}</span>
              {isLast ? (
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
