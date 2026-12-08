import React from 'react';
import { FileCheck, MapPin, Network, Search, Shield, UserCheck } from 'lucide-react';

const ICONS = {
  detector: Search,
  origin: MapPin,
  spread: Network,
  narrative: FileCheck,
  review: UserCheck,
  evidence: Shield,
};

export const AgentIcon: React.FC<{
  kind: keyof typeof ICONS;
  className?: string;
}> = ({ kind, className = '' }) => {
  const Icon = ICONS[kind];
  return (
    <div className={`agent-icon ${className}`}>
      <Icon className="w-4 h-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
    </div>
  );
};
