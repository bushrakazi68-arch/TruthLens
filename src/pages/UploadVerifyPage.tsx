import React from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { MediaUploadVerifier } from '../components/MediaUploadVerifier';
import type { IncidentClaim, MainAppPage } from '../types';
import type { MediaVerificationResponse } from '../services/uploadVerifier';
import { useLanguage } from '../context/LanguageContext';

interface UploadVerifyPageProps {
  canEdit?: boolean;
  onIncidentStored: (incident?: IncidentClaim | null) => void;
  setCurrentIncidentId: (id: string) => void;
  setPage: (page: MainAppPage) => void;
}

export const UploadVerifyPage: React.FC<UploadVerifyPageProps> = ({
  canEdit = true,
  onIncidentStored,
  setCurrentIncidentId,
  setPage,
}) => {
  const { tr } = useLanguage();

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr('Check a File or Link')}
        subtitle={tr(
          'Share a screenshot, video, audio clip, document, or link to see what it says and whether the claim holds up.',
        )}
      />

      {!canEdit ? (
        <div className="premium-card p-6 text-sm text-amber-400">
          {tr('Your role has view-only permission for Media & File Upload.')}
        </div>
      ) : (
        <MediaUploadVerifier
          onResult={(_res: MediaVerificationResponse, incident) => {
            onIncidentStored(incident ?? null);
          }}
          onInspectIncident={(claimId, targetPage) => {
            setCurrentIncidentId(claimId);
            setPage(targetPage);
          }}
        />
      )}
    </div>
  );
};
