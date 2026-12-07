import { useId } from 'react';
import { ChevronDown, ListVideo } from 'lucide-react';
import SurfaceCard from '../ui/SurfaceCard';
import { formatTimestamp } from '../../lib/watch';
import { useI18n } from '../../i18n/I18nProvider';

export default function TranscriptPanel({
  lines,
  playbackTime,
  onJump,
  collapsed = false,
  onToggle,
}) {
  const { t } = useI18n();
  const transcriptId = useId();

  return (
    <SurfaceCard padding="sm" className="space-y-2">
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-2">
        <h2 className="title-lg flex items-center gap-2">
          <ListVideo size={18} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
          {t('watch.transcript')}
        </h2>
        {typeof onToggle === 'function' && (
          <button
            type="button"
            onClick={onToggle}
            className="header-icon"
            aria-label={collapsed ? t('watch.expandTranscript') : t('watch.collapseTranscript')}
            aria-expanded={!collapsed}
            aria-controls={transcriptId}
          >
            <ChevronDown size={17} aria-hidden="true" className={`motion-disclosure ${collapsed ? '' : 'rotate-180'}`} />
          </button>
        )}
      </div>
      <div id={transcriptId} hidden={collapsed} className="rail-scroll motion-watch-status max-h-80 space-y-1 overflow-y-auto p-1">
        {lines.length === 0 && <p className="p-2 text-sm text-[var(--text-secondary)]">{t('ux5.noTranscript')}</p>}
        {lines.map((line) => {
          const active = playbackTime >= line.startSeconds && playbackTime < line.endSeconds;
          return (
            <button
              key={line.id}
              type="button"
              aria-current={active ? 'true' : undefined}
              onClick={() => onJump(line.startSeconds)}
              className="focus-ring motion-watch-control flex min-h-11 w-full items-start gap-2 rounded-control p-2 text-start hover:bg-[var(--hover-surface)] aria-[current=true]:bg-[var(--hover-accent-soft)]"
            >
              <span dir="ltr" className={`shrink-0 pt-0.5 text-xs font-semibold tabular-nums ${active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'}`}>
                {formatTimestamp(line.startSeconds)}
              </span>
              <bdi className="ugc-text min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]">{line.text}</bdi>
            </button>
          );
        })}
      </div>
    </SurfaceCard>
  );
}
