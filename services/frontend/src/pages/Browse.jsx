import { useEffect, useMemo, useState } from 'react';
import { BookOpenText, Compass, SearchX } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { fetchCatalog, fetchCategories } from '../api';
import SurfaceCard from '../components/ui/SurfaceCard';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { PageContainer, PageHeader, PageSearch, PageToolbar } from '../components/ui/PageLayout';
import LessonActionButton from '../components/moderation/LessonActionButton';
import { useProductGuidanceCopy } from '../components/guidance/productGuidanceCopy';
import { usePageLoading } from '../components/ui/PageLoading';
import Skeleton from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18nProvider';
import { catalogTextIncludes } from '../utils/catalogSearch';
import { normalizeLesson } from '../lib/content';
import {
  clearRouteSessionState,
  onRouteReset,
  readRouteSessionState,
  writeRouteSessionState,
} from '../utils/routeSession';

function BrowseCatalogSkeleton() {
  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" role="status" aria-live="polite" aria-label="Loading browse catalog">
      <span className="sr-only">Loading browse catalog...</span>
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton.Card key={`browse-skeleton-${index}`} className="token-surface-elevated p-3">
          <div className="space-y-4">
            <Skeleton className="h-36 w-full" rounded="lg" />
            <div className="space-y-2">
              <Skeleton className="h-5 w-5/6" rounded="full" />
              <Skeleton className="h-3 w-1/2" rounded="full" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-6 w-20" rounded="full" />
              <Skeleton className="h-6 w-16" rounded="full" />
              <Skeleton className="h-6 w-14" rounded="full" />
            </div>
            <Skeleton className="h-8 w-32" rounded="full" />
          </div>
        </Skeleton.Card>
      ))}
    </section>
  );
}

