import { useEffect, useId, useRef, useState } from 'react';
import { Play, Search } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { fetchCatalogFeed } from '../../api';
import { sectionsFromFeed } from '../../lib/content';
import { useI18n } from '../../i18n/I18nProvider';
import Button from './Button';
import useHeaderDisclosure from './useHeaderDisclosure';

const PAGE_FILTERS = new Set(['/', '/browse', '/studio', '/watch', '/library', '/my-lessons', '/moderation']);

export default function HeaderSearch({ searchQuery = '', onSearchQueryChange }) {
  const location = useLocation();
  const { t } = useI18n();
  const { open, setOpen, scopeRef, triggerRef, dismiss, onKeyDown, onBlur } = useHeaderDisclosure();
  const [draft, setDraft] = useState('');
  const [response, setResponse] = useState(null);
  const panelId = useId();
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const query = draft.trim();
  const canFilterPage = PAGE_FILTERS.has(location.pathname) || location.pathname.startsWith('/channel/');
  const result = response?.query === query ? response : null;

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search, setOpen]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open]);

  useEffect(() => {
    if (!open || !query) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const payload = await fetchCatalogFeed({ query, limit: 6 }, { signal: controller.signal });
        const lessons = sectionsFromFeed(payload)[0]?.items ?? [];
        if (!controller.signal.aborted) setResponse({ query, lessons });
      } catch {
        if (!controller.signal.aborted) setResponse({ query, error: true });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const handleResultKeys = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = Array.from(listRef.current?.querySelectorAll('a') ?? []);
    const index = links.indexOf(event.target);
    if (!links.length || (index < 0 && event.target !== inputRef.current)) return;
    if (index < 0 && event.key === 'ArrowUp') return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    const focusTarget = next < 0 ? inputRef.current : links[Math.min(next, links.length - 1)];
    focusTarget?.focus();
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (canFilterPage && onSearchQueryChange) {
      onSearchQueryChange(query);
      dismiss(true);
    } else {
      listRef.current?.querySelector('a')?.focus();
    }
  };

  const status = !query ? '' : !result ? t('common.loading')
    : result.error ? t('ux5.searchError') : !result.lessons.length ? t('ux5.searchEmpty') : '';

  return (
    <div ref={scopeRef} onKeyDown={onKeyDown} onBlur={onBlur}>
      <button
        ref={triggerRef}
        type="button"
        className="header-icon"
        aria-label={t('navigation.globalSearchLabel')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          if (open) dismiss();
          else {
            setDraft(canFilterPage ? searchQuery : '');
            setResponse(null);
            setOpen(true);
          }
        }}
      >
        <Search size={19} aria-hidden="true" />
      </button>
      {open && (
        <div
          id={panelId}
          role="search"
          aria-label={t('navigation.globalSearchLabel')}
          onKeyDown={handleResultKeys}
          className="motion-popover-in absolute inset-x-2 top-full z-[60] mt-2 rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 shadow-token-lg sm:inset-x-auto sm:end-4 sm:w-[min(29rem,calc(100vw-2rem))]"
        >
          <form onSubmit={handleSubmit} className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="search"
              value={draft}
              onChange={event => {
                setResponse(null);
                setDraft(event.target.value);
              }}
              aria-label={t('ux5.searchTitles')}
              placeholder={t('ux5.searchTitles')}
              className="focus-ring min-h-11 min-w-[8rem] flex-1 rounded-control border border-[var(--border-subtle)] bg-[var(--surface-container-low)] px-3 text-sm placeholder:text-[var(--outline)]"
            />
            {canFilterPage && onSearchQueryChange && (
              <Button type="submit" variant="secondary">{t('ux5.filterPage')}</Button>
            )}
          </form>
          <p role="status" className={status ? 'px-2 pt-3 text-sm text-[var(--text-secondary)]' : 'sr-only'}>
            {status}
          </p>
          {Boolean(result?.lessons?.length) && (
            <ul ref={listRef} className="rail-scroll mt-2 max-h-[min(45dvh,22rem)] space-y-1 overflow-y-auto p-1">
              {result.lessons.map(lesson => (
                <li key={lesson.id}>
                  <Link
                    to={`/watch?lesson=${lesson.id}`}
                    onClick={() => dismiss(true)}
                    className="focus-ring motion-interactive flex min-h-11 items-center gap-3 rounded-control px-2 py-2 text-sm hover:bg-[var(--hover-accent-soft)]"
                  >
                    <Play size={16} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <bdi className="block font-semibold">{lesson.title}</bdi>
                      <bdi className="block text-xs text-[var(--text-secondary)]">{lesson.teacherName}</bdi>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
