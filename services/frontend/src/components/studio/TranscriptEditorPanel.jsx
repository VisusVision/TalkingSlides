import { useI18n } from '../../i18n/I18nProvider';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  LoaderCircle,
  Merge,
  Pencil,
  RefreshCcw,
  RotateCcw,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { fetchJobStatus, fetchProjectTranscript, transcriptPageAction, updateProjectTranscript } from '../../api';
import Button from '../ui/Button';
import ModalShell from '../ui/ModalShell';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
const LOCAL_DRAFT_DB_NAME = 'visus-studio-local-drafts';
const LOCAL_DRAFT_STORE_NAME = 'drafts';
const AVATAR_LAYOUT_POSITIONS = new Set(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
const AVATAR_LAYOUT_SIZES = new Set(['small', 'medium', 'large']);

function textValue(value) {
  return value === null || value === undefined ? '' : String(value);
}

export function normalizeTranscriptAvatarLayout(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const next = {};
  const position = String(source.position || '').trim().toLowerCase();
  const size = String(source.size || '').trim().toLowerCase();
  if (AVATAR_LAYOUT_POSITIONS.has(position)) next.position = position;
  if (AVATAR_LAYOUT_SIZES.has(size)) next.size = size;
  if (typeof source.visible === 'boolean') next.visible = source.visible;
  return next;
}

function cloneEditorDocument(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const document = { ...value };
  if (value.scene && typeof value.scene === 'object' && !Array.isArray(value.scene)) {
    document.scene = { ...value.scene };
    if (value.scene.avatar_layout && typeof value.scene.avatar_layout === 'object') {
      document.scene.avatar_layout = { ...value.scene.avatar_layout };
    }
  }
  return document;
}

export function pageWithTranscriptAvatarLayout(page, value) {
  const nextPage = { ...page };
  const editorDocument = cloneEditorDocument(page?.editor_document);
  const scene = editorDocument.scene && typeof editorDocument.scene === 'object'
    ? { ...editorDocument.scene }
    : {};
  const avatarLayout = normalizeTranscriptAvatarLayout(value);
  if (Object.keys(avatarLayout).length) {
    scene.avatar_layout = avatarLayout;
  } else {
    delete scene.avatar_layout;
  }
  if (Object.keys(scene).length) {
    editorDocument.scene = scene;
  } else {
    delete editorDocument.scene;
  }
  nextPage.editor_document = editorDocument;
  return nextPage;
}

function narrationValue(page) {
  if (page && Object.prototype.hasOwnProperty.call(page, 'narration_text')) {
    return textValue(page.narration_text);
  }
  return textValue(page?.original_text);
}

function displayValue(page) {
  if (page && Object.prototype.hasOwnProperty.call(page, 'original_text')) {
    return textValue(page.original_text);
  }
  return narrationValue(page);
}

function escapeHtml(value) {
  return textValue(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function narrationToHtml(value) {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, '<br />');
}

function previewText(value, maxChars = 260) {
  const normalized = textValue(value).replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars - 1).trim()}...` : normalized;
}

function narrationToEditorDocument(value, html) {
  const paragraphs = textValue(value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((text, index) => ({ index, text }));

  return {
    version: 1,
    html,
    paragraphs,
  };
}

function editorTextFlags(page) {
  const flags = page?.editor_document?.text && typeof page.editor_document.text === 'object'
    ? page.editor_document.text
    : {};
  const displayText = displayValue(page).replace(/\s+/g, ' ').trim();
  const narrationText = narrationValue(page).replace(/\s+/g, ' ').trim();
  return {
    narration_customized: Boolean(
      flags.narration_customized
        || (narrationText && displayText !== narrationText),
    ),
    display_text_customized: Boolean(flags.display_text_customized),
  };
}

function displayToEditorDocument(value, html, flags = {}) {
  return {
    ...narrationToEditorDocument(value, html),
    text: {
      narration_customized: Boolean(flags.narration_customized),
      display_text_customized: Boolean(flags.display_text_customized),
    },
  };
}

function clonePage(page, index) {
  return {
    id: page?.id,
    page_key: page?.page_key,
    order: page?.order ?? index,
    source_slide_index: page?.source_slide_index,
    split_index: page?.split_index,
    original_text: textValue(page?.original_text),
    narration_text: narrationValue(page),
    rich_text_html: textValue(page?.rich_text_html),
    editor_document: cloneEditorDocument(page?.editor_document),
    subtitle_chunks: Array.isArray(page?.subtitle_chunks) ? [...page.subtitle_chunks] : [],
    whiteboard_mode: Boolean(page?.whiteboard_mode),
  };
}

function normalizePages(pages) {
  return Array.isArray(pages) ? pages.map((page, index) => clonePage(page, index)) : [];
}

function pageKey(page, index) {
  return String(page?.page_key || page?.id || `page-${index}`);
}

function pageLabel(page, index) {
  return page?.source_slide_index !== undefined && page?.source_slide_index !== null
    ? `Slide ${Number(page.source_slide_index) + 1}`
    : `Slide ${index + 1}`;
}

function pageDescriptor(page, index) {
  const key = page?.page_key ? ` (${page.page_key})` : '';
  return `${pageLabel(page, index)}${key}`;
}

export function transcriptContentSignature(page) {
  const flags = editorTextFlags(page);
  return JSON.stringify({
    original_text: textValue(page?.original_text),
    narration_text: textValue(page?.narration_text),
    whiteboard_mode: Boolean(page?.whiteboard_mode),
    narration_customized: flags.narration_customized,
    display_text_customized: flags.display_text_customized,
  });
}

export function editableSignature(page) {
  const scene = page?.editor_document?.scene;
  return JSON.stringify({
    content: transcriptContentSignature(page),
    avatar_layout: normalizeTranscriptAvatarLayout(scene?.avatar_layout),
  });
}

function editablePagesMatch(leftPages, rightPages) {
  const left = Array.isArray(leftPages) ? leftPages : [];
  const right = Array.isArray(rightPages) ? rightPages : [];
  if (left.length !== right.length) return false;
  return left.every((page, index) => editableSignature(page) === editableSignature(right[index]));
}

function hasDoubleBlankLine(value) {
  return /\n\s*\n/.test(textValue(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
}

function splitByBlankLines(value) {
  return textValue(value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n\s*\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function diffLabelForPage(page, index, dirtyPageIndexes) {
  const narration = textValue(page?.narration_text);
  if (!narration.trim()) return 'empty';
  if (hasDoubleBlankLine(narration)) return 'split candidate';
  if (dirtyPageIndexes.has(index)) return 'edited';
  return 'unchanged';
}

export function buildPayloadPage(page, { avatarLayoutOnly = false } = {}) {
  const narrationText = textValue(page?.narration_text);
  const displayText = displayValue(page);
  const html = narrationToHtml(displayText);
  const flags = editorTextFlags(page);
  const currentScene = page?.editor_document?.scene;
  const scene = currentScene && typeof currentScene === 'object' && !Array.isArray(currentScene)
    ? { ...currentScene }
    : {};
  const avatarLayout = normalizeTranscriptAvatarLayout(scene.avatar_layout);
  scene.avatar_layout = Object.keys(avatarLayout).length ? avatarLayout : null;
  const payload = avatarLayoutOnly
    ? { editor_document: { scene: { avatar_layout: scene.avatar_layout } } }
    : {
        original_text: displayText,
        narration_text: narrationText,
        rich_text_html: html,
        editor_document: {
          ...displayToEditorDocument(displayText, html, flags),
          scene,
        },
        whiteboard_mode: Boolean(page?.whiteboard_mode),
      };

  for (const key of ['id', 'page_key', 'order', 'source_slide_index', 'split_index']) {
    if (page?.[key] !== undefined && page?.[key] !== null && page?.[key] !== '') {
      payload[key] = page[key];
    }
  }

  return payload;
}

function localTranscriptDraftKey(scope, projectId) {
  const safeScope = encodeURIComponent(textValue(scope || 'anonymous').trim() || 'anonymous');
  return `visus-studio-local-draft-${safeScope}-${projectId || 'none'}-transcript`;
}

function localTranscriptDraftKeySuffix(projectId) {
  return `-${projectId || 'none'}-transcript`;
}

function localDraftStores() {
  const stores = [];
  try {
    if (typeof localStorage !== 'undefined') stores.push(localStorage);
  } catch {
    // Ignore blocked storage access.
  }
  try {
    if (typeof sessionStorage !== 'undefined') stores.push(sessionStorage);
  } catch {
    // Ignore blocked storage access.
  }
  if (typeof window !== 'undefined') {
    for (const storeName of ['localStorage', 'sessionStorage']) {
      try {
        const store = window[storeName];
        if (store && !stores.includes(store)) stores.push(store);
      } catch {
        // Ignore blocked storage access.
      }
    }
  }
  return stores;
}

function readHistoryTranscriptDraft(key, projectId) {
  if (typeof window === 'undefined') return null;
  try {
    const drafts = window.history.state?.visusTranscriptDrafts;
    if (!drafts || typeof drafts !== 'object') return null;
    const parsed = drafts[key] || Object.entries(drafts).find(([draftKey]) => (
      draftKey.endsWith(localTranscriptDraftKeySuffix(projectId))
    ))?.[1] || null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeHistoryTranscriptDraft(key, draft) {
  if (typeof window === 'undefined') return;
  try {
    const currentState = window.history.state && typeof window.history.state === 'object'
      ? window.history.state
      : {};
    const drafts = currentState.visusTranscriptDrafts && typeof currentState.visusTranscriptDrafts === 'object'
      ? currentState.visusTranscriptDrafts
      : {};
    window.history.replaceState({
      ...currentState,
      visusTranscriptDrafts: {
        ...drafts,
        [key]: draft,
      },
    }, document.title);
  } catch {
    // History state is only a same-tab fallback.
  }
}

function clearHistoryTranscriptDraft(key) {
  if (typeof window === 'undefined') return;
  try {
    const currentState = window.history.state && typeof window.history.state === 'object'
      ? window.history.state
      : {};
    const drafts = currentState.visusTranscriptDrafts && typeof currentState.visusTranscriptDrafts === 'object'
      ? { ...currentState.visusTranscriptDrafts }
      : {};
    if (!Object.prototype.hasOwnProperty.call(drafts, key)) return;
    delete drafts[key];
    window.history.replaceState({
      ...currentState,
      visusTranscriptDrafts: drafts,
    }, document.title);
  } catch {
    // History state is only a same-tab fallback.
  }
}

function openLocalDraftDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const request = indexedDB.open(LOCAL_DRAFT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_DRAFT_STORE_NAME)) {
        db.createObjectStore(LOCAL_DRAFT_STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function readIndexedTranscriptDraft(scope, projectId) {
  const db = await openLocalDraftDb();
  if (!db) return null;
  const key = localTranscriptDraftKey(scope, projectId);
  const fallbackSuffix = localTranscriptDraftKeySuffix(projectId);
  return new Promise((resolve) => {
    const transaction = db.transaction(LOCAL_DRAFT_STORE_NAME, 'readonly');
    const store = transaction.objectStore(LOCAL_DRAFT_STORE_NAME);
    const exactRequest = store.get(key);
    exactRequest.onsuccess = () => {
      if (exactRequest.result?.draft) {
        resolve(exactRequest.result.draft);
        db.close();
        return;
      }
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) {
          resolve(null);
          db.close();
          return;
        }
        if (String(cursor.key || '').endsWith(fallbackSuffix) && cursor.value?.draft) {
          resolve(cursor.value.draft);
          db.close();
          return;
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => {
        resolve(null);
        db.close();
      };
    };
    exactRequest.onerror = () => {
      resolve(null);
      db.close();
    };
  });
}

async function writeIndexedTranscriptDraft(key, draft) {
  const db = await openLocalDraftDb();
  if (!db) return;
  await new Promise((resolve) => {
    const transaction = db.transaction(LOCAL_DRAFT_STORE_NAME, 'readwrite');
    transaction.objectStore(LOCAL_DRAFT_STORE_NAME).put({ key, draft, updatedAt: Date.now() });
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
  db.close();
}

async function clearIndexedTranscriptDraft(scope, projectId) {
  const db = await openLocalDraftDb();
  if (!db) return;
  const key = localTranscriptDraftKey(scope, projectId);
  const fallbackSuffix = localTranscriptDraftKeySuffix(projectId);
  await new Promise((resolve) => {
    const transaction = db.transaction(LOCAL_DRAFT_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(LOCAL_DRAFT_STORE_NAME);
    store.delete(key);
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      if (String(cursor.key || '').endsWith(fallbackSuffix)) {
        cursor.delete();
      }
      cursor.continue();
    };
    transaction.oncomplete = resolve;
    transaction.onerror = resolve;
    transaction.onabort = resolve;
  });
  db.close();
}

function readLocalTranscriptDraft(scope, projectId) {
  if (typeof window === 'undefined' || !projectId) return null;
  const key = localTranscriptDraftKey(scope, projectId);
  const fallbackSuffix = localTranscriptDraftKeySuffix(projectId);
  for (const store of localDraftStores()) {
    try {
      const parsed = JSON.parse(store.getItem(key) || 'null');
      if (parsed && typeof parsed === 'object') return parsed;
      for (let index = 0; index < store.length; index += 1) {
        const fallbackKey = store.key(index);
        if (!fallbackKey || fallbackKey === key || !fallbackKey.endsWith(fallbackSuffix)) continue;
        const fallbackParsed = JSON.parse(store.getItem(fallbackKey) || 'null');
        if (fallbackParsed && typeof fallbackParsed === 'object') return fallbackParsed;
      }
    } catch {
      try {
        store.removeItem(key);
      } catch {
        // Ignore storage cleanup failures.
      }
    }
  }
  return readHistoryTranscriptDraft(key, projectId);
}

function writeLocalTranscriptDraft(scope, projectId, pages, baseRevision) {
  if (typeof window === 'undefined' || !projectId) return;
  const key = localTranscriptDraftKey(scope, projectId);
  const draft = {
    version: 2,
    baseRevision,
    pages: normalizePages(pages).map(buildPayloadPage),
    updatedAt: Date.now(),
  };
  const payload = JSON.stringify(draft);
  writeHistoryTranscriptDraft(key, draft);
  writeIndexedTranscriptDraft(key, draft);
  localDraftStores().forEach((store) => {
    try {
      store.setItem(key, payload);
    } catch (err) {
      if (typeof console !== 'undefined') {
        console.warn('Transcript local draft could not be saved.', err);
      }
    }
  });
}

function clearLocalTranscriptDraft(scope, projectId) {
  if (typeof window === 'undefined' || !projectId) return;
  const key = localTranscriptDraftKey(scope, projectId);
  clearHistoryTranscriptDraft(key);
  clearIndexedTranscriptDraft(scope, projectId);
  localDraftStores().forEach((store) => {
    try {
      store.removeItem(key);
    } catch {
      // Ignore storage cleanup failures.
    }
  });
}

async function refetchTranscriptPages(projectId) {
  const payload = await fetchProjectTranscript(projectId);
  return Array.isArray(payload?.pages) ? payload.pages : [];
}

function jobStatusLabel(payload) {
  if (!payload) return '';
  if (payload.notfound) return 'Job not found';
  const raw = textValue(payload.status).trim();
  const progress = Number(payload.progress);
  if (Number.isFinite(progress) && raw) return `${raw} (${progress}%)`;
  return raw || 'Queued';
}

function isTerminalStatus(payload) {
  if (!payload) return false;
  if (payload.notfound) return true;
  const status = textValue(payload.status).trim().toLowerCase();
  return ['done', 'ready', 'success', 'succeeded', 'failed', 'error'].includes(status);
}

function isFailureStatus(payload) {
  if (!payload) return false;
  if (payload.notfound) return true;
  const status = textValue(payload.status).trim().toLowerCase();
  return ['failed', 'error'].includes(status);
}

function wait(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function findPageIndexByIdOrKey(pages, page) {
  if (!Array.isArray(pages) || !page) return -1;
  return pages.findIndex((candidate) => {
    if (page.id && candidate?.id === page.id) return true;
    if (page.page_key && candidate?.page_key === page.page_key) return true;
    return false;
  });
}

function actionLabel(action) {
  return {
    split_page: 'Split page',
    merge_with_next: 'Merge with next',
    merge_with_previous: 'Merge with previous',
    reorder_pages: 'Reorder pages',
    delete_page: 'Delete page',
    restore_page: 'Restore page',
  }[action] || 'Page action';
}

function suggestionDraftNarrationText(suggestion = {}) {
  return textValue(suggestion.draft_narration || suggestion.copy_text).trim();
}

function suggestionDraftLabel(suggestion = {}) {
  const provider = textValue(suggestion.generated_by || suggestion.provider).trim().toLowerCase();
  if (provider === 'heuristic' || provider === 'local_heuristic' || suggestion.ai_generated === false) {
    return 'Heuristic suggestion';
  }
  return 'AI draft';
}

const TranscriptEditorPanel = forwardRef(function TranscriptEditorPanel({
  project,
  pages,
  localDraftScope = 'anonymous',
  loading = false,
  selectedPageKey = '',
  selectedPageIndex = 0,
  moderationPageWarnings = {},
  focusMode = false,
  showLocalActions = true,
  scrollContainerRef,
  readOnly = false,
  onSelectPage,
  onPagesUpdated,
  getDraftRevision,
  onDraftConflict,
  onProjectRefresh,
  onModerationUpdated,
  onDraftStatusChange,
  onJobStatusChange,
  onDirtyChange,
}, ref) {
  const { t, formatNumber } = useI18n();
  const [draftPages, setDraftPages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [rerendering, setRerendering] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [jobStatus, setJobStatus] = useState(null);
  const [pollingStartedAt, setPollingStartedAt] = useState(null);
  const [actioning, setActioning] = useState(false);
  const [rerenderAfterAction, setRerenderAfterAction] = useState(false);
  const [deletedPages, setDeletedPages] = useState([]);
  const [pendingConfirmation, setPendingConfirmation] = useState(null);
  const [pendingLocalDraft, setPendingLocalDraft] = useState(null);
  const [displayEditKeys, setDisplayEditKeys] = useState({});
  const [aiAppliedDraftsByPageKey, setAiAppliedDraftsByPageKey] = useState({});
  const mountedRef = useRef(false);
  const lastProjectIdRef = useRef(null);
  const draftPagesRef = useRef([]);
  const previousSourcePagesRef = useRef([]);
  const pageRefs = useRef({});

  const sourcePages = useMemo(() => normalizePages(pages), [pages]);
  const activePageKey = selectedPageKey || pageKey(draftPages[selectedPageIndex], selectedPageIndex || 0);
  const selectedDraftIndex = useMemo(() => {
    const indexByKey = draftPages.findIndex((page, index) => pageKey(page, index) === activePageKey);
    if (indexByKey >= 0) return indexByKey;
    if (selectedPageIndex >= 0 && selectedPageIndex < draftPages.length) return selectedPageIndex;
    return draftPages.length ? 0 : -1;
  }, [activePageKey, draftPages, selectedPageIndex]);
  const selectedDraftPage = selectedDraftIndex >= 0 ? draftPages[selectedDraftIndex] : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    draftPagesRef.current = draftPages;
  }, [draftPages]);

  useEffect(() => {
    const projectChanged = lastProjectIdRef.current !== project?.id;
    const currentDraftPages = draftPagesRef.current;
    const previousSourcePages = previousSourcePagesRef.current;
    const hasLocalEdits = !editablePagesMatch(currentDraftPages, previousSourcePages);
    const incomingMatchesLocalDraft = editablePagesMatch(currentDraftPages, sourcePages);

    if (projectChanged || !hasLocalEdits || incomingMatchesLocalDraft) {
      setDraftPages(sourcePages);
      draftPagesRef.current = sourcePages;
    }
    previousSourcePagesRef.current = sourcePages;

    if (lastProjectIdRef.current !== project?.id) {
      lastProjectIdRef.current = project?.id;
      setError('');
      setStatusMessage('');
      setJobStatus(null);
      setPollingStartedAt(null);
      setDeletedPages([]);
      setPendingConfirmation(null);
      setPendingLocalDraft(null);
      setDisplayEditKeys({});
      setAiAppliedDraftsByPageKey({});
    }
  }, [project?.id, sourcePages]);

  useEffect(() => {
    if (readOnly || !project?.id || loading || !sourcePages.length) {
      setPendingLocalDraft(null);
      return;
    }
    let cancelled = false;
    const applyStoredDraft = (stored) => {
      if (cancelled) return;
      const storedPages = normalizePages(stored?.pages);
      if (!stored || !storedPages.length || editablePagesMatch(storedPages, sourcePages)) {
        clearLocalTranscriptDraft(localDraftScope, project.id);
        setPendingLocalDraft(null);
        return;
      }
      setPendingLocalDraft({
        ...stored,
        pages: storedPages,
      });
    };
    const stored = readLocalTranscriptDraft(localDraftScope, project.id);
    if (stored) {
      applyStoredDraft(stored);
    } else {
      readIndexedTranscriptDraft(localDraftScope, project.id).then(applyStoredDraft);
    }
    return () => {
      cancelled = true;
    };
  }, [loading, localDraftScope, project?.id, readOnly, sourcePages]);

  const dirtyPageIndexes = useMemo(() => {
    const dirty = new Set();
    draftPages.forEach((page, index) => {
      const source = sourcePages[index];
      if (!source || editableSignature(page) !== editableSignature(source)) {
        dirty.add(index);
      }
    });
    return dirty;
  }, [draftPages, sourcePages]);

  const isDirty = dirtyPageIndexes.size > 0 || draftPages.length !== sourcePages.length;
  const hasTextChanges = useMemo(() => (
    draftPages.length !== sourcePages.length
    || draftPages.some((page, index) => (
      !sourcePages[index]
      || transcriptContentSignature(page) !== transcriptContentSignature(sourcePages[index])
    ))
  ), [draftPages, sourcePages]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (readOnly || !project?.id) return;
    if (isDirty) {
      writeLocalTranscriptDraft(localDraftScope, project.id, draftPages, getDraftRevision?.(project.id));
    }
  }, [draftPages, getDraftRevision, isDirty, localDraftScope, project?.id, readOnly]);

  useEffect(() => {
    if (readOnly || !project?.id) return undefined;
    const persistBeforeUnload = () => {
      const currentPages = draftPagesRef.current;
      if (!editablePagesMatch(currentPages, sourcePages)) {
        writeLocalTranscriptDraft(localDraftScope, project.id, currentPages, getDraftRevision?.(project.id));
      }
    };
    window.addEventListener('pagehide', persistBeforeUnload);
    window.addEventListener('beforeunload', persistBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', persistBeforeUnload);
      window.removeEventListener('beforeunload', persistBeforeUnload);
    };
  }, [getDraftRevision, localDraftScope, project?.id, readOnly, sourcePages]);

  const draftStatusByKey = useMemo(() => {
    return draftPages.reduce((acc, page, index) => {
      const key = pageKey(page, index);
      acc[key] = {
        index,
        status: diffLabelForPage(page, index, dirtyPageIndexes),
        dirty: dirtyPageIndexes.has(index),
        display_text: displayValue(page),
        narration_text: textValue(page?.narration_text),
        avatar_layout: normalizeTranscriptAvatarLayout(page?.editor_document?.scene?.avatar_layout),
      };
      return acc;
    }, {});
  }, [dirtyPageIndexes, draftPages]);

  useEffect(() => {
    onDraftStatusChange?.(draftStatusByKey);
  }, [draftStatusByKey, onDraftStatusChange]);

  useEffect(() => {
    const node = pageRefs.current[activePageKey];
    if (!node) return;
    if (!scrollContainerRef) {
      node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    // Studio owns the inspector viewport. Do not move the document or the canvas.
    const viewport = scrollContainerRef.current;
    if (!viewport?.clientHeight || viewport.scrollHeight <= viewport.clientHeight || !node.getClientRects().length) return;
    if (selectedDraftIndex <= 0) {
      viewport.scrollTop = 0;
      return;
    }
    const bounds = viewport.getBoundingClientRect();
    const scene = node.getBoundingClientRect();
    if (scene.top < bounds.top || scene.bottom > bounds.bottom) {
      viewport.scrollTop += scene.top - bounds.top;
    }
  }, [activePageKey, scrollContainerRef, selectedDraftIndex]);

  useEffect(() => {
    onJobStatusChange?.(jobStatus);
  }, [jobStatus, onJobStatusChange]);

  const persistLocalTranscriptPages = useCallback((nextPages) => {
    if (readOnly || !project?.id) return;
    const normalized = normalizePages(nextPages);
    if (editablePagesMatch(normalized, sourcePages)) {
      clearLocalTranscriptDraft(localDraftScope, project.id);
      return;
    }
    writeLocalTranscriptDraft(localDraftScope, project.id, normalized);
  }, [localDraftScope, project?.id, readOnly, sourcePages]);

  const updateDraftPage = useCallback((index, patch) => {
    setDraftPages((current) => {
      const nextPages = current.map((page, pageIndex) => (pageIndex === index ? { ...page, ...patch } : page));
      persistLocalTranscriptPages(nextPages);
      return nextPages;
    });
  }, [persistLocalTranscriptPages]);

  const updateAvatarLayout = useCallback((targetPageKey, targetPageIndex, value) => {
    setDraftPages((current) => {
      const nextPages = current.map((page, index) => {
        const matchesKey = targetPageKey && pageKey(page, index) === String(targetPageKey);
        const matchesIndex = !targetPageKey && index === Number(targetPageIndex);
        return matchesKey || matchesIndex ? pageWithTranscriptAvatarLayout(page, value) : page;
      });
      persistLocalTranscriptPages(nextPages);
      return nextPages;
    });
  }, [persistLocalTranscriptPages]);

  const updateDisplayText = useCallback((index, nextText) => {
    setDraftPages((current) => {
      const nextPages = current.map((page, pageIndex) => {
        if (pageIndex !== index) return page;
        const previousFlags = editorTextFlags(page);
        const flags = {
          ...previousFlags,
          display_text_customized: true,
        };
        const nextPage = {
          ...page,
          original_text: nextText,
          editor_document: {
            ...(page.editor_document || {}),
            text: flags,
          },
        };
        if (!previousFlags.narration_customized) {
          nextPage.narration_text = nextText;
        }
        return nextPage;
      });
      persistLocalTranscriptPages(nextPages);
      return nextPages;
    });
  }, [persistLocalTranscriptPages]);

  const updateNarrationText = useCallback((index, nextText) => {
    const key = pageKey(draftPages[index], index);
    if (key) {
      setAiAppliedDraftsByPageKey((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    setDraftPages((current) => {
      const nextPages = current.map((page, pageIndex) => {
        if (pageIndex !== index) return page;
        const flags = {
          ...editorTextFlags(page),
          narration_customized: true,
        };
        return {
          ...page,
          narration_text: nextText,
          editor_document: {
            ...(page.editor_document || {}),
            text: flags,
          },
        };
      });
      persistLocalTranscriptPages(nextPages);
      return nextPages;
    });
  }, [draftPages, persistLocalTranscriptPages]);

  const toggleDisplayEdit = useCallback((key) => {
    setDisplayEditKeys((current) => ({
      ...current,
      [key]: !current[key],
    }));
  }, []);

  const selectFromPages = useCallback(
    (nextPages, selectPage, fallbackIndex = 0) => {
      if (!Array.isArray(nextPages) || !nextPages.length) return;
      const index = findPageIndexByIdOrKey(nextPages, selectPage);
      const nextIndex = index >= 0 ? index : Math.min(Math.max(fallbackIndex, 0), nextPages.length - 1);
      onSelectPage?.(nextPages[nextIndex], nextIndex);
    },
    [onSelectPage],
  );

  const resetDraft = useCallback(() => {
    setDraftPages(normalizePages(pages));
    clearLocalTranscriptDraft(localDraftScope, project?.id);
    setPendingLocalDraft(null);
    setError('');
    setStatusMessage('Discarded unsaved transcript edits.');
    setJobStatus(null);
    setPollingStartedAt(null);
    setDisplayEditKeys({});
    setAiAppliedDraftsByPageKey({});
  }, [localDraftScope, pages, project?.id]);

  const canRestoreLocalDraft = Number.isSafeInteger(pendingLocalDraft?.baseRevision)
    && pendingLocalDraft.baseRevision === getDraftRevision?.(project?.id);

  const restoreLocalTranscriptDraft = useCallback(() => {
    if (!canRestoreLocalDraft || !pendingLocalDraft?.pages?.length) return;
    const restoredPages = normalizePages(pendingLocalDraft.pages);
    setDraftPages(restoredPages);
    draftPagesRef.current = restoredPages;
    setPendingLocalDraft(null);
    setError('');
    setStatusMessage('Unsaved local draft restored.');
  }, [canRestoreLocalDraft, pendingLocalDraft]);

  const discardLocalTranscriptDraft = useCallback(() => {
    clearLocalTranscriptDraft(localDraftScope, project?.id);
    setPendingLocalDraft(null);
    setStatusMessage('Local transcript draft discarded.');
  }, [localDraftScope, project?.id]);

  const pageDiffLabel = useCallback(
    (page, index) => diffLabelForPage(page, index, dirtyPageIndexes),
    [dirtyPageIndexes],
  );

  const pollRerenderJob = useCallback(
    async (jobId) => {
      const startedAt = Date.now();
      setPollingStartedAt(startedAt);
      setRerendering(true);

      try {
        while (Date.now() - startedAt <= POLL_TIMEOUT_MS) {
          await wait(POLL_INTERVAL_MS);
          if (!mountedRef.current) return;

          const payload = await fetchJobStatus(project.id, jobId);
          if (!mountedRef.current) return;
          setJobStatus(payload);

          if (isTerminalStatus(payload)) {
            if (isFailureStatus(payload)) {
              setError(payload?.error_message || 'Rerender job failed.');
            } else {
              if (Array.isArray(payload?.transcript_pages)) {
                onPagesUpdated?.(payload.transcript_pages);
              }
              setStatusMessage('Rerender completed.');
            }
            if (onProjectRefresh) {
              await onProjectRefresh();
            }
            return;
          }
        }

        if (mountedRef.current) {
          setStatusMessage('Rerender is still running. Refresh projects to check the latest status.');
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(err.message || 'Failed to poll rerender job status.');
        }
      } finally {
        if (mountedRef.current) {
          setRerendering(false);
        }
      }
    },
    [onPagesUpdated, onProjectRefresh, project?.id],
  );

  const runPageAction = useCallback(
    async (action, actionPayload, selection = {}) => {
      if (readOnly || !project?.id || actioning || saving || rerendering) return;
      const allowDirtyPageIndex =
        typeof selection.allowDirtyPageIndex === 'number' ? selection.allowDirtyPageIndex : null;
      const dirtyIndexes = Array.from(dirtyPageIndexes);
      const canUseSelectedDraft =
        allowDirtyPageIndex !== null &&
        draftPages.length === sourcePages.length &&
        dirtyIndexes.length > 0 &&
        dirtyIndexes.every((index) => index === allowDirtyPageIndex);

      if (isDirty && !canUseSelectedDraft) {
        setError('Save or discard unsaved transcript edits before using page structure controls.');
        setStatusMessage('');
        return;
      }

      setActioning(true);
      setError('');
      setStatusMessage(`${actionLabel(action)} in progress...`);
      setJobStatus(null);
      setPollingStartedAt(null);

      try {
        const response = await transcriptPageAction(project.id, {
          ...actionPayload,
          action,
          trigger_rerender: rerenderAfterAction,
          pause_sec: project?.tts_settings?.pause_seconds ?? undefined,
          lang_hint: 'auto',
        }, getDraftRevision?.(project.id));
        const updatedPages = Array.isArray(response?.pages) ? response.pages : [];
        const nextDeletedPages = Array.isArray(response?.deleted_pages) ? response.deleted_pages : deletedPages;
        if (updatedPages.length) {
          onPagesUpdated?.(updatedPages, response.draft_revision);
        }
        setDeletedPages(nextDeletedPages);

        const selectPage = selection.selectPage || null;
        const selectIndex = typeof selection.selectIndex === 'number' ? selection.selectIndex : selectedDraftIndex;
        selectFromPages(updatedPages, selectPage, selectIndex);

        if (onProjectRefresh) {
          await onProjectRefresh();
        }

        const changedCount = Array.isArray(response?.changed_page_keys) ? response.changed_page_keys.length : 0;
        setStatusMessage(
          rerenderAfterAction
            ? `${actionLabel(action)} complete. Rerender queued for this project.`
            : `${actionLabel(action)} complete${changedCount ? ` (${changedCount} page${changedCount === 1 ? '' : 's'} affected)` : ''}.`,
        );

        const job = response?.rerender_job;
        const jobId = job?.id;
        if (rerenderAfterAction && jobId) {
          setJobStatus(job);
          await pollRerenderJob(jobId);
        } else if (rerenderAfterAction) {
          setStatusMessage(`${actionLabel(action)} complete. No rerender job was returned.`);
        }
      } catch (err) {
        setError(err.message || `${actionLabel(action)} failed.`);
        setStatusMessage('');
      } finally {
        if (mountedRef.current) {
          setActioning(false);
        }
      }
    },
    [
      actioning,
      deletedPages,
      dirtyPageIndexes,
      draftPages.length,
      isDirty,
      onPagesUpdated,
      onProjectRefresh,
      pollRerenderJob,
      project,
      readOnly,
      rerenderAfterAction,
      rerendering,
      saving,
      selectFromPages,
      selectedDraftIndex,
      sourcePages.length,
    ],
  );

  const confirmPendingAction = useCallback(() => {
    const pending = pendingConfirmation;
    if (!pending) return;
    setPendingConfirmation(null);
    pending.onConfirm?.();
  }, [pendingConfirmation]);

  const splitSelectedPage = useCallback(() => {
    if (!selectedDraftPage?.id) return;
    const parts = splitByBlankLines(selectedDraftPage.narration_text);
    const displayParts = splitByBlankLines(displayValue(selectedDraftPage));
    const displayMatchesNarrationParts = displayParts.length === parts.length;
    if (parts.length < 2) {
      setError('Add a double blank line in the selected narration before splitting.');
      setStatusMessage('');
      return;
    }
    const otherDirtyIndexes = Array.from(dirtyPageIndexes).filter((index) => index !== selectedDraftIndex);
    if (otherDirtyIndexes.length > 0 || draftPages.length !== sourcePages.length) {
      setError('Save or discard edits on other pages before splitting the selected page.');
      setStatusMessage('');
      return;
    }
    setPendingConfirmation({
      title: 'Split selected narration',
      message: `Split creates ${parts.length} separate narration scenes using the same slide image/source. ${pageDescriptor(selectedDraftPage, selectedDraftIndex)} will keep the first part.`,
      confirmLabel: 'Confirm Split',
      onConfirm: () =>
        runPageAction(
          'split_page',
          {
            page_id: selectedDraftPage.id,
            parts: parts.map((part, index) => ({
              narration_text: part,
              original_text: displayMatchesNarrationParts ? displayParts[index] : part,
            })),
          },
          {
            selectPage: selectedDraftPage,
            selectIndex: selectedDraftIndex,
            allowDirtyPageIndex: selectedDraftIndex,
          },
        ),
    });
  }, [dirtyPageIndexes, draftPages.length, runPageAction, selectedDraftIndex, selectedDraftPage, sourcePages.length]);

  const mergeSelectedPage = useCallback(
    (direction) => {
      if (!selectedDraftPage?.id) return;
      const label = direction === 'previous' ? 'previous' : 'next';
      const affectedIndex = direction === 'previous' ? selectedDraftIndex - 1 : selectedDraftIndex + 1;
      const affectedPage = draftPages[affectedIndex];
      const survivor =
        direction === 'previous' && selectedDraftIndex > 0
          ? affectedPage
          : selectedDraftPage;
      setPendingConfirmation({
        title: `Merge with ${label}`,
        message: `${pageDescriptor(selectedDraftPage, selectedDraftIndex)} will be merged with ${pageDescriptor(affectedPage, affectedIndex)}. The merged-away page is soft-deleted and can be restored later.`,
        confirmLabel: 'Confirm Merge',
        onConfirm: () =>
          runPageAction(
            direction === 'previous' ? 'merge_with_previous' : 'merge_with_next',
            { page_id: selectedDraftPage.id },
            { selectPage: survivor, selectIndex: direction === 'previous' ? selectedDraftIndex - 1 : selectedDraftIndex },
          ),
      });
    },
    [draftPages, runPageAction, selectedDraftIndex, selectedDraftPage],
  );

  const moveSelectedPage = useCallback(
    (direction) => {
      if (!selectedDraftPage?.id) return;
      const targetIndex = direction === 'up' ? selectedDraftIndex - 1 : selectedDraftIndex + 1;
      if (targetIndex < 0 || targetIndex >= draftPages.length) return;
      const reordered = [...draftPages];
      const [moved] = reordered.splice(selectedDraftIndex, 1);
      reordered.splice(targetIndex, 0, moved);
      runPageAction(
        'reorder_pages',
        { page_ids: reordered.map((page) => page.id) },
        { selectPage: selectedDraftPage, selectIndex: targetIndex },
      );
    },
    [draftPages, runPageAction, selectedDraftIndex, selectedDraftPage],
  );

  const deleteSelectedPage = useCallback(() => {
    if (!selectedDraftPage?.id) return;
    const fallbackIndex = Math.min(selectedDraftIndex, Math.max(draftPages.length - 2, 0));
    setPendingConfirmation({
      title: 'Delete page',
      message: `${pageDescriptor(selectedDraftPage, selectedDraftIndex)} will be hidden from the active transcript but can be restored from Deleted Pages.`,
      confirmLabel: 'Confirm Delete',
      danger: true,
      onConfirm: () => runPageAction('delete_page', { page_id: selectedDraftPage.id }, { selectIndex: fallbackIndex }),
    });
  }, [draftPages.length, runPageAction, selectedDraftIndex, selectedDraftPage]);

  const restoreDeletedPage = useCallback(
    (page) => {
      if (!page?.id) return;
      setPendingConfirmation({
        title: 'Restore page',
        message: `${pageDescriptor(page, draftPages.length)} will be restored at the end of the active transcript.`,
        confirmLabel: 'Confirm Restore',
        onConfirm: () =>
          runPageAction(
            'restore_page',
            { page_id: page.id, position: 'end' },
            { selectPage: page, selectIndex: draftPages.length },
          ),
      });
    },
    [draftPages.length, runPageAction],
  );

  const controlsDisabled = readOnly || saving || rerendering || actioning;

  const applyNarrationDraftToPage = useCallback(
    ({ targetPage, targetIndex, nextText, currentNarrationRaw, draftLabel = 'AI draft' }) => {
      let updatedPage = null;
      setDraftPages((current) => {
        const nextPages = current.map((page, pageIndex) => {
          if (pageIndex !== targetIndex) return page;
          const flags = {
            ...editorTextFlags(page),
            narration_customized: true,
          };
          updatedPage = {
            ...page,
            narration_text: nextText,
            editor_document: {
              ...(page.editor_document || {}),
              text: flags,
            },
          };
          return updatedPage;
        });
        persistLocalTranscriptPages(nextPages);
        return nextPages;
      });
      const targetKey = pageKey(targetPage, targetIndex);
      setAiAppliedDraftsByPageKey((current) => ({
        ...current,
        [targetKey]: {
          previousText: currentNarrationRaw,
          appliedText: nextText,
          draftLabel,
          appliedAt: Date.now(),
        },
      }));
      setError('');
      setStatusMessage(`${draftLabel} applied. Review it, then save changes when ready.`);
      onSelectPage?.(updatedPage || targetPage, targetIndex);
      return { ok: true, pageIndex: targetIndex, pageKey: targetKey };
    },
    [onSelectPage, persistLocalTranscriptPages],
  );

  const applyNarrationSuggestion = useCallback((suggestion = {}) => {
    if (controlsDisabled) {
      return { ok: false, message: 'Transcript editor is busy.' };
    }
    const nextText = suggestionDraftNarrationText(suggestion);
    if (!nextText) {
      setError('This suggestion does not include draft narration to apply.');
      setStatusMessage('');
      return { ok: false, message: 'This suggestion does not include draft narration to apply.' };
    }

    const requestedKey = textValue(suggestion.pageKey || suggestion.page_key).trim();
    const requestedPageNumber = Number(suggestion.pageNumber || suggestion.page_number || 0);
    let targetIndex = -1;
    if (requestedKey) {
      targetIndex = draftPages.findIndex((page, index) => pageKey(page, index) === requestedKey);
    }
    if (targetIndex < 0 && Number.isFinite(requestedPageNumber) && requestedPageNumber > 0) {
      const index = Math.floor(requestedPageNumber) - 1;
      if (index >= 0 && index < draftPages.length) targetIndex = index;
    }
    if (targetIndex < 0) {
      const message = 'Could not find the target transcript page for this suggestion.';
      setError(message);
      setStatusMessage('');
      return { ok: false, message };
    }

    const targetPage = draftPages[targetIndex];
    const currentNarrationRaw = textValue(targetPage?.narration_text);
    const currentNarration = currentNarrationRaw.trim();
    const draftLabel = suggestionDraftLabel(suggestion);
    const draftLabelLower = draftLabel.toLowerCase();
    setError('');
    setStatusMessage('');
    setPendingConfirmation({
      kind: 'ai_draft',
      eyebrow: draftLabel,
      title: `Apply ${draftLabelLower} to this page?`,
      pageLabel: pageDescriptor(targetPage, targetIndex),
      currentPreview: previewText(currentNarration),
      draftPreview: previewText(nextText),
      draftPreviewLabel: `${draftLabel} preview`,
      message: currentNarration && currentNarration !== nextText
        ? 'This will replace the current draft narration for this page.'
        : 'This page does not have custom narration yet.',
      confirmLabel: `Apply ${draftLabelLower}`,
      onConfirm: () => applyNarrationDraftToPage({
        targetPage,
        targetIndex,
        nextText,
        currentNarrationRaw,
        draftLabel,
      }),
    });
    return { ok: false, cancelled: true, pendingConfirmation: true, message: 'Review the apply confirmation.' };
  }, [applyNarrationDraftToPage, controlsDisabled, draftPages]);

  const undoAiDraft = useCallback((index) => {
    const page = draftPages[index];
    const key = pageKey(page, index);
    const marker = aiAppliedDraftsByPageKey[key];
    if (!marker) return;
    const previousText = textValue(marker.previousText);
    setDraftPages((current) => {
      const nextPages = current.map((candidate, pageIndex) => {
        if (pageIndex !== index) return candidate;
        const flags = {
          ...editorTextFlags(candidate),
          narration_customized: true,
        };
        return {
          ...candidate,
          narration_text: previousText,
          editor_document: {
            ...(candidate.editor_document || {}),
            text: flags,
          },
        };
      });
      persistLocalTranscriptPages(nextPages);
      return nextPages;
    });
    setAiAppliedDraftsByPageKey((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setError('');
    setStatusMessage(`${marker.draftLabel || 'AI draft'} undone.`);
    onSelectPage?.({ ...page, narration_text: previousText }, index);
  }, [aiAppliedDraftsByPageKey, draftPages, onSelectPage, persistLocalTranscriptPages]);

  const saveTranscript = useCallback(
    async (options = {}) => {
      const { triggerRerender = false, renderWithAvatar, avatarEnabled } = options;
      if (readOnly) return project || null;
      if (!project?.id || saving || rerendering) return;

      setSaving(true);
      setError('');
      setStatusMessage(triggerRerender ? 'Saving transcript and starting rerender...' : 'Saving transcript...');
      setJobStatus(null);
      setPollingStartedAt(null);

      try {
        const payloadPages = draftPages.reduce((items, page, index) => {
          if (!dirtyPageIndexes.has(index)) return items;
          const sourcePage = sourcePages[index];
          const avatarLayoutOnly = Boolean(
            sourcePage
            && transcriptContentSignature(page) === transcriptContentSignature(sourcePage),
          );
          items.push(buildPayloadPage(page, { avatarLayoutOnly }));
          return items;
        }, []);
        if (!payloadPages.length && !triggerRerender) {
          setStatusMessage('No transcript changes to save.');
          return;
        }

        const transcriptOptions = {
          triggerRerender,
          draftRevision: getDraftRevision?.(project.id),
          pauseSec: project?.tts_settings?.pause_seconds ?? undefined,
          langHint: 'auto',
        };
        const hasAvatarOption =
          Object.prototype.hasOwnProperty.call(options, 'renderWithAvatar') ||
          Object.prototype.hasOwnProperty.call(options, 'avatarEnabled');
        if (triggerRerender && hasAvatarOption) {
          transcriptOptions.renderWithAvatar = Boolean(renderWithAvatar ?? avatarEnabled);
        }

        const response = await updateProjectTranscript(project.id, payloadPages, transcriptOptions);

        const updatedPages = Array.isArray(response?.pages) ? response.pages : await refetchTranscriptPages(project.id);
        if (Array.isArray(updatedPages)) {
          onPagesUpdated?.(updatedPages, response.draft_revision);
        }
        onModerationUpdated?.(response);
        clearLocalTranscriptDraft(localDraftScope, project.id);
        setPendingLocalDraft(null);
        setAiAppliedDraftsByPageKey({});
        setStatusMessage(triggerRerender ? (response?.message || 'Transcript saved. Rerender queued.') : 'Transcript saved.');

        if (onProjectRefresh) {
          await onProjectRefresh();
        }

        const job = response?.rerender_job;
        const jobId = job?.id;
        if (triggerRerender && jobId) {
          setJobStatus(job);
          await pollRerenderJob(jobId);
        } else if (triggerRerender) {
          setStatusMessage(response?.message || 'Transcript saved. Video rerender not required.');
        }
        return response;
      } catch (err) {
        if (!onDraftConflict?.(err)) setError(err.message || 'Failed to save transcript edits.');
        setStatusMessage('');
        if (!showLocalActions) {
          throw err;
        }
      } finally {
        if (mountedRef.current) {
          setSaving(false);
        }
      }
    },
    [dirtyPageIndexes, draftPages, getDraftRevision, localDraftScope, onDraftConflict, onModerationUpdated, onPagesUpdated, onProjectRefresh, pollRerenderJob, project, readOnly, rerendering, saving, showLocalActions, sourcePages],
  );

  useImperativeHandle(ref, () => ({
    save: saveTranscript,
    hasUnsavedChanges: () => isDirty,
    hasUnsavedTextChanges: () => hasTextChanges,
    isBusy: () => controlsDisabled,
    applyNarrationSuggestion,
    updateAvatarLayout,
  }), [applyNarrationSuggestion, controlsDisabled, hasTextChanges, isDirty, saveTranscript, updateAvatarLayout]);

  if (!project) {
    return (
      <div className="space-y-2">
        <p className="title-lg text-[var(--text-primary)]">Transcript</p>
        <p className="text-sm text-[var(--text-secondary)]">Select a lesson to edit its transcript.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-2">
        <p className="title-lg text-[var(--text-primary)]">Transcript</p>
        <p className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)]">
          <LoaderCircle size={14} className="animate-spin" />
          <span>Loading transcript pages...</span>
        </p>
      </div>
    );
  }

  if (!draftPages.length) {
    return (
      <div className="space-y-2">
        <p className="title-lg text-[var(--text-primary)]">Transcript</p>
        <p className="text-sm text-[var(--text-secondary)]">No transcript pages available yet.</p>
      </div>
    );
  }

  const actionControlsDisabled = controlsDisabled || isDirty;
  const selectedHasSplitParts = splitByBlankLines(selectedDraftPage?.narration_text).length >= 2;
  const otherDirtyIndexes = Array.from(dirtyPageIndexes).filter((index) => index !== selectedDraftIndex);
  const selectedOnlyDirty =
    isDirty &&
    draftPages.length === sourcePages.length &&
    dirtyPageIndexes.size > 0 &&
    otherDirtyIndexes.length === 0;
  const splitControlsDisabled =
    controlsDisabled ||
    !selectedDraftPage?.id ||
    !selectedHasSplitParts ||
    otherDirtyIndexes.length > 0 ||
    draftPages.length !== sourcePages.length;
  const PageControls = showLocalActions ? 'div' : 'details';
  const selectedIsFirst = selectedDraftIndex <= 0;
  const selectedIsLast = selectedDraftIndex < 0 || selectedDraftIndex >= draftPages.length - 1;

  return (
    <div className="space-y-4">
      {showLocalActions && <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="title-lg text-[var(--text-primary)]">Transcript</p>
          <p className="text-xs text-[var(--text-secondary)]">
            Edit slide display text and spoken narration separately.
            {readOnly ? ' Admin review mode is read only.' : ''}
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            readOnly
              ? 'bg-[color:var(--status-info-bg)] text-[color:var(--status-info-fg)]'
              : isDirty
              ? 'bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)]'
              : 'bg-[color:var(--status-success-bg)] text-[color:var(--status-success-fg)]'
          }`}
        >
          {readOnly ? 'Read only' : isDirty ? `${dirtyPageIndexes.size} unsaved change${dirtyPageIndexes.size === 1 ? '' : 's'}` : 'Saved'}
        </span>
      </div>}

      {pendingLocalDraft && !readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[color:var(--status-warning-bg)] px-3 py-2 text-xs font-semibold text-[color:var(--status-warning-fg)]">
          <span>{t(canRestoreLocalDraft ? 'studio.localDraftFound' : 'studio.localDraftChanged')}</span>
          {!canRestoreLocalDraft && (
            <textarea readOnly rows={4} className="w-full rounded-xl p-2"
              aria-label={t('studio.localDraftText')}
              value={pendingLocalDraft.pages.map(page => textValue(page.narration_text)).join('\n\n')}
            />
          )}
          <span className="flex gap-2">
            {canRestoreLocalDraft && (
              <Button size="sm" variant="secondary" onClick={restoreLocalTranscriptDraft}>{t('studio.localDraftRestore')}</Button>
            )}
            <Button size="sm" variant="ghost" onClick={discardLocalTranscriptDraft}>{t('studio.localDraftDiscard')}</Button>
          </span>
        </div>
      )}

      {!readOnly && showLocalActions ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => saveTranscript({ triggerRerender: false })} disabled={controlsDisabled || !isDirty}>
            {saving && !rerendering ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
            <span>Save</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={() => saveTranscript({ triggerRerender: true })} disabled={controlsDisabled}>
            {rerendering ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCcw size={14} />}
            <span>Save + Rerender</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={resetDraft} disabled={controlsDisabled || !isDirty}>
            <RotateCcw size={14} />
            <span>Discard Changes</span>
          </Button>
        </div>
      ) : !readOnly && isDirty ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={resetDraft} disabled={controlsDisabled}>
            <RotateCcw size={14} />
            <span>Discard Changes</span>
          </Button>
        </div>
      ) : null}

      {!readOnly && (
      <PageControls className={showLocalActions ? 'rounded-card token-surface p-3' : 'rounded-control border border-[var(--border-subtle)]'}>
        {!showLocalActions && (
          <summary className="focus-ring cursor-pointer rounded-control px-3 py-2.5 text-sm font-semibold">{t('ux2.pageTools')}</summary>
        )}
        <div className={showLocalActions ? 'space-y-3' : 'space-y-3 border-t border-[var(--border-subtle)] p-3'}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {showLocalActions && <p className="label-sm">Page Controls</p>}
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Split creates separate narration scenes from the same slide.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-xl px-2 py-1 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={rerenderAfterAction}
              onChange={(event) => setRerenderAfterAction(event.target.checked)}
              disabled={controlsDisabled}
            />
            <span>Rerender after page action</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={splitSelectedPage} disabled={splitControlsDisabled}>
            {actioning ? <LoaderCircle size={14} className="animate-spin" /> : <Scissors size={14} />}
            <span>Split by blank lines</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={() => mergeSelectedPage('previous')} disabled={actionControlsDisabled || !selectedDraftPage?.id || selectedIsFirst}>
            <Merge size={14} />
            <span>Merge with Previous</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={() => mergeSelectedPage('next')} disabled={actionControlsDisabled || !selectedDraftPage?.id || selectedIsLast}>
            <Merge size={14} />
            <span>Merge with Next</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => moveSelectedPage('up')} disabled={actionControlsDisabled || !selectedDraftPage?.id || selectedIsFirst}>
            <ArrowUp size={14} />
            <span>Move Up</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => moveSelectedPage('down')} disabled={actionControlsDisabled || !selectedDraftPage?.id || selectedIsLast}>
            <ArrowDown size={14} />
            <span>Move Down</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={deleteSelectedPage} disabled={actionControlsDisabled || !selectedDraftPage?.id || draftPages.length <= 1}>
            <Trash2 size={14} />
            <span>Delete Page</span>
          </Button>
        </div>

        {isDirty && (
          <p className="text-xs text-[var(--text-secondary)]">
            {selectedOnlyDirty && selectedHasSplitParts
              ? 'Split can use the current selected draft. Save or discard before merge, move, delete, or restore.'
              : 'Save or discard unsaved transcript edits before using page structure controls.'}
          </p>
        )}

        </div>

        {typeof document !== 'undefined' && createPortal((
        <ModalShell
          open={Boolean(pendingConfirmation)}
          titleId="transcript-confirmation-title"
          eyebrow={pendingConfirmation?.kind === 'ai_draft' ? pendingConfirmation?.eyebrow || 'AI draft' : 'Transcript action'}
          title={pendingConfirmation?.title || 'Confirm action'}
          onClose={() => setPendingConfirmation(null)}
          maxWidthClass="max-w-2xl"
          footer={(
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPendingConfirmation(null)} disabled={actioning}>
                <span>Cancel</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={confirmPendingAction}
                disabled={actioning}
              >
                {pendingConfirmation?.kind === 'ai_draft' && <Sparkles size={14} />}
                <span>{pendingConfirmation?.confirmLabel || 'Confirm'}</span>
              </Button>
            </div>
          )}
        >
          {pendingConfirmation?.kind === 'ai_draft' ? (
            <div className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                This only changes your Studio draft. Save changes when ready.
              </p>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-high)] p-3">
                <p className="text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">Page</p>
                <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">{pendingConfirmation.pageLabel}</p>
                <p className="mt-2 text-xs text-[var(--text-secondary)]">{pendingConfirmation.message}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-container-high)] p-3">
                  <p className="text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">Current narration</p>
                  <p className="mt-2 min-h-[4rem] whitespace-pre-wrap break-words text-sm leading-6 text-[var(--text-primary)]">
                    {pendingConfirmation.currentPreview || 'No current narration.'}
                  </p>
                </div>
                <div className="rounded-xl border border-[color:rgba(208,188,255,0.32)] bg-[color:rgba(208,188,255,0.08)] p-3">
                  <p className="text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-[var(--accent-primary)]">{pendingConfirmation.draftPreviewLabel || 'AI draft preview'}</p>
                  <p className="mt-2 min-h-[4rem] whitespace-pre-wrap break-words text-sm leading-6 text-[var(--text-primary)]">
                    {pendingConfirmation.draftPreview || 'No draft text.'}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm leading-6 text-[var(--text-secondary)]">{pendingConfirmation?.message}</p>
          )}
        </ModalShell>
        ), document.body)}

        {deletedPages.length > 0 && (
          <div className="space-y-2 rounded-xl bg-[var(--surface-container-high)] p-3">
            <p className="label-sm">Deleted Pages</p>
            {deletedPages.map((page, index) => (
              <div key={page.page_key || page.id || index} className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="line-clamp-1">
                  {page.page_key || `Deleted page ${index + 1}`} - {textValue(page.narration_text || page.original_text).replace(/\s+/g, ' ').trim() || 'No text'}
                </span>
                <Button size="sm" variant="secondary" onClick={() => restoreDeletedPage(page)} disabled={actionControlsDisabled}>
                  <Undo2 size={14} />
                  <span>Restore</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </PageControls>
      )}

      {(statusMessage || error || jobStatus) && (
        <div className="space-y-2 rounded-2xl token-surface p-3 text-sm">
          {statusMessage && (
            <p className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <CheckCircle2 size={14} />
              <span>{statusMessage}</span>
            </p>
          )}
          {error && (
            <p className="inline-flex items-center gap-2 text-[color:var(--status-danger-fg)]">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </p>
          )}
          {jobStatus && (
            <p className="text-xs text-[var(--text-secondary)]">
              Rerender job: {jobStatusLabel(jobStatus)}
              {pollingStartedAt ? ` - polling since ${new Date(pollingStartedAt).toLocaleTimeString()}` : ''}
            </p>
          )}
        </div>
      )}

      <div className="space-y-3">
        {draftPages.map((page, index) => {
          const label = page.source_slide_index !== undefined && page.source_slide_index !== null
            ? t('ux2.slideNumber', { number: formatNumber(Number(page.source_slide_index) + 1) })
            : t('ux2.slideNumber', { number: formatNumber(index + 1) });
          const narration = textValue(page.narration_text);
          const displayText = displayValue(page);
          const diffLabel = pageDiffLabel(page, index);
          const key = pageKey(page, index);
          const selected = key === activePageKey;
          const editingDisplay = Boolean(displayEditKeys[key]);
          const moderationWarning = moderationPageWarnings[key] || null;
          const moderationFields = new Set(moderationWarning?.fields || []);
          const hasModerationWarning = Boolean(moderationWarning);
          const displayWarned = moderationFields.has('original_text') || moderationFields.has('page');
          const narrationWarned = moderationFields.has('narration_text') || moderationFields.has('page');
          const displayMatchesNarration = Boolean(displayText.trim() && displayText === narration && !displayWarned);
          const aiDraftMarker = aiAppliedDraftsByPageKey[key] || null;

          return (
            <article
              key={key}
              ref={(node) => {
                if (node) {
                  pageRefs.current[key] = node;
                } else {
                  delete pageRefs.current[key];
                }
              }}
              onClick={() => onSelectPage?.(page, index)}
              className={`space-y-3 rounded-2xl p-3 transition ${
                selected
                  ? `border ${hasModerationWarning ? 'border-[color:var(--status-warning-fg)]' : 'border-[color:rgba(208,188,255,0.55)]'} bg-[var(--surface-container-low)]`
                  : hasModerationWarning
                    ? 'border border-[color:var(--status-warning-fg)] bg-[color:var(--status-warning-bg)]'
                    : 'token-surface'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-[var(--text-primary)]">{label}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    diffLabel === 'edited' || diffLabel === 'split candidate'
                      ? 'bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)]'
                      : diffLabel === 'empty'
                        ? 'bg-[color:var(--status-danger-bg)] text-[color:var(--status-danger-fg)]'
                        : 'bg-[color:var(--status-success-bg)] text-[color:var(--status-success-fg)]'
                  }`}
                >
                  {t('ux2.' + (diffLabel === 'split candidate' ? 'split' : diffLabel))}
                </span>
              </div>

              {hasModerationWarning && (
                <p className="inline-flex items-center gap-2 rounded-full bg-[color:var(--status-warning-bg)] px-3 py-1 text-xs font-semibold text-[color:var(--status-warning-fg)]">
                  <AlertTriangle size={12} />
                  <span>Moderation finding on this slide</span>
                </p>
              )}

              <div className={`rounded-xl p-3 ${
                displayWarned
                  ? 'border border-[color:var(--status-warning-fg)] bg-[color:var(--status-warning-bg)]'
                  : 'bg-[var(--surface-container-high)]'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="label-sm">{t('ux2.displayText')}</p>
                    {displayMatchesNarration && !editingDisplay && (
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">{t('ux2.displayMatchesNarration')}</p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleDisplayEdit(key);
                    }}
                    disabled={controlsDisabled}
                  >
                    <Pencil size={14} />
                    <span>{editingDisplay ? 'Done' : 'Edit'}</span>
                  </Button>
                </div>
                {editingDisplay ? (
                  <textarea
                    aria-label={t('ux2.displayText')}
                    dir="auto"
                    value={displayText}
                    onFocus={() => onSelectPage?.(page, index)}
                    onChange={(event) => updateDisplayText(index, event.target.value)}
                    readOnly={readOnly}
                    disabled={readOnly}
                    className={`focus-ring mt-2 min-h-[130px] w-full resize-y rounded-xl border bg-[var(--surface-elevated)] p-3 text-sm leading-6 text-[var(--text-primary)] ${
                      displayWarned ? 'border-[color:var(--status-warning-fg)]' : 'border-[var(--border-subtle)]'
                    }`}
                    placeholder="Text visible on the slide..."
                  />
                ) : !displayMatchesNarration && (
                  <p dir="auto" className="mt-2 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">
                    {displayText || 'No display text yet.'}
                  </p>
                )}
              </div>

              <div className={`block rounded-xl text-sm ${
                narrationWarned
                  ? 'border border-[color:var(--status-warning-fg)] bg-[color:var(--status-warning-bg)] p-3 text-[color:var(--status-warning-fg)]'
                  : aiDraftMarker
                    ? 'border border-[color:rgba(208,188,255,0.55)] bg-[color:rgba(208,188,255,0.11)] p-3 text-[var(--text-secondary)]'
                    : 'text-[var(--text-secondary)]'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{t('ux2.narration')}</span>
                  {aiDraftMarker && (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[color:rgba(208,188,255,0.18)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-primary)]">
                        <Sparkles size={12} />
                        <span>{aiDraftMarker.draftLabel || 'AI draft'}</span>
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          undoAiDraft(index);
                        }}
                        disabled={controlsDisabled}
                      >
                        <Undo2 size={14} />
                        <span>Undo</span>
                      </Button>
                    </span>
                  )}
                </div>
                <textarea
                  aria-label={t('ux2.narration')}
                  dir="auto"
                  value={narration}
                  onFocus={() => onSelectPage?.(page, index)}
                  onChange={(event) => updateNarrationText(index, event.target.value)}
                  readOnly={readOnly}
                  disabled={readOnly}
                  className={`focus-ring mt-1 w-full resize-y rounded-2xl border bg-[var(--surface-elevated)] p-4 text-[var(--text-primary)] ${
                    narrationWarned
                      ? 'border-[color:var(--status-warning-fg)]'
                      : aiDraftMarker
                        ? 'border-[color:rgba(208,188,255,0.7)] shadow-[0_0_0_1px_rgba(208,188,255,0.16)]'
                        : 'border-[var(--border-subtle)]'
                  } ${
                    focusMode ? 'min-h-[280px] text-base leading-7' : 'min-h-[135px] text-[0.95rem] leading-6'
                  }`}
                  placeholder={t('ux2.narrationHint')}
                />
              </div>

              {!narration.trim() && (
                <p className="inline-flex items-center gap-2 text-xs text-[color:var(--status-danger-fg)]">
                  <AlertTriangle size={12} />
                  <span>Narration is blank. Saving is allowed, but this slide may render without spoken text.</span>
                </p>
              )}

              {hasDoubleBlankLine(narration) && (
                <p className="text-xs text-[var(--text-secondary)]">
                  Double blank lines are ready for the Split by blank lines control. Normal Save keeps this as one page.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <label className="inline-flex items-center gap-2 rounded-xl px-2 py-1">
                  <input
                    type="checkbox"
                    checked={Boolean(page.whiteboard_mode)}
                    onFocus={() => onSelectPage?.(page, index)}
                    onChange={(event) => updateDraftPage(index, { whiteboard_mode: event.target.checked })}
                    disabled={readOnly}
                  />
                  <span>{t('ux2.whiteboardMode')}</span>
                </label>
                <span>{page.subtitle_chunks.length} subtitle chunk{page.subtitle_chunks.length === 1 ? '' : 's'}</span>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
});

export default TranscriptEditorPanel;
