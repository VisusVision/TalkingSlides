import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpenText, Clock3, FileText, Play, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchCatalog, fetchCatalogFeed, fetchProjects } from '../api';
import LessonActionButton from '../components/moderation/LessonActionButton';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import { PageContainer } from '../components/ui/PageLayout';
import SurfaceCard from '../components/ui/SurfaceCard';
import { useI18n } from '../i18n/I18nProvider';
import { normalizeUserRole } from '../lib/auth';
import { fallbackSections, sectionsFromFeed } from '../lib/content';
import { catalogTextIncludes } from '../utils/catalogSearch';
import { onRouteReset, readRouteSessionState, writeRouteSessionState } from '../utils/routeSession';
import { ALL_TOPICS, catalogLessons, homeSections, isResumable } from './homeContent';
import './home.css';

function watchUrl(lesson, resume = false) {
  return `/watch?lesson=${lesson.id}${resume ? '&resume=1' : ''}`;
}

function LessonCover({ lesson }) {
  const url = lesson.imageUrl;
  const [failedUrl, setFailedUrl] = useState('');
  const available = url && url !== failedUrl;
  return (
    <div className="relative grid aspect-video w-full min-w-0 place-items-center overflow-hidden rounded-control bg-[var(--surface-container-high)]">
      {available ? (
        <img
          src={url}
          alt=""
          decoding="async"
          loading="lazy"
          onError={() => setFailedUrl(url)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <BookOpenText size={30} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
      )}
    </div>
  );
}

function FeaturedCover({ url }) {
  const [shape, setShape] = useState('loading');
  if (!url || shape === 'failed') return null;

  return (
    <div
      className="home-featured-art"
      data-shape={shape}
      style={{ '--lesson-artwork': `url(${JSON.stringify(url)})` }}
      aria-hidden="true"
    >
      <img
        src={url}
        alt=""
        decoding="async"
        fetchpriority="high"
        onLoad={({ currentTarget: image }) => {
          setShape(image.naturalWidth / image.naturalHeight < 1.5 ? 'narrow' : 'wide');
        }}
        onError={() => setShape('failed')}
      />
    </div>
  );
}

function FeaturedLesson({ lesson, user, onLoginRequest }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const resume = Boolean(user && isResumable(lesson));
  const coverUrl = lesson.coverUrl || lesson.imageUrl;
  return (
    <section
      className="home-featured relative isolate grid min-w-0 items-end overflow-hidden rounded-card border border-[var(--border-subtle)] shadow-token-sm"
      aria-labelledby="home-featured-title"
      data-home-lesson={lesson.id}
      data-home-section="featured"
    >
      <FeaturedCover key={coverUrl} url={coverUrl} />
      <div className="home-featured-copy relative min-w-0 space-y-2.5 md:space-y-3">
        <h1 id="home-featured-title" className="font-[var(--font-display)] text-[clamp(1.5rem,2.5vw,2.75rem)] font-extrabold leading-[1.12] tracking-tight [overflow-wrap:anywhere]">
          <bdi>{lesson.title}</bdi>
        </h1>
        {lesson.description && (
          <p dir="auto" className="home-featured-description line-clamp-2 max-w-[52ch] text-sm leading-relaxed [overflow-wrap:anywhere] [text-align:match-parent] md:line-clamp-3">
            {lesson.description}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button onClick={() => navigate(watchUrl(lesson, resume))}>
            <Play size={17} aria-hidden="true" />
            {t(resume ? 'dashboard.continueWatching' : 'dashboard.watchNow')}
          </Button>
          {!user && <Button variant="secondary" onClick={() => navigate('/browse')}>{t('ux5.navBrowse')}</Button>}
        </div>
      </div>
      <LessonActionButton
        lesson={lesson}
        user={user}
        onLoginRequest={onLoginRequest}
        compact
        className="absolute end-3 top-3 bg-[var(--surface-elevated)] text-[var(--text-primary)]"
      />
    </section>
  );
}

function HomeLessonCard({ lesson, resume, showDate, user, onLoginRequest }) {
  const { formatDate, formatNumber, t } = useI18n();
  const date = showDate && formatDate(lesson.createdAt);
  return (
    <article data-home-lesson={lesson.id} className="relative min-w-0 rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
      <Link
        to={watchUrl(lesson, resume)}
        className={`group focus-ring motion-interactive block h-full rounded-card p-2 hover:shadow-token-sm ${resume ? 'md:grid md:grid-cols-[minmax(6rem,8rem)_minmax(0,1fr)] md:items-center md:gap-2.5' : ''}`}
      >
        <LessonCover lesson={lesson} />
        <div className="min-w-0 px-1 pb-1.5 pt-2 md:pb-2">
          <h3 className="line-clamp-2 text-sm font-bold leading-snug [overflow-wrap:anywhere] group-hover:text-[var(--accent-primary)]">
            <bdi>{lesson.title}</bdi>
          </h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]"><bdi>{lesson.teacherName}</bdi></p>
          {date && <p className="mt-1 text-xs text-[var(--text-secondary)]">{date}</p>}
          {resume && (
            <div className="mt-2 space-y-1">
              <div className="h-1 overflow-hidden rounded-full bg-[var(--surface-container-highest)]" aria-hidden="true">
                <div className="h-full rounded-full bg-[image:var(--accent-gradient)]" style={{ width: `${lesson.progress}%` }} />
              </div>
              <p className="text-xs font-medium text-[var(--accent-primary)]">
                {t('watch.continueFrom', { progress: formatNumber(lesson.progress / 100, { style: 'percent' }) })}
              </p>
            </div>
          )}
        </div>
      </Link>
      <LessonActionButton
        lesson={lesson}
        user={user}
        onLoginRequest={onLoginRequest}
        compact
        className={`absolute end-2 top-2 bg-[var(--surface-elevated)] text-[var(--text-primary)] ${resume ? 'md:end-auto md:start-2' : ''}`}
      />
    </article>
  );
}

function LessonsSection({ id, label, lessons, to, linkLabel, resume = false, showDate = false, user, onLoginRequest }) {
  if (!lessons.length) return null;

  return (
    <SurfaceCard padding="sm" className="space-y-2.5" aria-labelledby={`home-${id}-title`} data-home-section={id}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id={`home-${id}-title`} className="title-lg [overflow-wrap:anywhere]">{label}</h2>
        {to && (
          <Link to={to} className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-control text-sm font-semibold text-[var(--accent-primary)]">
            {linkLabel}<ArrowRight size={15} className="rtl:scale-x-[-1]" aria-hidden="true" />
          </Link>
        )}
      </div>
      <div className={`grid gap-2.5 min-[360px]:grid-cols-2 ${resume ? 'lg:grid-cols-3' : 'md:grid-cols-3 xl:grid-cols-4'}`}>
        {lessons.map(lesson => (
          <HomeLessonCard key={lesson.id} lesson={lesson} resume={resume} showDate={showDate} user={user} onLoginRequest={onLoginRequest} />
        ))}
      </div>
    </SurfaceCard>
  );
}

function CreatorWorkspace({ projects, hasFeatured }) {
  const { t, formatDate } = useI18n();
  const navigate = useNavigate();
  const Title = hasFeatured ? 'h2' : 'h1';
  return (
    <SurfaceCard as="aside" elevated padding="sm" className="min-w-0 space-y-2" aria-labelledby="home-studio-title" data-home-section="workspace">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <Title id="home-studio-title" className="title-lg">{t(projects.length ? 'ux5.recentProjects' : 'navigation.studio')}</Title>
        <Link to="/studio?view=lessons" className="focus-ring inline-flex min-h-11 items-center gap-1 rounded-control text-sm font-semibold text-[var(--accent-primary)]">
          {t('navigation.studio')}
          <ArrowRight size={14} className="rtl:scale-x-[-1]" aria-hidden="true" />
        </Link>
      </div>
      <Button onClick={() => navigate('/studio?view=lessons&create=1')}>
        <Plus size={18} aria-hidden="true" />
        {t('navigation.createLesson')}
      </Button>
      {projects.length > 0 && (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {projects.map(project => {
            const status = project.is_published ? 'published' : ['ready', 'processing', 'queued', 'failed'].includes(project.status)
              ? project.status : 'draft';
            return (
              <li key={project.id} data-home-lesson={project.id}>
                <Link
                  to={`/studio?view=editor&lesson=${project.id}`}
                  className="focus-ring motion-interactive flex min-h-14 min-w-0 items-center gap-3 rounded-control px-1.5 py-2 hover:bg-[var(--hover-accent-soft)]"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-control bg-[var(--hover-accent-soft)] text-[var(--accent-primary)]" aria-hidden="true">
                    <FileText size={16} />
                  </span>
                  <span className="min-w-0">
                    <bdi className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{project.title}</bdi>
                    <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                      {t(`common.${status}`)}{project.created_at && <> · {formatDate(project.created_at)}</>}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </SurfaceCard>
  );
}

export default function Home({ searchQuery, user, onLoginRequest }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const userId = user?.id;
  const canCreate = ['teacher', 'publisher'].includes(normalizeUserRole(user));
  const query = String(searchQuery || '').trim();
  const stored = useMemo(() => readRouteSessionState('dashboard', user), [user]);
  const [activeCategory, setActiveCategory] = useState(() => stored.activeCategory || ALL_TOPICS);
  const [catalog, setCatalog] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [workspace, setWorkspace] = useState(null);
  const requestKey = JSON.stringify([userId ?? null, query, attempt]);
  const current = catalog?.requestKey === requestKey ? catalog : null;
  const loading = !current;

  useEffect(() => onRouteReset('dashboard', () => {
    setActiveCategory(ALL_TOPICS);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }), []);

  useEffect(() => {
    const persist = () => writeRouteSessionState('dashboard', user, { activeCategory, scrollY: window.scrollY });
    window.addEventListener('pagehide', persist);
    return () => {
      persist();
      window.removeEventListener('pagehide', persist);
    };
  }, [activeCategory, user]);

  useEffect(() => {
    if (loading || !stored.scrollY) return undefined;
    const frame = requestAnimationFrame(() => window.scrollTo({ top: Number(stored.scrollY) || 0, behavior: 'auto' }));
    return () => cancelAnimationFrame(frame);
  }, [loading, stored.scrollY]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        let sections;
        try {
          sections = sectionsFromFeed(await fetchCatalogFeed({ query, limit: 14 }, { signal }));
        } catch (error) {
          if (signal.aborted) return;
          sections = fallbackSections(await fetchCatalog()).map(section => ({
            ...section,
            items: section.items.filter(lesson => catalogTextIncludes(lesson.title, query)),
          }));
        }
        if (!signal.aborted) setCatalog({ requestKey, sections });
      } catch {
        if (!signal.aborted) setCatalog({ requestKey, sections: [], error: true });
      }
    }
    load();
    return () => controller.abort();
  }, [query, requestKey]);

  useEffect(() => {
    if (!canCreate || !userId) return undefined;
    let active = true;
    fetchProjects({ limit: 6 })
      .then(payload => {
        if (active) setWorkspace({ userId, projects: Array.isArray(payload) ? payload : payload?.results || [] });
      })
      .catch(() => {
        if (active) setWorkspace(null);
      });
    return () => { active = false; };
  }, [canCreate, userId]);

  const sections = current?.sections;
  const lessons = useMemo(() => catalogLessons(sections || []), [sections]);
  const categories = [ALL_TOPICS, ...new Set(lessons.map(lesson => lesson.categoryName).filter(Boolean))];
  const selectedCategory = categories.includes(activeCategory) ? activeCategory : ALL_TOPICS;
  const { featured, continuing, recentProjects, recommended, following, recent: newLessons } = homeSections({
    lessons,
    sections: sections || [],
    projects: canCreate && workspace?.userId === userId ? workspace.projects : [],
    signedIn: Boolean(user),
    category: selectedCategory,
  });
  const lessonActions = { user, onLoginRequest };
  const browseLabel = t('ux5.navBrowse');
  const recommendationLabel = selectedCategory === ALL_TOPICS
    ? t(user ? 'ux6.recommendedLessons' : 'ux6.exploreLessons')
    : t('dashboard.moreInCategory', { category: selectedCategory });

  return (
    <PageContainer width="full" gap="md" motion="enter">
      {loading && <p role="status" className="body-md">{t('ux6.loadingLessons')}</p>}
      {(featured || canCreate) && (
        <div className={`grid min-w-0 items-start gap-4 ${canCreate && featured ? 'xl:grid-cols-[minmax(0,1fr)_minmax(16rem,19rem)]' : ''}`}>
          {featured && <FeaturedLesson lesson={featured} {...lessonActions} />}
          {canCreate && <CreatorWorkspace projects={recentProjects} hasFeatured={Boolean(featured)} />}
        </div>
      )}

      {current?.error && (
        <SurfaceCard as="div" variant="danger" padding="sm" className="flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-[var(--feedback-danger-fg)]">{t('dashboard.loadError')}</p>
          <Button variant="secondary" onClick={() => setAttempt(count => count + 1)}>{t('common.retry')}</Button>
        </SurfaceCard>
      )}

      <LessonsSection
        id="continue"
        label={t('dashboard.continueWatching')}
        lessons={continuing}
        to="/history"
        linkLabel={t('dashboard.viewHistory')}
        resume
        {...lessonActions}
      />

      {categories.length > 2 && (
        <section aria-label={t('browse.categories')} className="rail-scroll flex items-center gap-2 overflow-x-auto p-1" data-home-section="categories">
          {categories.map(category => (
            <button
              key={category}
              type="button"
              onClick={() => setActiveCategory(category)}
              aria-pressed={category === selectedCategory}
              className="focus-ring motion-interactive min-h-11 shrink-0 rounded-control border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--hover-surface)] aria-pressed:border-[var(--accent-primary)] aria-pressed:bg-[var(--hover-accent-soft)] aria-pressed:text-[var(--accent-primary)]"
            >
              {category === ALL_TOPICS ? t('dashboard.allTopics') : <bdi>{category}</bdi>}
            </button>
          ))}
        </section>
      )}

      <LessonsSection id="recommended" label={recommendationLabel} lessons={recommended} to="/browse" linkLabel={browseLabel} {...lessonActions} />
      <LessonsSection id="following" label={t('ux6.followingLessons')} lessons={following} {...lessonActions} />
      <LessonsSection id="recent" label={t('ux6.recentLessons')} lessons={newLessons} to="/browse" linkLabel={browseLabel} showDate {...lessonActions} />

      {!loading && !current?.error && !lessons.length && (
        <EmptyState
          contained
          icon={BookOpenText}
          titleAs={canCreate ? 'h2' : 'h1'}
          title={t(query ? 'dashboard.noSearchTitle' : 'ux2.catalogEmpty')}
          description={t(query ? 'dashboard.noSearchBody' : 'ux2.catalogEmptyBody')}
          action={<Button onClick={() => navigate('/browse')}>{browseLabel}</Button>}
        />
      )}
    </PageContainer>
  );
}
