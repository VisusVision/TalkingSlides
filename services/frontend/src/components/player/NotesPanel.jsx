import { useId } from 'react';
import { CheckCircle2, ChevronDown, PencilLine } from 'lucide-react';
import Button from '../ui/Button';
import SurfaceCard from '../ui/SurfaceCard';
import { useI18n } from '../../i18n/I18nProvider';

export default function NotesPanel({
  notes,
  onNotesChange,
  onSave,
  savedAtLabel,
  unsaved = false,
  saveActionLabel = 'Save Note',
  saveHint = '',
  collapsed = false,
  onToggle,
}) {
  const { t } = useI18n();
  const contentId = useId();

  return (
    <SurfaceCard padding="sm" className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="title-lg flex min-h-11 items-center gap-2">
          <PencilLine size={18} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
          {t('watch.personalNotebook')}
        </h2>
        {typeof onToggle === 'function' && (
          <button
            type="button"
            onClick={onToggle}
            className="header-icon shrink-0"
            aria-label={collapsed ? t('watch.expandStudyNotes') : t('watch.collapseStudyNotes')}
            aria-expanded={!collapsed}
            aria-controls={contentId}
          >
            <ChevronDown size={15} aria-hidden="true" className={collapsed ? '' : 'rotate-180'} />
          </button>
        )}
      </div>

      <div id={contentId} hidden={collapsed} className="space-y-3">
        <textarea
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          placeholder={t('watch.notesPlaceholder')}
          aria-label={t('watch.personalNotebook')}
          dir="auto"
          className="focus-ring min-h-[144px] w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-low)] p-3 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--outline)]"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
            <CheckCircle2 size={13} aria-hidden="true" />
            {unsaved ? t('watch.unsavedChanges') : savedAtLabel || t('watch.autoSavedLocally')}
          </p>
          <Button size="sm" onClick={onSave}>{saveActionLabel}</Button>
        </div>

        {saveHint && (
          <p className="rounded-control bg-[var(--surface-container-low)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            {saveHint}
          </p>
        )}
      </div>
    </SurfaceCard>
  );
}
