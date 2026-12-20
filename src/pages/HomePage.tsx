import React from 'react';
import {
  ArrowRight,
  Play,
  Radar,
  Network,
  TrendingUp,
} from 'lucide-react';
import { MainAppPage, type AuthUser } from '../types';
import { FeedNavbar } from '../components/FeedNavbar';
import { Globe3D } from '../components/Globe3D';
import { GlassLayers3D, GlassNetwork3D, GlassShield3D } from '../components/GlassIcons3D';
const MethodologyWorkflow = React.lazy(() =>
  import('../components/MethodologyWorkflow').then((m) => ({
    default: m.MethodologyWorkflow,
  })),
);
import { useLanguage } from '../context/LanguageContext';

interface HomePageProps {
  setPage: (page: MainAppPage) => void;
  onExplorePlatform?: () => void;
  onOpenIngestModal?: () => void;
  backendOnline?: boolean;
  claimsCount?: number;
  evidenceCount?: number;
  currentUser?: AuthUser | null;
}

export const HomePage: React.FC<HomePageProps> = ({
  setPage,
  onExplorePlatform,
  currentUser = null,
}) => {
  const { tr } = useLanguage();
  const globeWrapRef = React.useRef<HTMLDivElement | null>(null);
  const brandWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [introPhase, setIntroPhase] = React.useState<'intro' | 'moving' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done';
    if (
      window.innerWidth < 768 ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      window.scrollY > 80
    ) {
      return 'done';
    }
    return 'intro';
  });
  const [introOffsets, setIntroOffsets] = React.useState<{
    ready: boolean;
    globeTransform: string;
    brandTransform: string;
  }>({
    ready: false,
    globeTransform: 'translate3d(0px, 0px, 0px) scale(1)',
    brandTransform: 'translate3d(0px, 0px, 0px) scale(1)',
  });

  React.useLayoutEffect(() => {
    if (introPhase !== 'intro') return;
    const globeEl = globeWrapRef.current;
    const brandEl = brandWrapRef.current;
    if (!globeEl || !brandEl) {
      setIntroPhase('done');
      return;
    }

    const globeRect = globeEl.getBoundingClientRect();
    const brandRect = brandEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const targetGlobeCenterY = vh / 2 - Math.min(36, vh * 0.055);
    const globeDx = Math.round(vw / 2 - (globeRect.left + globeRect.width / 2));
    const globeDy = Math.round(targetGlobeCenterY - (globeRect.top + globeRect.height / 2));

    const brandScale = vw < 640 ? 1.32 : 1.52;
    const rawBrandCenterY = targetGlobeCenterY + globeRect.height * 0.46 + 18;
    const targetBrandCenterY = Math.min(vh - 44, rawBrandCenterY);
    const brandDx = Math.round(vw / 2 - (brandRect.left + brandRect.width / 2));
    const brandDy = Math.round(targetBrandCenterY - (brandRect.top + brandRect.height / 2));

    setIntroOffsets({
      ready: true,
      globeTransform: `translate3d(${globeDx}px, ${globeDy}px, 0) scale(1)`,
      brandTransform: `translate3d(${brandDx}px, ${brandDy}px, 0) scale(${brandScale})`,
    });
  }, []);

  React.useEffect(() => {
    if (introPhase === 'done') return;
    const moveTimer = window.setTimeout(() => {
      setIntroPhase('moving');
    }, 2000);
    const doneTimer = window.setTimeout(() => {
      setIntroPhase('done');
    }, 3400);
    return () => {
      window.clearTimeout(moveTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  const introHidden = introPhase === 'intro';

  const globeIntroStyle: React.CSSProperties | undefined =
    introPhase === 'done'
      ? undefined
      : introPhase === 'intro'
      ? {
          opacity: introOffsets.ready ? 1 : 0,
          transform: introOffsets.globeTransform,
          transition: 'none',
        }
      : {
          opacity: 1,
          transform: 'translate3d(0px, 0px, 0) scale(1)',
          transition: 'transform 1350ms cubic-bezier(0.16, 1, 0.3, 1)',
        };

  const brandIntroStyle: React.CSSProperties | undefined =
    introPhase === 'done'
      ? undefined
      : introPhase === 'intro'
      ? {
          opacity: introOffsets.ready ? 1 : 0,
          transform: introOffsets.brandTransform,
          transformOrigin: 'center center',
          transition: 'none',
        }
      : {
          opacity: 1,
          transform: 'translate3d(0px, 0px, 0) scale(1)',
          transformOrigin: 'center center',
          transition: 'transform 1350ms cubic-bezier(0.16, 1, 0.3, 1)',
        };

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const heroStats: Array<{ value: string; label: string }> = [
    { value: '20/20', label: 'Detector Accuracy' },
    { value: '81', label: 'Automated Tests Pass' },
    { value: '4 Agents', label: 'Autonomous State Graph' },
    { value: 'SHA-256', label: 'Tamper-Evident Chain' },
  ];

  const globeCallouts: Array<{
    page: MainAppPage;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    position: string;
  }> = [
    {
      page: 'live_claims',
      title: 'Detector Agent',
      subtitle: 'Scores severity & routes 9+ claims',
      icon: <Radar className="w-[18px] h-[18px]" />,
      position: 'top-6 right-0 lg:-right-2',
    },
    {
      page: 'investigation',
      title: 'Origin Tracer',
      subtitle: 'Neo4j earliest sighting graph',
      icon: <Network className="w-[18px] h-[18px]" />,
      position: 'top-1/2 -translate-y-1/2 right-0 lg:-right-4',
    },
    {
      page: 'spread_intelligence',
      title: 'Spread & RAG',
      subtitle: 'Explainable R0 & cited drafts',
      icon: <TrendingUp className="w-[18px] h-[18px]" />,
      position: 'bottom-16 right-2 lg:right-0',
    },
  ];

  const capabilityCards: Array<{
    page: MainAppPage;
    title: string;
    description: string;
    graphic: React.ReactNode;
  }> = [
    {
      page: 'dashboard',
      title: 'Step-by-step workflow',
      description:
        'Separate stages flag suspicious claims, trace their path, and prepare sourced replies.',
      graphic: <GlassLayers3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'investigation',
      title: 'Clear reasoning',
      description:
        'See why a claim was flagged, which outlets shared it, and which records support the finding.',
      graphic: <GlassNetwork3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'counter_narrative',
      title: 'Human review first',
      description:
        'Analysts inspect the evidence and sign off before any correction goes out.',
      graphic: <GlassShield3D className="w-[74px] h-[74px] shrink-0" />,
    },
  ];

  return (
    <div className="min-h-screen hero-atmosphere hero-flat text-[var(--ln-heading)] relative overflow-x-hidden flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[var(--accent-primary)] focus:text-[var(--accent-fg)] focus:text-sm focus:font-semibold"
      >
        {tr('Skip to main content')}
      </a>

      {/* Top Navigation */}
      <FeedNavbar
        onSelectPage={setPage}
        brandRef={brandWrapRef}
        brandStyle={brandIntroStyle}
        introHidden={introHidden}
      />

      <main id="main-content" className="relative z-10 max-w-[1280px] w-full mx-auto px-4 sm:px-6 flex-1">
        {/* Viewport 1: hero */}
        <div className="min-h-[calc(100vh-76px)] flex flex-col justify-center py-6 sm:py-8">
          <section className="grid grid-cols-1 lg:grid-cols-12 items-center gap-8 lg:gap-6">
            {/* Left editorial column */}
            <div
              className={`lg:col-span-6 flex flex-col gap-6 z-10 ${
                introHidden
                  ? 'opacity-0 translate-y-2 pointer-events-none'
                  : 'opacity-100 translate-y-0 transition-[opacity,transform] duration-[1100ms] ease-out'
              }`}
            >
              <div className="inline-flex items-center gap-2 self-start rounded-full bg-[var(--bg-surface)] border border-[var(--ln-line)] px-4 py-1.5 shadow-sm">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[var(--brand-orange)]" aria-hidden="true" />
                <span className="text-[12px] font-medium tracking-[0.2px] text-[var(--ln-body)]">
                  {tr('Misinformation Intelligence Platform')}
                </span>
              </div>

              <h1 className="font-display text-[34px] leading-[38px] sm:text-[48px] sm:leading-[54px] xl:text-[64px] xl:leading-[68px] font-bold tracking-[-0.03em] text-[var(--ln-heading)] text-balance">
                {tr('We Trace Claims')}
                <br />
                <span className="text-[var(--ln-accent)]">{tr('Before They Spread')}</span>
              </h1>

              <p className="text-[16px] sm:text-[17px] leading-[26px] text-[var(--ln-body)] max-w-[520px] font-normal text-pretty">
                {tr('Follow how a rumour spreads, check the evidence behind it, and trace where it started.')}
              </p>

              <div
                aria-label="TruthLens at a glance"
                className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 sm:gap-y-0 max-w-[600px] border-t border-[var(--ln-line)] pt-5 sm:divide-x divide-[var(--ln-line)]"
              >
                {heroStats.map((stat) => (
                  <div key={stat.value} className="pr-3 sm:px-3 sm:first:pl-0">
                    <div className="font-display text-[18px] sm:text-[19px] whitespace-nowrap font-semibold leading-tight text-[var(--ln-heading)]">
                      {stat.value}
                    </div>
                    <div className="text-[13px] leading-snug text-[var(--ln-muted)] mt-1">{tr(stat.label)}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => {
                    if (onExplorePlatform) {
                      onExplorePlatform();
                    } else {
                      setPage(currentUser ? 'dashboard' : 'auth');
                    }
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] px-7 py-3.5 text-[14px] font-medium transition-all cursor-pointer w-full sm:w-auto"
                >
                  <span>{tr('Explore the platform')}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => scrollTo('methodology')}
                  className="group inline-flex items-center justify-center sm:justify-start gap-3 rounded-full px-3 py-2 text-[var(--ln-heading)] hover:text-[var(--ln-accent)] transition-colors cursor-pointer w-full sm:w-auto"
                >
                  <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--bg-surface)] border border-[var(--ln-line)] text-[var(--ln-accent)] shadow-sm">
                    <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
                  </span>
                  <span className="text-[14px] font-medium">{tr('View methodology')}</span>
                </button>
              </div>
            </div>

            {/* Right: 3D globe stage with orbit rings */}
            <div className="lg:col-span-6 relative stage-3d flex items-center justify-center min-h-[360px] lg:min-h-[520px]">
              <div
                className={`absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity duration-700 ${
                  introHidden ? 'opacity-0' : 'opacity-100'
                }`}
                aria-hidden="true"
              >
                <div className="w-[320px] h-[320px] sm:w-[420px] sm:h-[420px] rounded-full border border-[rgba(var(--brand-orange-rgb),0.4)] orbit-ring-1" />
              </div>
              <div
                className={`absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity duration-700 ${
                  introHidden ? 'opacity-0' : 'opacity-100'
                }`}
                aria-hidden="true"
              >
                <div className="w-[270px] h-[270px] sm:w-[350px] sm:h-[350px] rounded-full border border-[var(--ln-line-strong)] orbit-ring-2" />
              </div>
              <div
                ref={globeWrapRef}
                style={globeIntroStyle}
                className={`relative flex items-center justify-center will-change-transform ${
                  introHidden ? 'pointer-events-none' : ''
                }`}
              >
                <Globe3D revolving />
              </div>

              {/* Floating labels around the globe */}
              <div
                className={`hidden sm:block transition-opacity duration-700 ${
                  introHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
                }`}
              >
                <div className="absolute top-10 left-0 z-20 hidden xl:flex items-center gap-3 rounded-lg glass-surface border border-[var(--ln-line)] px-4 py-2.5 shadow-sm pointer-events-none">
                  <span className="inline-block w-2 h-2 rounded-full bg-[var(--brand-orange)]" aria-hidden="true" />
                  <div className="flex flex-col">
                    <span className="font-mono text-[12px] text-[var(--ln-heading)]">{tr('LIVE NEWS INGEST')}</span>
                    <span className="text-[12px] text-[var(--ln-muted)]">
                      {tr('NewsAPI • YouTube v3 • Hindi & Marathi RSS')}
                    </span>
                  </div>
                </div>
                {globeCallouts.map((c) => (
                  <button
                    key={c.title}
                    type="button"
                    onClick={() => setPage(c.page)}
                    className={`absolute z-20 flex items-center gap-3 max-w-[260px] text-left rounded-lg glass-surface border border-[var(--ln-line)] p-3 shadow-sm hover:-translate-y-1 hover:border-[var(--accent-primary)] transition-transform cursor-pointer ${c.position}`}
                  >
                    <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[var(--accent-tint)] text-[var(--ln-accent)] shrink-0">
                      {c.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-display text-[15px] font-semibold text-[var(--ln-heading)]">
                        {tr(c.title)}
                      </span>
                      <span className="block text-[12.5px] leading-snug text-[var(--ln-muted)]">
                        {tr(c.subtitle)}
                      </span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--ln-muted)] shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 3-column capability cards */}
          <section
            className={`mt-5 grid grid-cols-1 md:grid-cols-3 gap-5 ${
              introHidden
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 transition-opacity duration-[1100ms] ease-out'
            }`}
          >
            {capabilityCards.map((card) => (
              <button
                key={card.title}
                type="button"
                onClick={() => setPage(card.page)}
                className="group tilt-card rounded-lg bg-[var(--bg-surface)] border border-[var(--ln-line)] px-6 py-5 flex items-center gap-5 text-left shadow-sm cursor-pointer"
              >
                {card.graphic}
                <div className="min-w-0">
                  <h2 className="font-display text-[18px] font-semibold text-[var(--ln-heading)] group-hover:text-[var(--ln-accent)] transition-colors">
                    {tr(card.title)}
                  </h2>
                  <p className="text-[14px] leading-[21px] text-[var(--ln-body)] mt-1.5">
                    {tr(card.description)}
                  </p>
                </div>
              </button>
            ))}
          </section>
        </div>

        <section id="about" className="py-16 scroll-mt-20 border-t border-[var(--ln-line)]">
          <div className="max-w-[760px]">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--ln-accent)]">
              {tr('About us')}
            </span>
            <h2 className="font-display text-[30px] sm:text-[36px] font-semibold tracking-tight text-[var(--ln-heading)] mt-3">
              {tr('Built to slow down false claims')}
            </h2>
            <p className="text-[16px] leading-[27px] text-[var(--ln-body)] mt-4">
              {tr(
                'TruthLens is a multi-agent platform that helps analysts catch misleading claims early, trace where they started, and see how fast they are spreading. Every correction is grounded in published fact-checks and reviewed by a person before it goes out.',
              )}
            </p>
          </div>
        </section>

        <React.Suspense fallback={<div id="methodology" className="py-16" aria-hidden="true" />}>
          <MethodologyWorkflow />
        </React.Suspense>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-[var(--ln-line)] bg-[var(--page-bg)]">
        <div className="max-w-[1280px] mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-[13px]">
            <span className="font-display text-[16px] font-semibold text-[var(--ln-heading)]">
              Truth<span className="text-[var(--ln-accent)]">Lens</span>
            </span>
            <span className="text-[var(--ln-muted)]">• {tr('Agentic Misinformation Detection & Provenance')}</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            <span className="font-mono text-[12px] text-[var(--ln-muted)]">
              {tr('81 Tests Passing • 20/20 Detector Accuracy • Hindi & Marathi')}
            </span>
            <button
              type="button"
              onClick={() => setPage('admin')}
              className="font-mono text-[12px] min-h-[44px] inline-flex items-center px-2 text-[var(--ln-heading)] hover:text-[var(--ln-accent)] underline-offset-4 hover:underline cursor-pointer"
            >
              {tr('Django Admin')}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
