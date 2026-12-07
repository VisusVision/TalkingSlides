import { CirclePlay } from 'lucide-react';
import { Link } from 'react-router-dom';
import SurfaceCard from '../ui/SurfaceCard';
import { normalizeLesson } from '../../lib/content';
import { useI18n } from '../../i18n/I18nProvider';

function lessonBackground(lesson) {
  if (!lesson?.imageUrl) {
    return { backgroundImage: 'var(--hero-fallback)' };
  }
  return {
    backgroundImage: `url(${lesson.imageUrl})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };
}

export function normalizeLearningRows(payload = [], kind = 'history') {
  const rows = Array.isArray(payload) ? payload : payload?.results || [];
  return rows
    .map((row) => {
      const rawLesson = row?.lesson || row?.project || row || {};
      const progressPct = Number(row?.progress_pct ?? rawLesson?.user_progress ?? 0);
      const lesson = normalizeLesson({
        ...rawLesson,
        user_progress: Math.max(0, Math.min(100, progressPct)),
      });
      if (!lesson.id) return null;
      return {
        id: row?.id || `${kind}-${lesson.id}`,
        lesson,
        progressPct: Math.max(0, Math.min(100, progressPct)),
        timestamp: row?.last_watched_at || row?.updated_at || row?.liked_at || lesson.createdAt,
        kind,
      };
    })
    .filter(Boolean);
}

export default function LearningLessonCard({ item, metaLabel = '' }) {
  const { formatDate, formatNumber, t } = useI18n();
  const lesson = item?.lesson || {};
  const progressPct = Math.max(0, Math.min(100, Number(item?.progressPct || lesson.progress || 0)));
  const progressLabel = formatNumber(progressPct / 100, { style: 'percent' });
  const continueLabel = item?.kind === 'history' && progressPct > 0
    ? t('watch.continueFrom', { progress: progressLabel })
    : '';
  const dateLabel = formatDate(item?.timestamp);
  const watchUrl = continueLabel
    ? `/watch?lesson=${lesson.id}&resume=1`
    : `/watch?lesson=${lesson.id}`;

  return (
    <SurfaceCard
      as={Link}
      to={watchUrl}
      variant="default"
      padding="sm"
      interactive
      className="group grid min-w-0 gap-3 text-start sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)] sm:items-center"
    >
      <div className="relative aspect-video overflow-hidden rounded-lg bg-[var(--surface-container-high)]" style={lessonBackground(lesson)}>
        <div className="absolute inset-0 bg-black/10 transition group-hover:bg-black/0" />
        <span className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white">
            <CirclePlay size={23} />
          </span>
        </span>
      </div>

      <div className="min-w-0 space-y-2">
        <div>
          <p className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere] text-[var(--text-primary)]"><bdi>{lesson.title}</bdi></p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            <bdi>{lesson.teacherName}</bdi>{lesson.categoryName && <> · <bdi>{lesson.categoryName}</bdi></>}
          </p>
        </div>

        <div className="space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-container-highest)]">
            <div className="h-full rounded-full bg-[image:var(--accent-gradient)]" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[0.68rem] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]">
            <span>{metaLabel || t('ux2.watchedProgress', { value: progressLabel })}</span>
            {dateLabel ? <span>{dateLabel}</span> : null}
          </div>
        </div>

        {continueLabel && (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--surface-container-highest)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary)] transition group-hover:bg-[color:var(--hover-accent-soft)]">
            <CirclePlay size={14} />
            {continueLabel}
          </span>
        )}
      </div>
    </SurfaceCard>
  );
}
