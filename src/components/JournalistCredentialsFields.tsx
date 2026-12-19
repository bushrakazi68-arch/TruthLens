import React from 'react';
import { Briefcase, Building2, MapPin, Phone, Upload, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export interface JournalistFormState {
  idCardPhoto: string;
  idCardFileName: string;
  phoneNumber: string;
  location: string;
  profession: string;
  organization: string;
}

export async function compressIdCardImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WEBP).');
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
  if (rawUrl.length <= 280_000) {
    return rawUrl;
  }
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxEdge = 760;
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not process the uploaded image.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('Unsupported image format.'));
    img.src = rawUrl;
  });
}

export function validateJournalistForm(
  state: JournalistFormState,
  tr: (s: string) => string,
): string | null {
  if (!state.idCardPhoto) return tr('Please upload your ID card photo.');
  if (state.phoneNumber.trim().length < 7) return tr('Please enter a valid phone number.');
  if (state.location.trim().length < 2) return tr('Please enter your location (city or state).');
  if (state.profession.trim().length < 2) return tr('Please enter your profession (e.g. Investigative Reporter).');
  if (state.organization.trim().length < 2) return tr('Please enter your workplace or organization.');
  return null;
}

interface JournalistCredentialsFieldsProps {
  idPrefix?: string;
  value: JournalistFormState;
  onChange: (patch: Partial<JournalistFormState>) => void;
  onError?: (message: string) => void;
}

export const JournalistCredentialsFields: React.FC<JournalistCredentialsFieldsProps> = ({
  idPrefix = 'auth',
  value,
  onChange,
  onError,
}) => {
  const { tr } = useLanguage();

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onError?.('');
    try {
      const encoded = await compressIdCardImage(file);
      onChange({ idCardPhoto: encoded, idCardFileName: file.name });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : tr('Could not load ID card photo.'));
    }
  };

  return (
    <div className="space-y-3.5">
      {/* 1. ID Card Photo Upload */}
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-id-photo`} className="block text-[12px] font-medium text-[var(--ln-strong)]">
          {tr('ID Card Photo')} *
        </label>
        {value.idCardPhoto ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={value.idCardPhoto}
                alt="Uploaded ID card"
                className="w-12 h-9 rounded object-cover border border-[var(--ln-line-strong)] shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--ln-heading)] truncate">
                  {value.idCardFileName || tr('ID card uploaded')}
                </div>
                <div className="text-[11px] text-emerald-400">
                  {tr('Attached for admin review')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onChange({ idCardPhoto: '', idCardFileName: '' })}
              className="p-1 text-[var(--ln-muted)] hover:text-rose-400 cursor-pointer"
              aria-label="Remove ID card photo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <label
            htmlFor={`${idPrefix}-id-photo`}
            className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-lg border border-dashed border-[var(--ln-line-strong)] hover:border-[#14E6B8] text-[13px] text-[var(--ln-body)] hover:text-[var(--ln-heading)] cursor-pointer transition-colors"
          >
            <Upload className="w-4 h-4 text-[var(--ln-accent)]" />
            <span>{tr('Upload Press / Workplace ID card photo')}</span>
            <input
              id={`${idPrefix}-id-photo`}
              type="file"
              accept="image/*"
              onChange={handleFile}
              className="sr-only"
            />
          </label>
        )}
      </div>

      {/* 2 & 3. Phone Number + Location */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-phone`} className="block text-[12px] font-medium text-[var(--ln-strong)]">
            {tr('Phone Number')} *
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-phone`}
              type="tel"
              value={value.phoneNumber}
              onChange={(e) => onChange({ phoneNumber: e.target.value })}
              placeholder="+91 98765 43210"
              className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[#14E6B8]"
            />
            <Phone className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-location`} className="block text-[12px] font-medium text-[var(--ln-strong)]">
            {tr('Location')} *
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-location`}
              type="text"
              value={value.location}
              onChange={(e) => onChange({ location: e.target.value })}
              placeholder={tr('e.g. Mumbai, Maharashtra')}
              className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[#14E6B8]"
            />
            <MapPin className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* 4 & 5. Profession + Workplace / Organization */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-profession`} className="block text-[12px] font-medium text-[var(--ln-strong)]">
            {tr('Profession')} *
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-profession`}
              type="text"
              value={value.profession}
              onChange={(e) => onChange({ profession: e.target.value })}
              placeholder={tr('e.g. Investigative Reporter')}
              className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[#14E6B8]"
            />
            <Briefcase className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-org`} className="block text-[12px] font-medium text-[var(--ln-strong)]">
            {tr('Workplace or Organization')} *
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-org`}
              type="text"
              value={value.organization}
              onChange={(e) => onChange({ organization: e.target.value })}
              placeholder={tr('e.g. PTI / News Desk')}
              className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[#14E6B8]"
            />
            <Building2 className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>
    </div>
  );
};
