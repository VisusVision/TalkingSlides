import { useRef, useState } from 'react';
import Button from '../ui/Button';
import UploadComposer from './UploadComposer';
import Dialog from '../ui/Dialog';
import { useI18n } from '../../i18n/I18nProvider';

const CREATE_LESSON_MODAL_TITLE_ID = 'create-lesson-modal-title';
const CREATE_LESSON_MODAL_DESCRIPTION_ID = 'create-lesson-modal-description';

export default function CreateLessonModal({ open, ...props }) {
  return open ? <CreateLessonDialog {...props} /> : null;
}

function CreateLessonDialog({
  onClose,
  categories,
  submitting,
  submitError,
  onSubmit,
}) {
  const { t } = useI18n();
  const [dirty, setDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const previousFocus = useRef(null);
  const keepEditing = () => {
    setConfirmClose(false);
    requestAnimationFrame(() => previousFocus.current?.focus());
  };

  const requestClose = () => {
    if (submitting) return;
    if (confirmClose) {
      keepEditing();
      return;
    }
    if (!dirty) {
      onClose();
      return;
    }
    previousFocus.current = document.activeElement;
    setConfirmClose(true);
  };

  return (
    <Dialog
      open
      onClose={requestClose}
      titleId={CREATE_LESSON_MODAL_TITLE_ID}
      descriptionId={CREATE_LESSON_MODAL_DESCRIPTION_ID}
      closeOnBackdrop={false}
      closeOnEscape={!submitting}
      closeDisabled={submitting}
      size="md"
      placement="sheet"
    >
      <Dialog.Header className="py-3">
        <div>
          <Dialog.Title>{t('studio.createLessonDraftTitle')}</Dialog.Title>
          <Dialog.Description>{t('studio.createLessonDraftBody')}</Dialog.Description>
        </div>
        <Dialog.Close
          onClose={requestClose}
          disabled={submitting || confirmClose}
          closeLabel={t('studio.closeCreateLesson')}
        />
      </Dialog.Header>
      {confirmClose && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--status-warning-bg)] px-4 py-3 sm:px-6">
          <p role="status" className="text-sm font-semibold text-[var(--status-warning-fg)]">{t('studio.uploadDiscardPrompt')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              autoFocus
              size="sm"
              variant="secondary"
              onClick={keepEditing}
            >
              {t('studio.uploadKeepEditing')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose} disabled={submitting}>
              {t('studio.uploadDiscard')}
            </Button>
          </div>
        </div>
      )}
      <UploadComposer
        categories={categories}
        submitting={submitting}
        submitError={submitError}
        onSubmit={onSubmit}
        onCancel={requestClose}
        onDirtyChange={setDirty}
      />
    </Dialog>
  );
}
