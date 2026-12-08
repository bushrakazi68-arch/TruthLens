import React from 'react';

export const TruthLensEyeMark: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="tlEyeGrad" x1="4" y1="6" x2="32" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#14E6B8" />
        <stop offset="100%" stopColor="#38BDF8" />
      </linearGradient>
    </defs>
    <path
      d="M3 18C6.6 10.6 12.1 7 18 7C23.9 7 29.4 10.6 33 18C29.4 25.4 23.9 29 18 29C12.1 29 6.6 25.4 3 18Z"
      stroke="url(#tlEyeGrad)"
      strokeWidth="2.4"
      fill="rgba(20, 230, 184, 0.12)"
    />
    <circle cx="18" cy="18" r="6" stroke="url(#tlEyeGrad)" strokeWidth="2.2" fill="rgba(5, 13, 18, 0.85)" />
    <circle cx="18" cy="18" r="2.6" fill="#14E6B8" />
  </svg>
);

export const GlassLayers3D: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 88 88" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="glTop" x1="18" y1="12" x2="70" y2="42" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.85" />
        <stop offset="100%" stopColor="#14E6B8" stopOpacity="0.45" />
      </linearGradient>
      <linearGradient id="glMid" x1="18" y1="28" x2="70" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.6" />
        <stop offset="100%" stopColor="#10B981" stopOpacity="0.35" />
      </linearGradient>
      <linearGradient id="glBot" x1="18" y1="44" x2="70" y2="74" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#14E6B8" stopOpacity="0.5" />
        <stop offset="100%" stopColor="#0E7490" stopOpacity="0.25" />
      </linearGradient>
    </defs>
    {/* Bottom isometric slab */}
    <path d="M44 45L72 58L44 71L16 58L44 45Z" fill="url(#glBot)" stroke="#14E6B8" strokeOpacity="0.55" strokeWidth="1.4" />
    {/* Middle isometric slab */}
    <path d="M44 30L72 43L44 56L16 43L44 30Z" fill="url(#glMid)" stroke="#38BDF8" strokeOpacity="0.7" strokeWidth="1.4" />
    {/* Top isometric slab */}
    <path d="M44 15L72 28L44 41L16 28L44 15Z" fill="url(#glTop)" stroke="#A5F3FC" strokeOpacity="0.9" strokeWidth="1.5" />
  </svg>
);

export const GlassNetwork3D: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 88 88" fill="none" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="gnOrb" cx="35%" cy="30%" r="68%">
        <stop offset="0%" stopColor="#A5F3FC" />
        <stop offset="50%" stopColor="#14E6B8" />
        <stop offset="100%" stopColor="#0E7490" />
      </radialGradient>
    </defs>
    <g stroke="#38BDF8" strokeOpacity="0.65" strokeWidth="1.8">
      <line x1="25" y1="26" x2="59" y2="23" />
      <line x1="25" y1="26" x2="22" y2="62" />
      <line x1="25" y1="26" x2="46" y2="47" />
      <line x1="59" y1="23" x2="66" y2="56" />
      <line x1="59" y1="23" x2="46" y2="47" />
      <line x1="22" y1="62" x2="66" y2="56" />
      <line x1="46" y1="47" x2="22" y2="62" />
      <line x1="46" y1="47" x2="66" y2="56" />
    </g>
    {[
      [25, 26, 7],
      [59, 23, 6.5],
      [46, 47, 5.5],
      [22, 62, 7.5],
      [66, 56, 6.5],
    ].map(([cx, cy, r], i) => (
      <circle key={i} cx={cx} cy={cy} r={r} fill="url(#gnOrb)" stroke="#E0F2FE" strokeOpacity="0.6" strokeWidth="1" />
    ))}
  </svg>
);

