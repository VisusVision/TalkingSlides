import { useEffect, useMemo, useState } from 'react';
import { CloudUpload, FileText, RotateCcw } from 'lucide-react';
import Button from '../ui/Button';
import Dialog from '../ui/Dialog';
import { useI18n } from '../../i18n/I18nProvider';
import TaskStatus from '../ui/TaskStatus';
import { featureEnabled, useCapabilities } from '../../lib/capabilities';

const ACCEPTED_TYPES = ['.pptx', '.pdf', '.docx', '.txt'];
const COVER_TYPES = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
const MEBIBYTE = 1024 * 1024;
const INPUT_CLASS = 'focus-ring mt-1 block h-11 w-full min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-3 text-[var(--text-primary)]';
const FILE_INPUT_CLASS = 'focus-ring block w-full min-w-0 cursor-pointer rounded-lg text-sm text-[var(--text-primary)] file:me-2 file:min-h-10 file:cursor-pointer file:rounded-lg file:border-0 file:bg-[var(--surface-container-highest)] file:px-3 file:font-semibold file:text-[var(--text-primary)]';

function fileExtension(file) {
  return file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
}

export default function UploadComposer({ categories, submitting, submitError, onSubmit, onCancel, onDirtyChange }) {
  const { t } = useI18n();
  const { capabilities } = useCapabilities();
  const avatarFeatureEnabled = featureEnabled(capabilities, 'avatar');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [pauseSec, setPauseSec] = useState('0.2');
  const [whiteboardModeAll, setWhiteboardModeAll] = useState(false);
  const [avatarEnabled, setAvatarEnabled] = useState(false);
  const [file, setFile] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const dirty = Boolean(title || category || pauseSec !== '0.2' || whiteboardModeAll || avatarEnabled || file || coverFile);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const categoryOptions = useMemo(
    () => (Array.isArray(categories) ? categories.map((item) => item.name).filter(Boolean) : []),
    [categories],
  );

  const localValidationError = (() => {
    if (file && !ACCEPTED_TYPES.includes(fileExtension(file))) {
      return t('studio.unsupportedFileType', { types: ACCEPTED_TYPES.join(', ') });
    }
    if (file?.size > 100 * MEBIBYTE) return t('studio.sourceTooLarge');
    if (coverFile && !COVER_TYPES.includes(fileExtension(coverFile))) return t('studio.unsupportedCoverType');
    if (coverFile?.size > 10 * MEBIBYTE) return t('studio.coverTooLarge');
    return '';
  })();

  const effectiveError = localValidationError || submitError;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!file || submitting || localValidationError) return;

    await onSubmit({
      file,
      coverFile,
      title,
      category,
      pauseSec,
      whiteboardModeAll,
      avatarEnabled: avatarFeatureEnabled && avatarEnabled,
    });
  };

  const handleReset = () => {
    setTitle('');
    setCategory('');
    setPauseSec('0.2');
    setWhiteboardModeAll(false);
    setAvatarEnabled(false);
    setFile(null);
    setCoverFile(null);
    onDirtyChange?.(false);
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit} onReset={handleReset}>
      <Dialog.Body className="space-y-3 overscroll-contain py-4">
        <label className="block text-sm text-[var(--text-secondary)]">
          {t('studio.lessonTitle')}
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('studio.lessonTitlePlaceholder')}
            className={INPUT_CLASS}
          />
        </label>

        <label className="block text-sm text-[var(--text-secondary)]">
          {t('studio.category')}
          <input
            type="text"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            list="studio-category-options"
            placeholder={t('studio.categoryPlaceholder')}
            className={INPUT_CLASS}
          />
          <datalist id="studio-category-options">
            {categoryOptions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>

        <label className="block text-sm text-[var(--text-secondary)]">
          {t('studio.sourceFile')}
          <div className="mt-1 min-w-0 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-muted)] p-2.5">
            <input
              type="file"
              accept={ACCEPTED_TYPES.join(',')}
              onChange={(event) => setFile(event.target.files?.[0] || null)}
              className={FILE_INPUT_CLASS}
            />
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              {t('studio.supportedTypes', { types: ACCEPTED_TYPES.join(', ') })} · 100 MB
            </p>
            {file && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-[var(--text-primary)]">
                <FileText size={12} className="shrink-0" aria-hidden="true" />
                <bdi className="[overflow-wrap:anywhere]">{file.name}</bdi>
              </p>
            )}
          </div>
        </label>

        <label className="block text-sm text-[var(--text-secondary)]">
          {t('studio.coverImageOptional')}
          <div className="mt-1 min-w-0 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-muted)] p-2.5">
            <input
              type="file"
              accept="image/*"
              onChange={(event) => setCoverFile(event.target.files?.[0] || null)}
              className={FILE_INPUT_CLASS}
            />
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              {t('studio.coverHint')} · 10 MB
            </p>
            {coverFile && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-[var(--text-primary)]">
                <FileText size={12} className="shrink-0" aria-hidden="true" />
                <bdi className="[overflow-wrap:anywhere]">{coverFile.name}</bdi>
              </p>
            )}
          </div>
        </label>

        <details className="rounded-control border border-[var(--border-subtle)] bg-[var(--surface-container-low)]">
          <summary className="focus-ring cursor-pointer rounded-control px-3 py-3 text-sm font-semibold">
            {t('studio.uploadRenderOptions')}
          </summary>
          <div className="grid gap-3 border-t border-[var(--border-subtle)] p-3 sm:grid-cols-2">
          <label className="block text-sm text-[var(--text-secondary)]">
            {t('studio.pauseBetweenSlides')}
            <input
              type="number"
              min="0"
              step="0.1"
              value={pauseSec}
              onChange={(event) => setPauseSec(event.target.value)}
              className={INPUT_CLASS}
            />
          </label>

          <div className="space-y-2 pt-2 text-sm text-[var(--text-secondary)]">
            <label className="flex items-center gap-2 rounded-2xl bg-[color:var(--surface-muted)] px-3 py-2">
              <input
                type="checkbox"
                checked={whiteboardModeAll}
                onChange={(event) => setWhiteboardModeAll(event.target.checked)}
              />
              <span>{t('studio.whiteboardAllSlides')}</span>
            </label>
            {avatarFeatureEnabled && (
              <>
                <label className="flex items-center gap-2 rounded-2xl bg-[color:var(--surface-muted)] px-3 py-2">
                  <input
                    type="checkbox"
                    checked={avatarEnabled}
                    onChange={(event) => setAvatarEnabled(event.target.checked)}
                  />
                  <span>{t('studio.renderWithAvatar')}</span>
                </label>
                <p className="px-3 text-xs text-[var(--text-secondary)]">
                  {t('studio.avatarQueueHint')}
                </p>
              </>
            )}
          </div>
          </div>
        </details>

        {submitting && (
          <TaskStatus
            state="uploading"
            title={t('studio.creatingDraft')}
            description={t('studio.uploadingDraft')}
            stage="uploading"
            data-testid="upload-task-status"
          />
        )}

      </Dialog.Body>
      <Dialog.Footer className="flex flex-wrap items-center gap-1.5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {effectiveError && (
          <p role="alert" className="max-h-20 w-full overflow-y-auto rounded-lg bg-[color:var(--feedback-danger-bg)] px-3 py-2 text-sm text-[color:var(--feedback-danger-fg)] [overflow-wrap:anywhere]">
            {effectiveError}
          </p>
        )}
        <Button type="submit" size="sm" className="max-sm:flex-1" disabled={!file || submitting || Boolean(localValidationError)}>
          <CloudUpload size={16} />
          <span>{submitting ? t('common.creating') : t('studio.createLessonDraft')}</span>
        </Button>
        <Button type="reset" size="sm" variant="ghost" disabled={submitting}>
          <RotateCcw size={14} className="hidden sm:block" />
          <span>{t('studio.resetForm')}</span>
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={submitting}>
            {t('common.cancel')}
          </Button>
        )}
      </Dialog.Footer>
    </form>
  );
}
