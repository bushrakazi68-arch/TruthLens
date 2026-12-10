import React from 'react';
import {
  ArrowRight,
  Play,
  Crosshair,
  Share2,
  BarChart3,
  Layers,
  ShieldCheck,
  Database,
  GitBranch,
  Lock,
  CheckCircle2,
} from 'lucide-react';
import { MainAppPage } from '../types';
import { FeedNavbar } from '../components/FeedNavbar';
import { Globe3D } from '../components/Globe3D';
import { GlassLayers3D, GlassNetwork3D, GlassShield3D } from '../components/GlassIcons3D';
import { useLanguage } from '../context/LanguageContext';

interface HomePageProps {
  setPage: (page: MainAppPage) => void;
  onOpenIngestModal: () => void;
  backendOnline: boolean;
  claimsCount: number;
  evidenceCount: number;
}

export const HomePage: React.FC<HomePageProps> = ({
  setPage,
  backendOnline,
  claimsCount,
  evidenceCount,
}) => {
  const { tr } = useLanguage();
  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const pipelineModules: Array<{
    id: MainAppPage;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'live_claims',
      title: 'Claim detection',
      subtitle: 'Identify and assess potential misinformation',
      icon: <Crosshair className="w-[18px] h-[18px] text-[#14E6B8]" />,
    },
    {
      id: 'investigation',
      title: 'Origin tracing',
      subtitle: 'Find where a claim first appeared',
      icon: <Share2 className="w-[18px] h-[18px] text-[#14E6B8]" />,
    },
    {
      id: 'spread_intelligence',
      title: 'Spread intelligence',
      subtitle: 'Estimate reach and propagation risk',
      icon: <BarChart3 className="w-[18px] h-[18px] text-[#14E6B8]" />,
    },
    {
      id: 'evidence_review',
      title: 'Evidence review',
      subtitle: 'Retrieve and verify supporting evidence',
      icon: <Layers className="w-[18px] h-[18px] text-[#14E6B8]" />,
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
      title: 'Multi-Agent AI Workflow',
      description:
        'Specialised agents to detect, trace, model spread and draft evidence-based corrections.',
      graphic: <GlassLayers3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'investigation',
      title: 'Explainable Intelligence',
      description:
        'Understand why a claim is flagged, how it spreads and what evidence supports the response.',
      graphic: <GlassNetwork3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'counter_narrative',
      title: 'Trusted & Accountable',
      description:
        'Human review, audit trails and verifiable records for greater transparency and reliability.',
      graphic: <GlassShield3D className="w-[74px] h-[74px] shrink-0" />,
    },
  ];

  const methodologyStages = [
    {
      stage: 'Stage 01',
      title: 'Signal Detection & Rhetorical Framing Analysis',
      metric: 'Severity tiers + calibrated confidence (0.00–1.00)',
      summary:
        'Incoming RSS dispatches, GDELT streams, and analyst submissions pass through the Claim Detector to extract verifiable assertions, flag manipulative persuasion markers (false urgency, fabricated numbers, out-of-context attribution), and classify subject domain.',
    },
    {
      stage: 'Stage 02',
      title: 'Semantic Canonicalization & Origin Graph (Neo4j)',
      metric: 'Deterministic Canonical ID + outlet sighting timeline',
      summary:
        'Variants and altered re-phrasings of the same rumour are embedded and merged under a shared Canonical Claim ID. Every platform hop and earliest outlet observation is linked in Neo4j so investigators inspect an unbroken lineage rather than isolated duplicate posts.',
    },
    {
      stage: 'Stage 03',
      title: 'SEIR Epidemic Spread Modeling & Intervention Delta',
      metric: 'R0 velocity + 6-hour uncontained vs. contained curve',
      summary:
        'Using early propagation speed, cross-platform bridges, and source coordination indicators, the Spread Predictor estimates reproduction factor (R0) and projects cumulative exposure over the next 6 hours with and without timely counter-messaging.',
    },
    {
      stage: 'Stage 04',
      title: 'ChromaDB Evidence Grounding & Strict Refusal Gate',
      metric: 'all-MiniLM-L6-v2 cosine retrieval + zero ungrounded drafts',
      summary:
        'Before any correction is drafted, semantic vector search retrieves matching published fact-checks (WHO, Reuters, Snopes, PolitiFact). If no high-relevance document substantiates a rebuttal, TruthLens refuses to hallucinate one and routes the claim for human evidence indexing.',
    },
  ];

  const techSpecs = [
    { label: 'Agent Orchestration', value: 'LangGraph Stateful Directed Graph' },
    { label: 'API Runtime', value: 'Python FastAPI + Node Adapter Proxy' },
    { label: 'Vector Retrieval', value: 'ChromaDB (all-MiniLM-L6-v2 ONNX)' },
    { label: 'Provenance Store', value: 'Neo4j Graph + SHA-256 Event Chain' },
    { label: 'Multilingual Review', value: 'English Corpus + Hindi & Marathi Output' },
    { label: 'Publication Control', value: 'Mandatory Human-in-the-Loop Gate' },
  ];

  return (
    <div className="min-h-screen hero-atmosphere text-[#F0F6FA] relative overflow-x-hidden flex flex-col">
      {/* Dark sculpted horizon wave curves behind the hero and globe */}
      <div
        className="pointer-events-none absolute inset-x-0 top-[200px] h-[420px] overflow-hidden"
        aria-hidden="true"
      >
        <svg viewBox="0 0 1440 420" preserveAspectRatio="none" className="w-full h-full">
          <defs>
            <linearGradient id="tlWaveDeep" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#05111A" stopOpacity="0.35" />
              <stop offset="48%" stopColor="#0B2738" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#071C28" stopOpacity="0.65" />
            </linearGradient>
            <linearGradient id="tlWaveCrest" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#14E6B8" stopOpacity="0" />
              <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#14E6B8" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path
            d="M0,210 C290,155 510,275 840,175 C1110,95 1280,220 1440,145 L1440,420 L0,420 Z"
            fill="url(#tlWaveDeep)"
          />
          <path
            d="M0,255 C340,295 620,150 930,220 C1160,272 1320,175 1440,205"
            fill="none"
            stroke="url(#tlWaveCrest)"
            strokeWidth="1.5"
          />
          <path
            d="M0,305 C390,220 710,320 1050,245 C1240,202 1350,255 1440,225"
            fill="none"
            stroke="url(#tlWaveCrest)"
            strokeWidth="1"
            opacity="0.65"
          />
        </svg>
      </div>

      {/* Top Navigation */}
      <FeedNavbar onSelectPage={setPage} />

      <main className="relative z-10 max-w-[1320px] w-full mx-auto px-5 sm:px-8 flex-1">
        {/* Viewport 1: Exact Reference Image 1 Hero Composition */}
        <div className="min-h-[calc(100vh-76px)] flex flex-col justify-center py-6 sm:py-8">
          <section className="grid grid-cols-1 lg:grid-cols-12 items-center gap-6 lg:gap-4">
            {/* Left Typography + CTAs */}
            <div className="lg:col-span-6 space-y-5">
              <h1 className="text-[42px] sm:text-[54px] xl:text-[62px] font-bold leading-[1.05] tracking-[-0.025em] text-white">
                {tr('See the story behind')}
                <br />
                {tr('the')} <span className="text-[#14E6B8]">{tr('signal.')}</span>
              </h1>

              <p className="text-[16px] sm:text-[17.5px] leading-[1.6] text-[#B8C9D5] max-w-[505px] font-normal">
                {tr('Trace online claims, evaluate evidence and understand how misinformation spreads — with a multi-agent AI system built for real-world impact.')}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => setPage('dashboard')}
                  className="px-6 py-3 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] font-semibold text-[14.5px] inline-flex items-center gap-2.5 shadow-[0_10px_28px_-6px_rgba(20,230,184,0.45)] transition-all cursor-pointer"
                >
                  <span>{tr('Explore the platform')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => scrollTo('methodology')}
                  className="px-5 py-3 rounded-lg border border-white/20 bg-[#091822]/80 hover:bg-[#112634] text-white font-medium text-[14.5px] inline-flex items-center gap-2.5 backdrop-blur-md transition-all cursor-pointer"
                >
                  <span className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center">
                    <Play className="w-2.5 h-2.5 text-[#14E6B8] fill-[#14E6B8] ml-0.5" />
                  </span>
                  <span>{tr('View methodology')}</span>
                </button>
              </div>
            </div>

            {/* Right Interactive 3D Crystal Globe */}
            <div className="lg:col-span-6 flex items-center justify-center lg:justify-end relative">
              <div
                className="pointer-events-none absolute w-[360px] h-[360px] rounded-full bg-[#14E6B8]/12 blur-[75px]"
                aria-hidden="true"
              />
              <Globe3D />
            </div>
          </section>

          {/* 4-Column Horizontal Feature Strip */}
          <section
            aria-label="Core Intelligence Modules"
            className="mt-6 hero-glass-card rounded-xl px-3 sm:px-5 py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-white/[0.10]"
          >
            {pipelineModules.map((mod) => (
              <button
                key={mod.id}
                type="button"
                onClick={() => setPage(mod.id)}
                className="group flex items-start gap-3.5 px-4 py-2 text-left rounded-lg lg:rounded-none hover:bg-white/[0.03] transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full bg-[#14E6B8]/10 border border-[#14E6B8]/30 flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-[#14E6B8]/20 transition-colors">
                  {mod.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-[14.5px] font-semibold text-white group-hover:text-[#14E6B8] transition-colors">
                    {tr(mod.title)}
                  </div>
                  <div className="text-[12.5px] leading-snug text-[#8EA6B7] mt-0.5">
                    {tr(mod.subtitle)}
                  </div>
                </div>
              </button>
            ))}
          </section>

          {/* 3-Column Glass Card Row */}
          <section className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-5">
            {capabilityCards.map((card) => (
              <button
                key={card.title}
                type="button"
                onClick={() => setPage(card.page)}
                className="group hero-glass-card rounded-xl px-6 py-5 flex items-center gap-5 text-left hover:border-[#14E6B8]/40 transition-all cursor-pointer"
              >
                {card.graphic}
                <div className="min-w-0">
                  <h2 className="text-[17px] font-semibold text-white group-hover:text-[#14E6B8] transition-colors">
                    {tr(card.title)}
                  </h2>
                  <p className="text-[13px] leading-[1.5] text-[#98B0C0] mt-1.5">
                    {tr(card.description)}
                  </p>
                </div>
              </button>
            ))}
          </section>
        </div>

        {/* Detailed Methodology Section (#methodology) */}
        <section id="methodology" className="pt-20 pb-16 border-t border-white/[0.08] space-y-10">
          <div className="max-w-3xl space-y-3">
            <div className="text-[11px] font-mono-code uppercase tracking-[0.18em] text-[#14E6B8] font-semibold">
              {tr('Verification Methodology')}
            </div>
            <h2 className="text-3xl sm:text-[34px] font-bold tracking-tight text-white">
              {tr('Deterministic Provenance Meets Evidence-Grounded Synthesis')}
            </h2>
            <p className="text-[15px] leading-relaxed text-[#9DB3C2]">
              {tr('Conventional fact-checking classifiers issue opaque true/false labels without citing verifiable evidence or tracking how claims mutate across platforms. TruthLens executes a four-stage LangGraph pipeline where every assertion is clustered canonically, modeled over network topology, and verified against indexed fact-checks prior to human sign-off.')}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {methodologyStages.map((item) => (
              <div
                key={item.stage}
                className="hero-glass-card rounded-xl p-6 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono-code font-semibold uppercase tracking-wider text-[#14E6B8]">
                      {tr(item.stage)}
                    </span>
                    <span className="text-[11px] font-mono-code text-[#8CA4B5]">
                      {tr(item.metric)}
                    </span>
                  </div>
                  <h3 className="text-[17px] font-semibold text-white">{tr(item.title)}</h3>
                  <p className="text-[13.5px] leading-relaxed text-[#9EB4C3]">{tr(item.summary)}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Cryptographic Integrity & Governance Guarantee Strip */}
          <div className="hero-glass-card rounded-xl p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="flex items-start gap-3.5">
              <Lock className="w-5 h-5 text-[#14E6B8] shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-white">
                  SHA-256 Linked Audit Trail
                </h4>
                <p className="text-xs leading-relaxed text-[#8EA6B7] mt-1">
                  Each pipeline step writes a cryptographic event to Neo4j chaining its SHA-256
                  digest to the preceding event, letting analysts detect any retroactive tampering
                  via <code className="font-mono-code text-[#CBD9E2]">verify-chain</code>.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <ShieldCheck className="w-5 h-5 text-[#14E6B8] shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-white">
                  Zero-Fabrication Refusal Policy
                </h4>
                <p className="text-xs leading-relaxed text-[#8EA6B7] mt-1">
                  If semantic retrieval returns insufficient fact-checks, the drafter returns a
                  strict refusal notice rather than extrapolating or inventing citations.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <GitBranch className="w-5 h-5 text-[#14E6B8] shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-white">
                  Truth Sandwich Formatting
                </h4>
                <p className="text-xs leading-relaxed text-[#8EA6B7] mt-1">
                  Approved rebuttals structure verified context first, explain how the distortion
                  diverges, and close with a concise memorable factual takeaway.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Detailed About Section (#about) */}
        <section id="about" className="pt-16 pb-20 border-t border-white/[0.08] space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Platform Mission, Users & Safeguards */}
            <div className="lg:col-span-7 space-y-6">
              <div className="space-y-3">
                <div className="text-[11px] font-mono-code uppercase tracking-[0.18em] text-[#14E6B8] font-semibold">
                  {tr('About TruthLens')}
                </div>
                <h2 className="text-3xl sm:text-[34px] font-bold tracking-tight text-white">
                  {tr('Built for High-Stakes Verification & Response Teams')}
                </h2>
                <p className="text-[15px] leading-relaxed text-[#9DB3C2]">
                  {tr('TruthLens is engineered for investigative journalists, civic election monitors, public-health advisories, and trust-and-safety operators who require inspectable evidence trails rather than black-box moderation scores.')}
                </p>
              </div>

              <div className="space-y-3.5">
                {[
                  {
                    title: 'English Evidence Anchoring with Multilingual Review',
                    desc: 'Verification executes strictly over indexed English fact-check corpora so source passages and rebuttals share exact provenance, with on-demand Hindi and Marathi presentation views.',
                  },
                  {
                    title: 'Honest Empty & Single-Source Handling',
                    desc: 'When an unverified rumour appears on only a single outlet or lacks fact-check matches, TruthLens reports real observation gaps explicitly rather than synthesising synthetic network graphs or inflated reach numbers.',
                  },
                  {
                    title: 'Human Operator Accountability',
                    desc: 'Automated agents draft, score, and trace; human reviewers inspect sources, edit copy where needed, and explicitly approve or publish into the internal register.',
                  },
                ].map((pt) => (
                  <div key={pt.title} className="flex items-start gap-3 hero-glass-card rounded-xl p-4">
                    <CheckCircle2 className="w-4.5 h-4.5 text-[#14E6B8] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-semibold text-white">{tr(pt.title)}</div>
                      <div className="text-xs leading-relaxed text-[#98B0C0] mt-1">{tr(pt.desc)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Technical Architecture Matrix + Live Engine Telemetry */}
            <div className="lg:col-span-5 hero-glass-card rounded-xl p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#14E6B8]" />
                  <span className="text-sm font-semibold text-white">
                    Platform Specifications
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-mono-code font-medium ${
                    backendOnline ? 'text-[#14E6B8]' : 'text-amber-400'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      backendOnline ? 'bg-[#14E6B8]' : 'bg-amber-400'
                    }`}
                  />
                  {backendOnline ? 'Engine Online' : 'Engine Standby'}
                </span>
              </div>

              <div className="divide-y divide-white/[0.07] text-xs">
                {techSpecs.map((spec) => (
                  <div key={spec.label} className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-[#8EA6B7]">{spec.label}</span>
                    <span className="font-mono-code text-[#E2ECF2] text-right">{spec.value}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="rounded-lg bg-[#040B10]/80 border border-white/[0.08] p-3">
                  <div className="text-[11px] text-[#8EA6B7]">Active Claims</div>
                  <div className="text-lg font-mono-code font-semibold text-white mt-0.5 tabular-nums">
                    {claimsCount}
                  </div>
                </div>
                <div className="rounded-lg bg-[#040B10]/80 border border-white/[0.08] p-3">
                  <div className="text-[11px] text-[#8EA6B7]">Indexed Fact-Checks</div>
                  <div className="text-lg font-mono-code font-semibold text-[#14E6B8] mt-0.5 tabular-nums">
                    {evidenceCount}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setPage('dashboard')}
                className="w-full py-2.5 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{tr('Open Operator Dashboard')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Clean Institutional Footer */}
      <footer className="relative z-10 border-t border-white/[0.08] bg-[#040B10]/90">
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[#8EA6B7]">
          <span>TruthLens · Misinformation Intelligence Platform</span>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => scrollTo('methodology')}
              className="hover:text-white cursor-pointer"
            >
              Methodology
            </button>
            <button
              type="button"
              onClick={() => scrollTo('about')}
              className="hover:text-white cursor-pointer"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="hover:text-[#14E6B8] cursor-pointer"
            >
              Live Claims
            </button>
            <button
              type="button"
              onClick={() => setPage('evidence_review')}
              className="hover:text-[#14E6B8] cursor-pointer"
            >
              Evidence Corpus
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
