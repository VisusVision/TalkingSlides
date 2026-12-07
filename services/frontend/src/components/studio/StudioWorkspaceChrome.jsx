import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clapperboard,
  Clipboard,
  Copy,
  Clock3,
  LoaderCircle,
  ImageOff,
  MoreVertical,
  PanelsTopLeft,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import AuthenticatedMediaThumbnail from './AuthenticatedMediaThumbnail';
import { useI18n } from '../../i18n/I18nProvider';
import { studioWorkspaceCopy } from './studioWorkspaceCopy';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import TaskStatus from '../ui/TaskStatus';

function useDocumentLocale() {
  const readLocale = () => (
    typeof document === 'undefined' ? 'en' : document.documentElement.lang || 'en'
  );
  const [locale, setLocale] = useState(readLocale);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(() => setLocale(readLocale()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);

  return locale;
}

export function useStudioWorkspaceCopy() {
  return studioWorkspaceCopy(useDocumentLocale());
}

function sceneStatusTone(status) {
  const value = String(status || '').toLowerCase();
  if (value === 'ready' || value === 'done' || value === 'completed') return 'text-[color:var(--status-success-fg)]';
  if (value.includes('fail') || value.includes('error')) return 'text-[color:var(--status-danger-fg)]';
  if (value === 'running' || value === 'processing' || value === 'queued' || value === 'pending') {
    return 'text-[color:var(--status-info-fg)]';
  }
  return 'text-[var(--text-secondary)]';
}

export function StudioSlideRail({
  id = undefined,
  scenes = [],
  selectedSceneKey = '',
  loading = false,
  onSelect,
  onReorder,
  onMove,
  onDelete,
  onCopy,
  onPaste,
  onDuplicate,
  onRename,
  readOnly = false,
  actionBusy = false,
  canPaste = false,
  supportsDuplicate = false,
  supportsRename = false,
  className = '',
}) {
  const copy = useStudioWorkspaceCopy();
  const { isRtl, t, formatNumber } = useI18n();
  const sceneButtons = useRef([]);
  const menuRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      contextMenu.trigger?.focus({ preventScroll: true });
    };
    menuRef.current?.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
    window.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const actionDisabled = Boolean(readOnly || actionBusy);
  const handleSceneKeyDown = (event, index) => {
    const next = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      ArrowLeft: index + (isRtl ? 1 : -1),
      ArrowRight: index + (isRtl ? -1 : 1),
      Home: 0,
      End: scenes.length - 1,
    }[event.key];
    if (next === undefined) return;

    event.preventDefault();
    const nextIndex = Math.max(0, Math.min(scenes.length - 1, next));
    onSelect?.(scenes[nextIndex], nextIndex);
    sceneButtons.current[nextIndex]?.focus();
  };

  const openContextMenu = (event, scene, index) => {
    event.preventDefault();
    onSelect?.(scene, index);
    const trigger = event.currentTarget.closest('button') || sceneButtons.current[index];
    const bounds = trigger?.getBoundingClientRect();
    const keyboardClick = event.clientX === 0 && event.clientY === 0;
    setContextMenu({
      scene,
      index,
      trigger,
      x: Math.max(8, Math.min(keyboardClick ? bounds?.left ?? 8 : event.clientX, window.innerWidth - 220)),
      y: Math.max(8, Math.min(keyboardClick ? bounds?.bottom ?? 8 : event.clientY, window.innerHeight - 320)),
    });
  };

  const runContextAction = (handler) => {
    contextMenu?.trigger?.focus({ preventScroll: true });
    setContextMenu(null);
    handler?.();
  };

  const menu = contextMenu ? createPortal(
    <div
      role="menu"
      ref={menuRef}
      aria-label={copy.slideActions}
      className="motion-popover-in fixed z-[60] max-h-[calc(100dvh-1rem)] w-52 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-xl"
      style={{ left: contextMenu.x, top: contextMenu.y }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll('button:not([disabled])')];
        if (items.length === 0) return;
        const index = items.indexOf(document.activeElement);
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + direction + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      <SlideMenuItem
        icon={<Copy size={14} />}
        label={copy.duplicate}
        disabled={!supportsDuplicate || actionDisabled}
        title={supportsDuplicate ? copy.duplicate : copy.duplicateUnavailable}
        onClick={() => runContextAction(() => onDuplicate?.(contextMenu.scene, contextMenu.index))}
      />
      <SlideMenuItem
        icon={<Trash2 size={14} />}
        label={copy.delete}
        disabled={actionDisabled || scenes.length <= 1}
        danger
        onClick={() => runContextAction(() => onDelete?.(contextMenu.scene, contextMenu.index))}
      />
      <SlideMenuItem
        icon={<ArrowUp size={14} />}
        label={copy.moveUp}
        disabled={actionDisabled || contextMenu.index <= 0}
        onClick={() => runContextAction(() => onMove?.(contextMenu.scene, contextMenu.index, 'up'))}
      />
      <SlideMenuItem
        icon={<ArrowDown size={14} />}
        label={copy.moveDown}
        disabled={actionDisabled || contextMenu.index >= scenes.length - 1}
        onClick={() => runContextAction(() => onMove?.(contextMenu.scene, contextMenu.index, 'down'))}
      />
      <div className="my-1 h-px bg-[var(--border-subtle)]" />
      <SlideMenuItem
        icon={<Clipboard size={14} />}
        label={copy.copy}
        disabled={!onCopy}
        onClick={() => runContextAction(() => onCopy?.(contextMenu.scene, contextMenu.index))}
      />
      <SlideMenuItem
        icon={<Clipboard size={14} />}
        label={copy.paste}
        disabled={!canPaste || !onPaste || actionDisabled}
        title={canPaste ? copy.paste : copy.pasteUnavailable}
        onClick={() => runContextAction(() => onPaste?.(contextMenu.scene, contextMenu.index))}
      />
      <SlideMenuItem
        icon={<Pencil size={14} />}
        label={copy.rename}
        disabled={!supportsRename || actionDisabled}
        title={supportsRename ? copy.rename : copy.renameUnavailable}
        onClick={() => runContextAction(() => onRename?.(contextMenu.scene, contextMenu.index))}
      />
    </div>,
    document.body,
  ) : null;

  return (
    <aside
      id={id}
      aria-label={copy.slides}
      aria-busy={loading}
      data-testid="studio-slide-rail"
      className={`min-w-0 xl:sticky xl:top-20 xl:self-start ${className}`}
    >
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 shadow-token-xs">
        <div className="flex items-center gap-2">
          <PanelsTopLeft size={16} className="text-[var(--accent-primary)]" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{copy.slides}</h2>
            <p className="sr-only">{copy.slidesHint}</p>
          </div>
          <span className="ms-auto rounded-full bg-[var(--surface-container-high)] px-2 py-0.5 text-xs text-[var(--text-secondary)]">
            {scenes.length}<span className="sr-only"> {copy.slideCount}</span>
          </span>
        </div>

        {loading ? (
          <div className="mt-3 flex gap-2 overflow-hidden xl:block xl:space-y-2" role="status">
            <span className="sr-only">{copy.loadingSlides}</span>
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="visus-loading-sheen h-28 min-w-40 rounded-xl bg-[var(--surface-container-high)] xl:min-w-0"
              />
            ))}
          </div>
        ) : scenes.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center">
            <p className="text-sm font-semibold text-[var(--text-primary)]">{copy.noSlides}</p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{copy.noSlidesHint}</p>
          </div>
        ) : (
          <div
            className="rail-scroll mt-3 flex snap-x gap-2.5 overflow-x-auto overscroll-contain p-1 xl:max-h-[calc(100dvh-11rem)] xl:snap-none xl:flex-col xl:overflow-y-auto xl:overflow-x-hidden"
            role="list"
          >
            {scenes.map((scene, index) => {
              const selected = scene.key === selectedSceneKey;
              const dropTarget = dragOverIndex === index && draggedIndex !== index;
              const canMoveUp = index > 0;
              const canMoveDown = index < scenes.length - 1;
              return (
                <div
                  key={scene.key}
                  role="listitem"
                  draggable={!actionDisabled && scenes.length > 1}
                  onDragStart={(event) => {
                    setDraggedIndex(index);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', scene.key);
                  }}
                  onDragOver={(event) => {
                    if (actionDisabled || draggedIndex === null) return;
                    event.preventDefault();
                    setDragOverIndex(index);
                  }}
                  onDragLeave={() => setDragOverIndex(null)}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggedIndex !== null && draggedIndex !== index) {
                      onReorder?.(scenes[draggedIndex], draggedIndex, index);
                    }
                    setDraggedIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDraggedIndex(null);
                    setDragOverIndex(null);
                  }}
                  onContextMenu={(event) => openContextMenu(event, scene, index)}
                  data-selected={selected ? 'true' : undefined}
                  data-drop-target={dropTarget ? 'true' : undefined}
                  className={`group motion-studio-selection relative w-40 shrink-0 snap-start rounded-xl border xl:w-full ${
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--hover-accent-soft)] shadow-token-xs ring-2 ring-[color:var(--hover-accent-soft)]'
                      : dropTarget
                        ? 'border-[var(--accent-primary)] bg-[color:var(--hover-accent-soft)]'
                        : 'border-transparent bg-[var(--surface-container-high)] hover:border-[var(--border-subtle)]'
                  }`}
                  title={copy.dragToReorder}
                >
                  <button
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelect?.(scene, index)}
                    ref={(element) => { sceneButtons.current[index] = element; }}
                    onKeyDown={(event) => handleSceneKeyDown(event, index)}
                    className="focus-ring block min-h-11 w-full rounded-xl p-2 text-start"
                  >
                    <span className="sr-only">{copy.selectSlide} {formatNumber(index + 1)}</span>
                    <div
                      aria-hidden="true"
                      className="relative aspect-video overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--card-fallback)]"
                    >
                      <AuthenticatedMediaThumbnail
                        lazy
                        src={scene.thumbnailUrl}
                        alt=""
                        className="h-full w-full object-contain"
                        fallback={(
                          <span className="flex h-full flex-col items-center justify-center gap-1 text-[0.68rem] text-[var(--text-secondary)]">
                            <ImageOff size={16} />
                            {t('studio.noThumbnail')}
                          </span>
                        )}
                      />
                      <span className="absolute start-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[0.62rem] font-bold text-white">
                        {formatNumber(index + 1)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-start justify-between gap-2">
                      <bdi title={scene.title || scene.label} className="min-w-0 break-words text-xs font-semibold text-[var(--text-primary)] [overflow-wrap:anywhere] line-clamp-2">
                        {scene.title || scene.label || `${copy.slide} ${formatNumber(index + 1)}`}
                      </bdi>
                      {scene.status && scene.status !== 'unchanged' && (
                        <span className={`shrink-0 text-[0.62rem] font-semibold ${sceneStatusTone(scene.status)}`}>
                          {scene.status}
                        </span>
                      )}
                    </div>
                    {scene.text && scene.text !== scene.title && scene.fullText?.replace(/\s+/g, ' ').trim() !== scene.title && (
                      <p dir="auto" className="mt-1 line-clamp-1 break-words text-[0.68rem] leading-4 text-[var(--text-secondary)]">
                        {scene.text}
                      </p>
                    )}
                  </button>
                  <div className="motion-studio-status flex justify-end gap-1 px-2 pb-2 xl:absolute xl:end-2 xl:top-2 xl:p-0 xl:opacity-0 xl:group-hover:opacity-100 xl:group-focus-within:opacity-100">
                    <IconActionButton
                      label={copy.moveUp}
                      disabled={actionDisabled || !canMoveUp}
                      onClick={() => onMove?.(scene, index, 'up')}
                    >
                      <ArrowUp size={13} />
                    </IconActionButton>
                    <IconActionButton
                      label={copy.moveDown}
                      disabled={actionDisabled || !canMoveDown}
                      onClick={() => onMove?.(scene, index, 'down')}
                    >
                      <ArrowDown size={13} />
                    </IconActionButton>
                    <IconActionButton
                      label={copy.slideActions}
                      onClick={(event) => openContextMenu(event, scene, index)}
                    >
                      <MoreVertical size={13} />
                    </IconActionButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {menu}
    </aside>
  );
}