export default function Browse({ searchQuery, onSearchQueryChange, user, onLoginRequest }) {
  const navigate = useNavigate();
  const { t, formatDuration, formatNumber, formatViews } = useI18n();
  const location = useLocation();
  const guidanceCopy = useProductGuidanceCopy();
  const directCategory = useMemo(() => {
    const params = new URLSearchParams(location.search || '');
    return String(params.get('category') || '').trim();
  }, [location.search]);
  const hasDirectBrowseLocation = Boolean(directCategory);
  const storedBrowseState = useMemo(
    () => (hasDirectBrowseLocation ? {} : readRouteSessionState('browse', user)),
    [hasDirectBrowseLocation, user],
  );
  const [categories, setCategories] = useState([]);
  const [activeCategory, setActiveCategory] = useState(() => directCategory || String(storedBrowseState.activeCategory || ''));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [lessons, setLessons] = useState([]);

  usePageLoading(loading, 'browse-catalog');

  useEffect(() => {
    if (directCategory) {
      setActiveCategory(directCategory);
    }
  }, [directCategory]);

  useEffect(() => {
    writeRouteSessionState('browse', user, {
      activeCategory,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    });
  }, [activeCategory, user]);

  useEffect(() => onRouteReset('browse', () => {
    clearRouteSessionState('browse', user);
    setActiveCategory('');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }), [user]);

  useEffect(() => {
    if (loading || hasDirectBrowseLocation || !storedBrowseState.scrollY) return undefined;
    const restoreId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: Number(storedBrowseState.scrollY) || 0, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(restoreId);
  }, [hasDirectBrowseLocation, loading, storedBrowseState.scrollY]);

  useEffect(() => {
    const persistScroll = () => {
      writeRouteSessionState('browse', user, {
        activeCategory,
        scrollY: window.scrollY,
      });
    };
    window.addEventListener('pagehide', persistScroll);
    window.addEventListener('beforeunload', persistScroll);
    return () => {
      persistScroll();
      window.removeEventListener('pagehide', persistScroll);
      window.removeEventListener('beforeunload', persistScroll);
    };
  }, [activeCategory, user]);

  useEffect(() => {
    fetchCategories()
      .then((data) => setCategories(Array.isArray(data) ? data : []))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    let active = true;

    async function loadCatalog() {
      setLoading(true);
      setError(false);

      try {
        const payload = await fetchCatalog(activeCategory || null);
        if (!active) return;
        const list = Array.isArray(payload) ? payload : payload.results || [];
        setLessons(list.map((item) => normalizeLesson(item)));
      } catch {
        if (!active) return;
        setError(true);
        setLessons([]);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadCatalog();
    return () => {
      active = false;
    };
  }, [activeCategory, catalogAttempt]);

  const filteredLessons = useMemo(() => {
    const q = String(searchQuery || '').trim();
    if (!q) return lessons;

    return lessons.filter((lesson) => {
      const blob = [lesson.title, lesson.description, lesson.teacherName, lesson.categoryName]
        .join(' ');
      return catalogTextIncludes(blob, q);
    });
  }, [lessons, searchQuery]);
  const hasSearchQuery = Boolean(searchQuery?.trim());
  const catalogFiltered = Boolean(activeCategory || hasSearchQuery);
  const clearFilters = () => {
    setActiveCategory('');
    onSearchQueryChange?.('');
  };

  return (
    <PageContainer width="wide" gap="sm" motion="enter" aria-busy={loading}>
      <PageHeader
        titleSize="headline"
        title={t('browse.title')}
        motion="fade"
        actions={onSearchQueryChange && (
          <PageSearch
            value={searchQuery}
            onChange={onSearchQueryChange}
            label={t('navigation.globalSearchLabel')}
            placeholder={t('navigation.globalSearchPlaceholder')}
          />
        )}
      />

      <PageToolbar motion="fade" aria-label={t('browse.categories')}>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="label-sm">{t('browse.categories')}</p>
            {!loading && !error && (
              <p className="text-xs text-[var(--text-secondary)]" role="status">
                {t('browse.results')} <strong className="text-[var(--text-primary)]">{formatNumber(filteredLessons.length)}</strong>
              </p>
            )}
          </div>
          <div className="rail-scroll flex gap-2 overflow-x-auto px-1 py-1">
            <button
              type="button"
              onClick={() => setActiveCategory('')}
              aria-pressed={!activeCategory}
              className={`focus-ring motion-interactive min-h-10 shrink-0 rounded-control px-3 py-1.5 text-sm font-semibold ${
                !activeCategory
                  ? 'bg-[var(--hover-accent-soft)] text-[var(--accent-primary)]'
                  : 'token-surface text-[var(--text-secondary)]'
              }`}
            >
              {t('browse.all')}
            </button>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => setActiveCategory(category.slug || '')}
                aria-pressed={activeCategory === (category.slug || '')}
                className={`focus-ring motion-interactive min-h-10 shrink-0 rounded-control px-3 py-1.5 text-sm font-semibold ${
                  activeCategory === (category.slug || '')
                    ? 'bg-[var(--hover-accent-soft)] text-[var(--accent-primary)]'
                    : 'token-surface text-[var(--text-secondary)]'
                }`}
              >
                {category.name}
              </button>
            ))}
          </div>
        </div>
      </PageToolbar>


      {loading && <BrowseCatalogSkeleton />}

      {error && (
        <SurfaceCard padding="sm" variant="danger" className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm text-[color:var(--feedback-danger-fg)]">{t('browse.loadError')}</p>
          <Button size="sm" variant="secondary" onClick={() => setCatalogAttempt((attempt) => attempt + 1)}>
            {t('common.retry')}
          </Button>
        </SurfaceCard>
      )}

      {!loading && !error && filteredLessons.length === 0 && (
        <EmptyState
          contained
          icon={SearchX}
          title={t(catalogFiltered ? 'browse.noResultsTitle' : 'ux2.catalogEmpty')}
          description={t(catalogFiltered ? 'browse.noResultsBody' : 'ux2.catalogEmptyBody')}
          action={catalogFiltered && (
            <Button variant="secondary" onClick={clearFilters}>
              {activeCategory && !hasSearchQuery ? guidanceCopy.browseFilteredAction : t('ux2.clearFilters')}
            </Button>
          )}
        />
      )}

      {!loading && !error && filteredLessons.length > 0 && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filteredLessons.map((lesson) => (
            <SurfaceCard
              as="article"
              key={lesson.id}
              variant="default"
              padding="sm"
              className="relative flex h-full min-w-0 flex-col"
            >
              <LessonActionButton
                lesson={lesson}
                user={user}
                onLoginRequest={onLoginRequest}
                compact
                className="absolute end-5 top-5 z-20 bg-[color:var(--media-pill-bg)] text-[color:var(--media-text-on-image)] backdrop-blur-sm"
              />
              <div className="mb-3 grid aspect-video place-items-center overflow-hidden rounded-control bg-[var(--hover-accent-soft)]">
                {lesson.imageUrl ? (
                  <img loading="lazy" src={lesson.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <BookOpenText size={30} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
                )}
              </div>
              <h2 className="text-base font-semibold [overflow-wrap:anywhere] text-[var(--text-primary)]"><bdi>{lesson.title}</bdi></h2>
              <p className="mt-1 text-sm [overflow-wrap:anywhere] text-[var(--text-secondary)]"><bdi>{lesson.teacherName}</bdi></p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-[var(--text-secondary)]">
                <Badge>{lesson.categoryName}</Badge>
                <Badge>{formatDuration(lesson.durationMinutes)}</Badge>
                <Badge>{formatViews(lesson.views)}</Badge>
              </div>
              <div className="mt-auto pt-4">
                <Button variant="secondary" size="sm" onClick={() => navigate(`/watch?lesson=${lesson.id}`)}>
                  <Compass size={14} aria-hidden="true" />
                  <span>{t('browse.openInPlayer')}</span>
                </Button>
              </div>
            </SurfaceCard>
          ))}
        </section>
      )}
    </PageContainer>
  );
}
