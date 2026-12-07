import SurfaceCard from '../ui/SurfaceCard';
import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatTimestamp } from '../../lib/watch';
import { useI18n } from '../../i18n/I18nProvider';

export default function ChapterList({
  chapters,
  activeChapterId,
  onJump,
  collapsed = false,
  onToggle,
}) {
  const { t } = useI18n();
  const chaptersId = useId();

  return (
    <SurfaceCard className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label-sm">{t('watch.chapters')}</p>
          <h2 className="title-lg mt-1 text-[var(--text-primary)]">{t('watch.lectureFlow')}</h2>
        </div>
        {typeof onToggle === 'function' && (
          <button
            type="button"
            onClick={onToggle}
            className="focus-ring motion-watch-control inline-flex h-8 w-8 items-center justify-center rounded-full token-surface text-[var(--text-secondary)] hover:bg-[color:var(--hover-surface-strong)]"
            aria-label={collapsed ? t('watch.expandChapters') : t('watch.collapseChapters')}
            aria-expanded={!collapsed}
            aria-controls={chaptersId}
          >
            <ChevronDown
              size={15}
              className={`motion-disclosure ${collapsed ? '-rotate-90' : 'rotate-0'}`}
            />
          </button>
        )}
      </div>

      <div id={chaptersId} hidden={collapsed} className="motion-watch-status max-h-[13.5rem] space-y-2 overflow-y-auto pe-1">
        {chapters.map((chapter) => {
          const isActive = chapter.id === activeChapterId;
          return (
            <button
              key={chapter.id}
              type="button"
              onClick={() => onJump(chapter.startSeconds)}
              className={`focus-ring motion-watch-control w-full rounded-2xl border px-3 py-2 text-start ${
                isActive
                  ? 'border-[color:color-mix(in_srgb,var(--accent-primary),transparent_40%)] bg-[color:color-mix(in_srgb,var(--accent-primary),transparent_86%)]'
                  : 'border-transparent bg-[color:var(--surface-muted)] hover:border-[var(--border-subtle)]'
              }`}
            >
              <p className="text-xs text-[var(--text-secondary)]"><bdi>{formatTimestamp(chapter.startSeconds)}</bdi></p>
              <p className="mt-1 text-sm font-medium text-[var(--text-primary)]"><bdi>{chapter.title}</bdi></p>
            </button>
          );
        })}
      </div>
    </SurfaceCard>
  );
}
