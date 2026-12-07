export const ALL_TOPICS = 'All Topics';

export function catalogLessons(sections) {
  const lessons = new Map();
  for (const section of sections) {
    for (const lesson of section.items) {
      const id = String(lesson.id ?? '');
      if (id && !lessons.has(id)) lessons.set(id, lesson);
    }
  }
  return [...lessons.values()];
}

export function isResumable(lesson) {
  return lesson.progress > 0 && lesson.progress < 95;
}

export function homeSections({ lessons, sections, projects, signedIn, category }) {
  const scoped = category === ALL_TOPICS ? lessons : lessons.filter(lesson => lesson.categoryName === category);
  const projectIds = new Set(projects.map(project => String(project.id)));
  const featured = scoped.find(lesson => !lesson.progress && !projectIds.has(String(lesson.id)))
    || scoped.find(lesson => !isResumable(lesson) && !projectIds.has(String(lesson.id)))
    || scoped.find(lesson => !isResumable(lesson))
    || scoped[0];
  const usedIds = new Set(featured ? [String(featured.id)] : []);

  function take(items, limit) {
    const selection = [];
    for (const item of items) {
      const id = String(item.id ?? '');
      if (!id || usedIds.has(id)) continue;
      usedIds.add(id);
      selection.push(item);
      if (selection.length === limit) break;
    }
    return selection;
  }

  const byId = new Map(scoped.map(lesson => [String(lesson.id), lesson]));
  const inScope = (key) => (sections.find(section => section.key === key)?.items ?? [])
    .map(item => byId.get(String(item.id)))
    .filter(Boolean);

  const inProgress = [...inScope('continue_watching'), ...scoped].filter(isResumable);
  const continuing = signedIn ? take(inProgress, 3) : [];
  const recentProjects = take(projects, 3);
  // Reserve unseen lessons from followed publishers so they have a distinct place on Home.
  const following = signedIn ? take(scoped.filter(lesson => lesson.isFollowingPublisher && lesson.progress === 0), 3) : [];
  const recommended = take(scoped.filter(lesson => lesson.progress === 0), 4);
  const dated = scoped.filter(lesson => Number.isFinite(Date.parse(lesson.createdAt)));
  const newest = inScope('recent');
  const recent = take(newest.length
    ? newest
    : [...dated].sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)), 4);

  return { featured, continuing, recentProjects, recommended, following, recent };
}
