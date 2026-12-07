import { describe, expect, it } from 'vitest';
import { ALL_TOPICS, catalogLessons, homeSections } from './homeContent';

function lesson(id, overrides = {}) {
  return { id, progress: 0, categoryName: 'Science', createdAt: '2026-11-10', ...overrides };
}

describe('Home content selection', () => {
  it('keeps progress, followed publishers, and workspace projects distinct', () => {
    const resumed = lesson(1, { progress: 30, isFollowingPublisher: true });
    const featured = lesson(2);
    const followed = lesson(3, { isFollowingPublisher: true });
    const workspace = lesson(4);
    const suggested = lesson(5);
    const recent = lesson(6, { progress: 100 });
    const sections = [
      { key: 'recommended', items: [resumed, featured, followed, workspace, suggested] },
      { key: 'continue_watching', items: [lesson('1', { progress: 30 })] },
      { key: 'recent', items: [recent, lesson('3'), suggested, lesson('2')] },
    ];
    const model = homeSections({
      lessons: catalogLessons(sections),
      sections,
      projects: [{ id: '4' }, { id: '1' }],
      signedIn: true,
      category: ALL_TOPICS,
    });

    expect(model.featured).toBe(featured);
    expect(model.continuing).toEqual([resumed]);
    expect(model.following).toEqual([followed]);
    expect(model.recommended).toEqual([suggested]);
    expect(model.recent).toEqual([recent]);
    expect(model.recentProjects).toEqual([{ id: '4' }]);
  });

  it('keeps a sole in-progress lesson available as the featured resume entry', () => {
    const onlyLesson = lesson(1, { progress: 30, isFollowingPublisher: true });
    const model = homeSections({
      lessons: [onlyLesson],
      sections: [],
      projects: [],
      signedIn: true,
      category: ALL_TOPICS,
    });
    expect(model).toEqual({
      featured: onlyLesson, continuing: [], following: [], recommended: [], recent: [], recentProjects: [],
    });
  });

  it('limits guest groups to the current category and uses catalogue dates for the fallback', () => {
    const newestCompleted = lesson(3, { progress: 100, createdAt: '2026-11-16' });
    const earlierCompleted = lesson(4, { progress: 100, createdAt: '2026-11-15' });
    const lessons = [
      lesson(1, { categoryName: 'Writing', isFollowingPublisher: true }),
      lesson(2), earlierCompleted, newestCompleted,
    ];
    const model = homeSections({ lessons, sections: [], projects: [], signedIn: false, category: 'Science' });

    expect(model.featured.id).toBe(2);
    expect(model.following).toEqual([]);
    expect(model.continuing).toEqual([]);
    expect(model.recommended).toEqual([]);
    expect(model.recent).toEqual([newestCompleted, earlierCompleted]);
  });
});