function IconActionButton({ label, disabled = false, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      className="focus-ring motion-interactive inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/70 text-white shadow-sm hover:bg-black/85 enabled:active:scale-[0.96] disabled:opacity-40 xl:h-7 xl:w-7"
    >
      {children}
    </button>
  );
}

function SlideMenuItem({ icon, label, disabled = false, title = '', danger = false, onClick }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={title || label}
      onClick={onClick}
      className={`focus-ring motion-interactive flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-start text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
        danger
          ? 'text-[color:var(--status-danger-fg)] hover:bg-[color:var(--status-danger-bg)]'
          : 'text-[var(--text-primary)] hover:bg-[color:var(--hover-surface)]'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function normalizedRenderStatus(renderStatus) {
  return String(renderStatus?.status || renderStatus || '').trim().toLowerCase();
}

function renderProgressValue(renderStatus, state) {
  if (!renderStatus || typeof renderStatus !== 'object') return null;
  if (state !== 'processing' && state !== 'completed') return null;
  const progress = Number(renderStatus.progress);
  return Number.isFinite(progress) ? progress : null;
}

export function StudioRenderStatus({ copy: providedCopy = null, renderStatus, projectStatus = '' }) {
  const documentCopy = useStudioWorkspaceCopy();
  const copy = providedCopy || documentCopy;
  const status = normalizedRenderStatus(renderStatus) || String(projectStatus || '').toLowerCase();
  const failed = status.includes('fail') || status.includes('error');
  const active = ['running', 'processing', 'started'].includes(status);
  const queued = ['queued', 'pending'].includes(status);
  const ready = ['ready', 'done', 'completed', 'published'].includes(status);
  const state = failed ? 'failed' : active ? 'processing' : queued ? 'queued' : ready ? 'completed' : 'idle';
  const dataState = failed ? 'failed' : active ? 'active' : queued ? 'queued' : ready ? 'ready' : 'draft';
  const label = failed
    ? copy.renderFailed
    : active
      ? copy.renderProcessing
      : queued
        ? copy.renderQueued
        : ready
          ? copy.renderReady
          : copy.renderDraft;
  const progress = renderProgressValue(renderStatus, state);

  return (
    <TaskStatus
      data-testid="studio-render-status"
      data-render-state={dataState}
      aria-label={copy.renderStatus}
      state={state}
      title={`${copy.renderStatus}: ${label}`}
      progress={progress}
      showProgressTitle={false}
      className="motion-studio-status"
    />
  );
}

export function StudioCompactWorkspaceSwitcher({
  copy: providedCopy = null,
  activeWorkspace = 'canvas',
  workspaces = [],
  onWorkspaceChange,
  className = '',
}) {
  const documentCopy = useStudioWorkspaceCopy();
  const copy = providedCopy || documentCopy;
  const visibleWorkspaces = workspaces.filter((workspace) => workspace?.key && workspace?.label);

  if (visibleWorkspaces.length === 0) return null;

  return (
    <nav
      aria-label={copy.compactWorkspaceLabel}
      data-testid="studio-compact-workspace-switcher"
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-lowest)] p-1 shadow-token-xs ${className}`}
    >
      <div className="grid min-w-0 grid-cols-3 gap-1">
        {visibleWorkspaces.map((workspace) => {
          const selected = workspace.key === activeWorkspace;
          return (
            <button
              key={workspace.key}
              type="button"
              aria-current={selected ? 'page' : undefined}
              aria-controls={workspace.controls}
              onClick={() => onWorkspaceChange?.(workspace.key)}
              className={`focus-ring motion-studio-selection flex min-h-10 min-w-0 flex-col items-center justify-center rounded-lg px-2 py-1.5 text-center text-xs font-semibold leading-tight ${
                selected
                  ? 'bg-[var(--surface-container-highest)] text-[var(--accent-primary)] shadow-token-xs ring-1 ring-inset ring-[var(--outline-variant)]'
                  : 'text-[var(--text-secondary)] hover:bg-[color:var(--hover-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="max-w-full whitespace-normal break-words [overflow-wrap:anywhere]">{workspace.label}</span>
              {workspace.detail && (
                <span className="mt-0.5 max-w-full whitespace-normal break-words text-xs font-medium text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                  {workspace.detail}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function workflowStepTone(status) {
  if (status === 'complete') {
    return {
      shell: 'border-[color:var(--status-success-fg)] bg-[color:var(--status-success-bg)] text-[color:var(--status-success-fg)]',
      dot: 'bg-[color:var(--status-success-fg)] text-[var(--surface-container-lowest)]',
    };
  }
  if (status === 'active') {
    return {
      shell: 'border-[color:var(--accent-primary)] bg-[color:var(--hover-accent-soft)] text-[var(--accent-primary)] shadow-token-xs',
      dot: 'bg-[var(--accent-primary)] text-[var(--accent-inverse)]',
    };
  }
  if (status === 'blocked') {
    return {
      shell: 'border-[color:var(--status-warning-fg)] bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)]',
      dot: 'bg-[color:var(--status-warning-fg)] text-[var(--surface-container-lowest)]',
    };
  }
  return {
    shell: 'border-transparent bg-[var(--surface-container-low)] text-[var(--text-secondary)]',
    dot: 'bg-[var(--surface-container-highest)] text-[var(--text-secondary)]',
  };
}

const GUIDANCE_STATUS_VARIANTS = {
  ready: 'success',
  'needs-attention': 'warning',
  blocked: 'danger',
  rendering: 'info',
  failed: 'danger',
  published: 'success',
};

const GUIDANCE_ITEM_VARIANTS = {
  ready: 'success',
  'needs-attention': 'warning',
  blocked: 'danger',
  'in-progress': 'info',
  'not-required': 'neutral',
  failed: 'danger',
};

const GUIDANCE_STATUS_ICONS = {
  ready: CheckCircle2,
  'needs-attention': AlertTriangle,
  blocked: AlertTriangle,
  rendering: LoaderCircle,
  failed: AlertTriangle,
  published: CheckCircle2,
};

const GUIDANCE_STATUS_COPY_KEYS = {
  ready: 'guidanceStatusReady',
  'needs-attention': 'guidanceStatusNeedsAttention',
  blocked: 'guidanceStatusBlocked',
  rendering: 'guidanceStatusRendering',
  failed: 'guidanceStatusFailed',
  published: 'guidanceStatusPublished',
};

const GUIDANCE_ITEM_COPY_KEYS = {
  ready: 'guidanceItemReady',
  'needs-attention': 'guidanceItemNeedsAttention',
  blocked: 'guidanceItemBlocked',
  'in-progress': 'guidanceItemInProgress',
  'not-required': 'guidanceItemNotRequired',
  failed: 'guidanceItemFailed',
};

function guidanceStatusIcon(status) {
  return GUIDANCE_STATUS_ICONS[status] || Sparkles;
}

function visibleGuidanceActions(actions = []) {
  return actions.filter((action) => action?.label);
}

export function StudioSmartGuidance({
  copy: providedCopy = null,
  status = 'needs-attention',
  title = '',
  summary = '',
  readiness = [],
  blockers = [],
  nextAction = null,
  secondaryActions = [],
  compact = false,
  className = '',
}) {
  const documentCopy = useStudioWorkspaceCopy();
  const copy = providedCopy || documentCopy;
  const visibleReadiness = readiness.filter((item) => item?.label && item?.state);
  const visibleBlockers = blockers.filter((item) => item?.title || item?.detail);
  const visibleSecondaryActions = visibleGuidanceActions(secondaryActions);
  const primaryAction = nextAction?.action?.label ? nextAction.action : null;
  const StatusIcon = guidanceStatusIcon(status);
  const statusVariant = GUIDANCE_STATUS_VARIANTS[status] || 'warning';
  const statusLabel = copy[GUIDANCE_STATUS_COPY_KEYS[status]] || copy.guidanceStatusNeedsAttention;

  return (
    <section
      data-testid="studio-smart-guidance"
      data-status={status}
      aria-labelledby="studio-smart-guidance-title"
      className={`motion-studio-panel rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-lowest)] p-3 shadow-token-xs sm:p-4 ${className}`}
    >
      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge variant={statusVariant} size="md">
              <StatusIcon size={14} className={status === 'rendering' ? 'motion-safe:animate-spin' : ''} />
              <span>{statusLabel}</span>
            </Badge>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              {copy.guidanceEyebrow}
            </p>
          </div>
          <h2
            id="studio-smart-guidance-title"
            className="mt-2 text-lg font-bold leading-snug text-[var(--text-primary)]"
          >
            {title || copy.guidanceTitle}
          </h2>
          {summary && (
            <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
              {summary}
            </p>
          )}
        </div>

        {(nextAction?.title || primaryAction || visibleSecondaryActions.length > 0) && (
          <div className="min-w-0 space-y-2 xl:min-w-[16rem] xl:max-w-[22rem] xl:text-end">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              {copy.guidanceActionTitle || copy.creatorNextBestAction}
            </p>
            {nextAction?.title && nextAction.showTitle !== false && (
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {nextAction.title}
              </p>
            )}
            {nextAction?.detail && nextAction.showDetail !== false && (
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                {nextAction.detail}
              </p>
            )}
            <div className="flex min-w-0 flex-wrap gap-2 xl:justify-end">
              {primaryAction && (
                <Button
                  variant={primaryAction.variant || 'primary'}
                  size="sm"
                  onClick={primaryAction.onClick}
                  disabled={primaryAction.disabled}
                  title={primaryAction.title || primaryAction.label}
                >
                  {primaryAction.icon}
                  <span>{primaryAction.label}</span>
                </Button>
              )}
              {visibleSecondaryActions.map((action) => (
                <Button
                  key={action.key || action.label}
                  variant={action.variant || 'secondary'}
                  size="sm"
                  onClick={action.onClick}
                  disabled={action.disabled}
                  title={action.title || action.label}
                >
                  {action.icon}
                  <span>{action.label}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className={`mt-3 grid min-w-0 gap-3 border-t border-[var(--border-subtle)] pt-3 ${compact ? 'lg:grid-cols-1' : 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]'}`}>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            {copy.guidanceReadinessTitle}
          </p>
          <ul className="mt-2 space-y-2" aria-label={copy.guidanceReadinessLabel}>
            {visibleReadiness.map((item) => {
              const itemVariant = GUIDANCE_ITEM_VARIANTS[item.state] || 'neutral';
              const stateLabel = item.stateLabel || copy[GUIDANCE_ITEM_COPY_KEYS[item.state]] || item.state;
              return (
                <li key={item.key || item.label} className="flex min-w-0 items-start gap-2 text-sm">
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-container-low)] text-[var(--text-secondary)]" aria-hidden="true">
                    {item.state === 'ready' ? <Check size={12} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                      <Badge variant={itemVariant}>{stateLabel}</Badge>
                    </span>
                    {item.detail && (
                      <span className="mt-0.5 block text-xs leading-5 text-[var(--text-secondary)]">
                        {item.detail}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            {copy.guidanceBlockersTitle}
          </p>
          {visibleBlockers.length > 0 ? (
            <ul className="mt-2 space-y-2" aria-label={copy.guidanceBlockersLabel}>
              {visibleBlockers.map((blocker) => {
                const blockerVariant = blocker.severity === 'critical' ? 'danger' : blocker.severity === 'info' ? 'info' : 'warning';
                const severityLabel = blocker.severityLabel || (blocker.severity === 'critical' ? copy.guidanceCriticalBlocker : copy.guidanceWarning);
                return (
                  <li
                    key={blocker.key || blocker.title || blocker.detail}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-container-low)] p-2.5"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant={blockerVariant}>{severityLabel}</Badge>
                      {blocker.status && (
                        <span className="min-w-0 text-xs font-medium text-[var(--text-secondary)]">{blocker.status}</span>
                      )}
                    </div>
                    {blocker.title && (
                      <p className="mt-2 text-sm font-semibold text-[var(--text-primary)]">{blocker.title}</p>
                    )}
                    {blocker.detail && (
                      <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{blocker.detail}</p>
                    )}
                    {blocker.action?.label && (
                      <div className="mt-2">
                        <Button
                          variant={blocker.action.variant || 'secondary'}
                          size="sm"
                          onClick={blocker.action.onClick}
                          disabled={blocker.action.disabled}
                          title={blocker.action.title || blocker.action.label}
                        >
                          {blocker.action.icon}
                          <span>{blocker.action.label}</span>
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-container-low)] px-3 py-2 text-sm text-[var(--text-secondary)]">
              {copy.guidanceNoBlockers}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export function StudioWorkflowStrip({ steps = [] }) {
  const { t } = useI18n();
  return (
    <section
      aria-label={t('ux5.production')}
      data-testid="studio-workflow-strip"
      className="space-y-2 rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 shadow-token-xs"
    >
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <Clapperboard size={17} className="text-[var(--accent-primary)]" aria-hidden="true" />
        {t('ux5.production')}
      </h2>
      <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {steps.map(step => {
          const tone = workflowStepTone(step.status);
          const Icon = { complete: Check, active: Clock3, blocked: AlertTriangle }[step.status] || Circle;
          return (
            <li
              key={step.key}
              className={`motion-studio-status flex min-w-0 items-start gap-1.5 rounded-control border p-2 ${tone.shell}`}
              aria-current={step.status === 'active' ? 'step' : undefined}
            >
              <span className={`grid size-5 shrink-0 place-items-center rounded-full ${tone.dot}`} aria-hidden="true">
                <Icon size={12} />
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block text-xs font-bold">{step.label}</span>
                <span className="mt-0.5 block text-xs leading-snug">{step.detail}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function StudioCreatorHeader({
  copy: providedCopy = null,
  title = '',
  description = '',
  metadata = [],
  chips = [],
  nextActionTitle = '',
  nextActionDetail = '',
  primaryAction = null,
  secondaryActions = [],
  renderStatus = null,
  projectStatus = '',
  showNextAction = true,
  showRenderStatus = true,
  actions = null,
}) {
  const documentCopy = useStudioWorkspaceCopy();
  const copy = providedCopy || documentCopy;
  const visibleMetadata = metadata.filter((item) => item?.label && item?.value);
  const visibleChips = chips.filter((chip) => chip?.label);
  const visibleSecondaryActions = secondaryActions.filter((action) => action?.label);
  const showActionRow = showNextAction && (
    nextActionTitle
    || nextActionDetail
    || primaryAction?.label
    || visibleSecondaryActions.length > 0
  );

  return (
    <section
      data-testid="studio-creator-header"
      aria-labelledby="studio-creator-header-title"
      className="feature-wash motion-studio-panel rounded-card border border-[var(--border-subtle)] px-3 py-3 sm:px-4"
    >
      <div className="grid min-w-0 gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center sm:gap-4">
        <div className="min-w-0">
          {showNextAction && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              <Sparkles size={13} />
              <span>{copy.creatorEyebrow}</span>
            </p>
          )}
          <h2
            id="studio-creator-header-title"
            className="font-[var(--font-display)] text-xl font-extrabold leading-tight [overflow-wrap:anywhere] sm:text-2xl"
          >
            <bdi>{title || copy.creatorUntitledLesson}</bdi>
          </h2>
          {description && (
            <p className="mt-1 hidden max-w-3xl text-sm leading-5 text-[var(--text-secondary)] sm:block">
              {description}
            </p>
          )}

          {visibleMetadata.length > 0 && (
            <dl
              aria-label={copy.creatorMetadataLabel}
              className="mt-2 hidden flex-wrap items-center gap-x-3 gap-y-2 text-xs sm:flex text-[var(--text-secondary)]"
            >
              {visibleMetadata.map((item, index) => (
                <div
                  key={item.key || item.label}
                  className={`flex min-w-0 items-center gap-1.5 ${index > 0 ? 'border-s border-[var(--border-subtle)] ps-3' : ''}`}
                >
                  <dt className="shrink-0 font-semibold text-[var(--text-primary)]">{item.label}</dt>
                  <dd className="min-w-0 truncate">{item.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          {visibleChips.length > 0 && (
            <div role="group" className="flex flex-wrap gap-1.5 sm:justify-end" aria-label={copy.creatorSummaryLabel}>
              {visibleChips.map((chip) => (
                <Badge
                  key={chip.key || chip.label}
                  variant={chip.variant || 'neutral'}
                  size="md"
                  title={chip.title || chip.label}
                >
                  {chip.icon}
                  <span>{chip.label}</span>
                </Badge>
              ))}
            </div>
          )}
          {showRenderStatus && <StudioRenderStatus copy={copy} renderStatus={renderStatus} projectStatus={projectStatus} />}
          {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>

      {showActionRow && (
        <div className="mt-4 grid gap-3 border-t border-[var(--border-subtle)] pt-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              {copy.creatorNextBestAction}
            </p>
            <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              {nextActionTitle || copy.creatorContinueEditing}
            </p>
            {nextActionDetail && (
              <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                {nextActionDetail}
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-wrap gap-2 lg:justify-end">
            {primaryAction?.label && (
              <Button
                variant={primaryAction.variant || 'primary'}
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
                title={primaryAction.title || primaryAction.label}
              >
                {primaryAction.icon}
                <span>{primaryAction.label}</span>
              </Button>
            )}
            {visibleSecondaryActions.map((action) => (
              <Button
                key={action.key || action.label}
                variant={action.variant || 'secondary'}
                onClick={action.onClick}
                disabled={action.disabled}
                title={action.title || action.label}
              >
                {action.icon}
                <span>{action.label}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function StudioInspectorHeading({
  projectTitle = '',
  sceneLabel = '',
  sectionLabel = '',
  attentionCount = 0,
}) {
  const copy = studioWorkspaceCopy(useDocumentLocale());
  const contextItems = [
    sceneLabel ? { key: 'scene', label: copy.inspectorSceneLabel, value: sceneLabel } : null,
    sectionLabel ? { key: 'section', label: copy.inspectorSectionLabel, value: sectionLabel } : null,
    Number(attentionCount) > 0
      ? { key: 'attention', label: copy.inspectorAttentionLabel, value: `${copy.inspectorAttentionLabel}: ${attentionCount}` }
      : null,
  ].filter(Boolean);

  return (
    <div data-testid="studio-inspector-heading" className="min-w-0">
      <h2 className="text-base font-bold text-[var(--text-primary)]">{copy.inspector}</h2>
      {projectTitle && <p dir="auto" className="mt-0.5 text-xs text-[var(--text-secondary)]">{projectTitle}</p>}
      {contextItems.length > 0 && (
        <dl
          aria-label={copy.inspectorContextLabel}
          className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
        >
          {contextItems.map((item) => (
            <div
              key={item.key}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                item.key === 'attention'
                  ? 'border-[color:var(--status-warning-fg)] bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-container-low)] text-[var(--text-secondary)]'
              }`}
            >
              <dt className="sr-only">{item.label}</dt>
              <dd className="max-w-[12rem] truncate font-medium">{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function StudioDetailDisclosure({ label, children, className = '' }) {
  return (
    <details className={`group min-w-0 rounded-control border border-[var(--border-subtle)] ${className}`}>
      <summary className="focus-ring flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-control px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)]">
        {label}
        <ChevronDown size={15} className="shrink-0 group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-2 border-t border-[var(--border-subtle)] px-3 py-2">
        {children}
      </div>
    </details>
  );
}

export function StudioMoreActionsLabel() {
  const copy = studioWorkspaceCopy(useDocumentLocale());
  return copy.moreActions;
}

export function StudioSaveStatus({
  saving = false,
  hasChanges = false,
  lastSavedAt = '',
  error = '',
  message = '',
}) {
  const copy = studioWorkspaceCopy(useDocumentLocale());
  const Icon = error ? AlertTriangle : saving ? LoaderCircle : hasChanges ? Clock3 : CheckCircle2;
  const state = error ? 'error' : saving ? 'saving' : hasChanges ? 'unsaved' : 'saved';
  const label = error
    ? error
    : saving
      ? copy.saving
      : hasChanges
        ? copy.unsavedChanges
        : message || copy.saved;

  return (
    <div
      aria-live="polite"
      data-state={state}
      className={`motion-studio-status flex min-w-0 items-center gap-1.5 rounded-control py-1 text-xs ${
        error
          ? 'bg-[color:var(--status-danger-bg)] px-2 text-[color:var(--status-danger-fg)]'
          : hasChanges || saving
            ? 'bg-[color:var(--status-warning-bg)] px-2 text-[color:var(--status-warning-fg)]'
            : 'text-[var(--text-secondary)]'
      }`}
    >
      <Icon size={15} aria-hidden="true" className={saving ? 'shrink-0 animate-spin' : 'shrink-0'} />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <p dir="auto" className="break-words font-semibold [overflow-wrap:anywhere]">{label}</p>
        {!error && !saving && hasChanges && message && <p dir="auto" className="[overflow-wrap:anywhere]">{message}</p>}
        {!error && !message && !saving && !hasChanges && lastSavedAt && <p>{copy.lastSaved} · {lastSavedAt}</p>}
      </div>
    </div>
  );
}

export function StudioEmptyState({ kind = 'project', title = '', hint = '', children }) {
  const copy = studioWorkspaceCopy(useDocumentLocale());
  const defaults = {
    project: [copy.noProjectTitle, copy.noProjectHint],
    slide: [copy.noSlideTitle, copy.noSlideHint],
    assets: [copy.noAssetsTitle, copy.noAssetsHint],
    avatar: [copy.noAvatarTitle, copy.noAvatarHint],
    narration: [copy.noNarrationTitle, copy.noNarrationHint],
  };
  const [defaultTitle, defaultHint] = defaults[kind] || defaults.project;

  return (
    <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-container-low)] p-4 text-sm">
      <p className="font-semibold text-[var(--text-primary)]">{title || defaultTitle}</p>
      <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{hint || defaultHint}</p>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

export function StudioStartOption({
  icon = null,
  title = '',
  description = '',
  badge = '',
  actionLabel = '',
  onAction,
  disabled = false,
  compact = false,
  className = '',
}) {
  const descriptionId = useId();

  if (!title || !actionLabel) return null;

  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onAction}
        disabled={disabled}
        aria-describedby={description ? descriptionId : undefined}
        className={`focus-ring motion-interactive group flex h-full w-full min-w-0 items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-low)] p-3 text-start enabled:hover:bg-[color:var(--hover-surface)] disabled:cursor-not-allowed disabled:opacity-65 ${compact ? 'sm:p-3' : 'sm:p-4'} ${className}`}
      >
        {icon && (
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--surface-container-high)] text-[var(--accent-primary)] ring-1 ring-inset ring-[var(--border-subtle)]"
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[var(--text-primary)]">{title}</span>
            {badge && <Badge variant="accent">{badge}</Badge>}
          </span>
          {description && (
            <span
              id={descriptionId}
              className="mt-1 block text-xs leading-5 text-[var(--text-secondary)]"
            >
              {description}
            </span>
          )}
          <span className="mt-3 inline-flex text-xs font-semibold text-[var(--accent-primary)]">
            {actionLabel}
          </span>
        </span>
      </button>
    </li>
  );
}

export function StudioFirstRunOnboarding({
  copy: providedCopy = null,
  options = [],
  onDismiss,
  compact = false,
  className = '',
}) {
  const documentCopy = useStudioWorkspaceCopy();
  const copy = providedCopy || documentCopy;
  const visibleOptions = options.filter((option) => option?.title && option?.actionLabel);
  const steps = [
    copy.firstRunStepContent,
    copy.firstRunStepAvatarVoice,
    copy.firstRunStepPreview,
    copy.firstRunStepRenderPublish,
  ].filter(Boolean);

  if (visibleOptions.length === 0) return null;

  return (
    <section
      data-testid="studio-first-run-onboarding"
      aria-labelledby="studio-first-run-title"
      className={`motion-studio-panel rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-lowest)] p-3 shadow-token-xs sm:p-4 ${className}`}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
            <Sparkles size={13} />
            <span>{copy.firstRunEyebrow}</span>
          </p>
          <h2
            id="studio-first-run-title"
            className="mt-2 text-xl font-bold leading-snug text-[var(--text-primary)] sm:text-2xl"
          >
            {copy.firstRunTitle}
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--text-secondary)]">
            {copy.firstRunDescription}
          </p>
        </div>
        {onDismiss && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            title={copy.firstRunDismiss}
            aria-label={copy.firstRunDismiss}
            className="shrink-0"
          >
            <X size={14} />
            <span>{copy.firstRunDismiss}</span>
          </Button>
        )}
      </div>

      <ul
        aria-label={copy.firstRunOptionsLabel}
        className={`mt-3 grid min-w-0 gap-2 ${compact ? 'lg:grid-cols-1' : 'lg:grid-cols-3'}`}
      >
        {visibleOptions.map(({ key, ...option }) => (
          <StudioStartOption
            key={key || option.title}
            compact={compact}
            {...option}
          />
        ))}
      </ul>

      {steps.length > 0 && (
        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
            {copy.firstRunStepLabel}
          </p>
          <ol
            aria-label={copy.firstRunStepsLabel}
            className="mt-2 grid min-w-0 gap-2 text-sm text-[var(--text-secondary)] sm:grid-cols-2 xl:grid-cols-4"
          >
            {steps.map((step, index) => (
              <li key={step} className="flex min-w-0 items-start gap-2">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--surface-container-high)] text-[0.68rem] font-bold text-[var(--accent-primary)]">
                  {index + 1}
                </span>
                <span className="min-w-0 leading-5">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

export function StudioInspectorSection({
  icon = null,
  title,
  summary = '',
  description = '',
  status = null,
  actions = null,
  defaultOpen = true,
  className = '',
  children,
}) {
  return (
    <details
      open={defaultOpen}
      className={`group motion-studio-status rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-lowest)]/80 ${className}`}
    >
      <summary className="focus-ring motion-interactive flex cursor-pointer list-none items-start justify-between gap-3 rounded-xl px-3 py-2.5">
        <span className="flex min-w-0 flex-1 items-start gap-2.5">
          {icon && (
            <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--surface-container-low)] text-[var(--text-secondary)]" aria-hidden="true">
              {icon}
            </span>
          )}
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[var(--text-primary)]">{title}</span>
            {(description || summary) && (
              <span className="mt-0.5 block text-xs leading-5 text-[var(--text-secondary)]">{description || summary}</span>
            )}
            {status && <span className="mt-2 flex min-w-0 flex-wrap gap-1.5">{status}</span>}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {actions}
          <ChevronDown size={16} className="motion-disclosure text-[var(--text-secondary)] group-open:rotate-180" />
        </span>
      </summary>
      <div className="motion-studio-panel space-y-3 border-t border-[var(--border-subtle)] px-3 py-3">
        {children}
      </div>
    </details>
  );
}

export function StudioToolbarGroup({ label, children }) {
  return (
    <div role="group" className="motion-studio-status flex min-w-0 flex-wrap items-center gap-1.5" aria-label={label}>
      {children}
    </div>
  );
}
