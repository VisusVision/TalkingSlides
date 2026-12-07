import { AlertTriangle, ShieldAlert } from 'lucide-react';
import EmptyState from '../ui/EmptyState';
import { useI18n } from '../../i18n/I18nProvider';
import { PLAYER_MODES } from './playerMode';

function defaultMessageFor(mode, reason) {
  const cleanReason = String(reason || '').trim().toLowerCase();
  if (mode === PLAYER_MODES.DRM_SHAKA || cleanReason.startsWith('drm') || cleanReason === 'eme_unavailable') {
    return 'This lesson requires protected playback, but DRM playback is not available in this browser or environment.';
  }
  if (cleanReason.startsWith('secure_hls')) {
    return 'Secure stream is not available for this lesson.';
  }
  return 'Video source unavailable for this lesson.';
}

export default function UnavailableStage({ message = '', reason = '', mode = PLAYER_MODES.UNAVAILABLE }) {
  const { t } = useI18n();
  const isProtected = mode === PLAYER_MODES.DRM_SHAKA
    || String(reason || '').startsWith('drm')
    || reason === 'eme_unavailable';
  const Icon = isProtected ? ShieldAlert : AlertTriangle;
  const displayMessage = String(message || '').trim() || defaultMessageFor(mode, reason);
  const reasonLabel = String(reason || '').trim();

  return (
    <EmptyState contained icon={Icon} title={t('ux2.watchUnavailable')} description={displayMessage}>
      {reasonLabel && (
        <details className="text-xs text-[var(--text-secondary)]">
          <summary className="focus-ring min-h-8 cursor-pointer rounded-control px-2 py-2 font-semibold">{t('ux2.playbackDetails')}</summary>
          <p dir="auto" className="mt-2 [overflow-wrap:anywhere]">{reasonLabel}</p>
        </details>
      )}
    </EmptyState>
  );
}