export const GlassShield3D: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 88 88" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="gsFill" x1="20" y1="14" x2="68" y2="74" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.55" />
        <stop offset="55%" stopColor="#14E6B8" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#0B1D28" stopOpacity="0.85" />
      </linearGradient>
    </defs>
    <path
      d="M44 12L69 22V44C69 59.5 58.2 70.6 44 76C29.8 70.6 19 59.5 19 44V22L44 12Z"
      fill="url(#gsFill)"
      stroke="#67E8F9"
      strokeWidth="1.6"
    />
    <path
      d="M44 18L63 25.5V43.5C63 55.6 54.6 64.5 44 69C33.4 64.5 25 55.6 25 43.5V25.5L44 18Z"
      fill="rgba(20, 230, 184, 0.14)"
      stroke="#14E6B8"
      strokeOpacity="0.45"
      strokeWidth="1.2"
    />
    <path d="M35 44L41.5 50.5L54.5 36.5" stroke="#14E6B8" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const GlassMagnifier3D: React.FC<{ className?: string }> = ({ className = 'w-44 h-36' }) => (
  <svg viewBox="0 0 220 170" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="gmCard" x1="20" y1="30" x2="170" y2="140" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1B394B" stopOpacity="0.9" />
        <stop offset="100%" stopColor="#091620" stopOpacity="0.95" />
      </linearGradient>
      <radialGradient id="gmLens" cx="40%" cy="35%" r="65%">
        <stop offset="0%" stopColor="#A5F3FC" stopOpacity="0.45" />
        <stop offset="65%" stopColor="#38BDF8" stopOpacity="0.16" />
        <stop offset="100%" stopColor="#14E6B8" stopOpacity="0.28" />
      </radialGradient>
    </defs>
    {/* Stacked angled documents */}
    <g transform="rotate(-12 105 95)">
      <rect x="38" y="34" width="110" height="82" rx="10" fill="url(#gmCard)" stroke="#38BDF8" strokeOpacity="0.35" strokeWidth="1.4" />
      <rect x="52" y="50" width="52" height="7" rx="3.5" fill="#14E6B8" fillOpacity="0.55" />
      <rect x="52" y="65" width="80" height="5" rx="2.5" fill="#94A3B8" fillOpacity="0.35" />
      <rect x="52" y="76" width="68" height="5" rx="2.5" fill="#94A3B8" fillOpacity="0.25" />
      <rect x="52" y="87" width="46" height="5" rx="2.5" fill="#94A3B8" fillOpacity="0.25" />
    </g>
    {/* 3D Magnifying Glass */}
    <circle cx="140" cy="86" r="32" fill="url(#gmLens)" stroke="#67E8F9" strokeWidth="3.5" />
    <circle cx="140" cy="86" r="24" stroke="#14E6B8" strokeOpacity="0.4" strokeWidth="1" strokeDasharray="3 3" />
    <path d="M163 109L190 136" stroke="#38BDF8" strokeWidth="8" strokeLinecap="round" />
    <path d="M163 109L190 136" stroke="#A5F3FC" strokeWidth="2.5" strokeLinecap="round" strokeOpacity="0.7" />
  </svg>
);

export const GlassShieldPedestal3D: React.FC<{ className?: string }> = ({ className = 'w-40 h-36' }) => (
  <svg viewBox="0 0 180 160" fill="none" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="gpGlow" cx="50%" cy="60%" r="50%">
        <stop offset="0%" stopColor="#14E6B8" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#14E6B8" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="gpShield" x1="55" y1="20" x2="125" y2="108" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.65" />
        <stop offset="50%" stopColor="#14E6B8" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#082F36" stopOpacity="0.92" />
      </linearGradient>
    </defs>
    <ellipse cx="90" cy="126" rx="68" ry="20" fill="url(#gpGlow)" />
    {/* Glowing circular pedestal */}
    <ellipse cx="90" cy="128" rx="52" ry="12" fill="#0B1E29" stroke="#14E6B8" strokeWidth="2" />
    <ellipse cx="90" cy="123" rx="44" ry="9" fill="#0E2936" stroke="#67E8F9" strokeOpacity="0.65" strokeWidth="1.2" />
    {/* 3D Shield */}
    <path
      d="M90 22L126 35V66C126 89.5 110.5 106.5 90 115C69.5 106.5 54 89.5 54 66V35L90 22Z"
      fill="url(#gpShield)"
      stroke="#67E8F9"
      strokeWidth="2"
    />
    <path d="M76 68L86 78L106 56" stroke="#14E6B8" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
