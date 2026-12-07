import LessonCard from '../discovery/LessonCard';
import { useI18n } from '../../i18n/I18nProvider';

export default function RelatedLessonsRow({ lessons, onOpenLesson }) {
  const { t } = useI18n();

  if (!lessons.length) return null;

  return (
    <section className="space-y-3">
      <h2 className="title-lg text-[var(--text-primary)]">{t('watch.relatedClips')}</h2>

      <div className="rail-scroll flex gap-3 overflow-x-auto px-1 pb-2 pt-1">
        {lessons.map((lesson) => (
          <LessonCard key={`related-${lesson.id}`} lesson={lesson} onOpen={onOpenLesson} compact />
        ))}
      </div>
    </section>
  );
}
