import { expect, test } from '@playwright/test';
import {
  collectBrowserErrors,
  jsonResponse,
  mockCommonAppChromeApi,
  seedAuthenticatedSession,
} from './support/apiMocks.js';

const AUTH_USER = {
  id: 42,
  username: 'release.teacher',
  display_name: 'Release Teacher',
  role: 'teacher',
  auth_provider: 'password',
};

const CREATED_PROJECT_ID = 501;

const CAPABILITIES_PAYLOAD = {
  features: {
    avatar: false,
    google_auth: false,
    moderation: true,
    tts_preview: false,
    visual_moderation: false,
  },
};

function projectPayload(overrides = {}) {
  return {
    id: CREATED_PROJECT_ID,
    title: 'Release Gate Lesson',
    description: 'Mocked lesson used by the authenticated release gate.',
    status: 'done',
    latest_job: {
      id: 9001,
      status: 'done',
    },
    is_published: true,
    owner_id: AUTH_USER.id,
    teacher: AUTH_USER,
    user: AUTH_USER,
    category_name: 'Release QA',
    duration_seconds: 161,
    duration_minutes: 3,
    moderation_status: 'approved',
    manual_moderation_status: '',
    stream_url: '',
    video_url: '',
    vtt_url: '/media/subtitles/release-gate-original.vtt',
    subtitle_vtt_url: '/media/subtitles/release-gate-original.vtt',
    avatar_overlay: null,
    avatar_visible: false,
    protection_mode: 'public',
    ...overrides,
  };
}

const TRANSCRIPT_PAYLOAD = {
  pages: [
    {
      id: 1,
      page_number: 1,
      start_sec: 0,
      end_sec: 8,
      text: 'Welcome to the release gate lesson.',
      narration_text: 'Welcome to the release gate lesson.',
    },
    {
      id: 2,
      page_number: 2,
      start_sec: 8,
      end_sec: 16,
      text: 'This transcript confirms the watch sidebar is visible.',
      narration_text: 'This transcript confirms the watch sidebar is visible.',
    },
  ],
};

const SUBTITLE_BUNDLE = {
  tracks: [
    {
      id: 'original',
      language_code: 'original',
      language_label: 'Original',
      is_original: true,
      status: 'ready',
      vtt_url: '/media/subtitles/release-gate-original.vtt',
    },
  ],
  requestable_languages: [
    { language_code: 'es', language_label: 'Spanish' },
  ],
};

async function mockAuthenticatedReleaseGateApi(page) {
  let created = false;
  let transcriptRequestCount = 0;

  await mockCommonAppChromeApi(page, {
    user: AUTH_USER,
    capabilities: CAPABILITIES_PAYLOAD,
    categories: [
      { id: 1, name: 'Release QA', slug: 'release-qa' },
    ],
    unreadCount: 0,
  });
  await page.route('**/api/v1/me/profile/**', (route) => route.fulfill(jsonResponse(AUTH_USER.profile)));

  await page.route(/\/api\/v1\/projects\/(?:\?.*)?$/, async (route) => {
    if (route.request().method() === 'POST') {
      created = true;
      return route.fulfill(jsonResponse({
        id: 9001,
        project_id: CREATED_PROJECT_ID,
        status: 'done',
        project: projectPayload(),
      }, 201));
    }

    return route.fulfill(jsonResponse({
      count: created ? 1 : 0,
      results: created ? [projectPayload()] : [],
      limit: 12,
      offset: 0,
      has_next: false,
      next_offset: null,
    }));
  });

  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/`, (route) => {
    route.fulfill(jsonResponse(projectPayload()));
  });
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/moderation/**`, (route) => {
    route.fulfill(jsonResponse({
      moderation_status: 'approved',
      can_publish: true,
      message: 'Moderation approved.',
      findings: [],
      moderation_summary: {},
    }));
  });
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/transcript/**`, (route) => {
    transcriptRequestCount += 1;
    route.fulfill(jsonResponse(TRANSCRIPT_PAYLOAD));
  });
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/studio-preview-token/**`, (route) => {
    route.fulfill(jsonResponse({
      video_url: '',
      duration_seconds: 161,
      vtt_url: '/media/subtitles/release-gate-original.vtt',
      subtitle_vtt_url: '/media/subtitles/release-gate-original.vtt',
    }));
  });
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/playback-token/**`, (route) => {
    route.fulfill(jsonResponse({
      video_url: '',
      vtt_url: '/media/subtitles/release-gate-original.vtt',
      subtitle_vtt_url: '/media/subtitles/release-gate-original.vtt',
      protection_mode: 'public',
      playback_status: { protection_mode: 'public' },
      avatar_overlay: null,
    }));
  });
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/subtitle-tracks/**`, (route) => {
    route.fulfill(jsonResponse(SUBTITLE_BUNDLE));
  });
  await page.route(/\/api\/v1\/catalog\/(?:\?.*)?$/, (route) => {
    route.fulfill(jsonResponse([projectPayload()]));
  });
  await page.route(`**/api/v1/catalog/${CREATED_PROJECT_ID}/`, (route) => {
    route.fulfill(jsonResponse(projectPayload({
      transcript_pages: TRANSCRIPT_PAYLOAD.pages,
    })));
  });
  await page.route(`**/api/v1/catalog/${CREATED_PROJECT_ID}/comments/**`, (route) => {
    route.fulfill(jsonResponse([]));
  });
  await page.route(`**/api/v1/catalog/${CREATED_PROJECT_ID}/playlist-context/**`, (route) => {
    route.fulfill(jsonResponse({ mode: 'publisher', items: [] }));
  });

  return {
    getTranscriptRequestCount: () => transcriptRequestCount,
    resetTranscriptRequestCount: () => {
      transcriptRequestCount = 0;
    },
  };
}

async function setupAuthenticatedSession(page) {
  const expectNoBrowserErrors = collectBrowserErrors(page);

  const requestCounts = await mockAuthenticatedReleaseGateApi(page);
  await seedAuthenticatedSession(page, {
    token: 'release-gate-token',
    user: AUTH_USER,
  });

  return { expectNoBrowserErrors, requestCounts };
}

test('authenticated Studio to Watch release gate surfaces core flow', async ({ page }) => {
  const { expectNoBrowserErrors, requestCounts } = await setupAuthenticatedSession(page);

  await page.goto('/studio');

  await expect(page.getByRole('heading', { name: 'Lesson Studio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Studio Editor' })).toBeVisible();
  await expect(page.getByTestId('studio-first-run-onboarding')).toBeVisible();
  await expect(page.getByTestId('studio-first-run-onboarding')).toContainText('Upload a presentation or document');
  await expect(page.getByTestId('studio-first-run-onboarding')).not.toContainText('Template');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.goto('/studio?view=editor');
  await expect(page.getByTestId('studio-first-run-onboarding')).toBeVisible();
  await expect(page.getByTestId('studio-first-run-onboarding')).toContainText('Start here');
  await expect(page.getByTestId('studio-first-run-onboarding')).toContainText('Upload source');
  await page.getByTestId('studio-first-run-onboarding').getByRole('button', { name: /Upload source/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Create A New Lesson Draft');
  const uploadDialog = page.getByRole('dialog');
  await uploadDialog.getByLabel('Lesson title').fill('Unsubmitted title');
  await page.keyboard.press('Escape');
  await expect(uploadDialog.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await uploadDialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(uploadDialog.getByLabel('Lesson title')).toHaveValue('Unsubmitted title');
  await uploadDialog.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Close create lesson' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByTestId('studio-first-run-onboarding').getByRole('button', { name: /Start writing/ }).click();
  await expect(page.getByTestId('studio-first-run-onboarding')).toBeHidden();
  await expect(page.getByLabel('Local editing canvas')).toBeFocused();
  await page.reload();
  await expect(page.getByTestId('studio-first-run-onboarding')).toBeVisible();
  await expect(page.getByTestId('studio-creator-header')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New lesson draft' })).toBeVisible();
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('Next best action');
  await expect(page.getByTestId('studio-workflow-strip')).toBeVisible();
  await page.locator('summary').filter({ hasText: 'Project readiness' }).click();
  await expect(page.getByTestId('studio-smart-guidance')).toBeVisible();
  await expect(page.getByTestId('studio-smart-guidance').getByText('Recommended action')).toBeVisible();
  await expect(page.getByTestId('studio-creator-header').locator('button')).toHaveCount(0);
  await expect(page.getByTestId('studio-editor-layout')).toBeVisible();
  await expect(page.getByTestId('studio-slide-rail')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-panel')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-timeline')).toBeVisible();
  await expect(page.getByTestId('studio-render-status')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inspector' })).toBeVisible();

  const selectLanguage = async (locale) => {
    const editorLabels = { en: 'Studio Editor', tr: 'Stüdyo düzenleyicisi', ar: 'محرر الاستوديو' };
    await page.goto('/settings?section=language');
    await page.getByRole('main').getByRole('combobox').selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const navigation = page.getByRole('banner').getByRole('navigation');
    const studioLink = navigation.locator('a[href="/studio"]');
    if (!(await studioLink.isVisible())) await navigation.getByRole('button').click();
    await studioLink.click();
    await page.getByRole('button', { name: editorLabels[locale], exact: true }).click();
  };

  await selectLanguage('tr');
  await page.locator('summary').filter({ hasText: 'Proje hazirligi' }).click();
  await expect(page.getByTestId('studio-first-run-onboarding')).toContainText('Buradan başlayın');
  await expect(page.getByTestId('studio-first-run-onboarding')).not.toContainText('Start here');
  await expect(page.getByTestId('studio-creator-header')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Yeni ders taslağı' })).toBeVisible();
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('Sonraki en iyi adım');
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('Kaynak dosya ekle');
  await expect(page.getByText('Taslak').first()).toBeVisible();
  await expect(page.getByText('Render durumu: Render edilmedi')).toBeVisible();
  await expect(page.getByTestId('studio-smart-guidance')).toContainText('Akilli rehberlik');
  await expect(page.getByTestId('studio-smart-guidance')).not.toContainText('Recommended action');
  await expect(page.getByRole('heading', { name: 'Slaytlar' })).toBeVisible();
  await expect(page.getByText(/Render durumu:/).first()).toBeVisible();
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('Next best action');

  await selectLanguage('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('studio-first-run-onboarding')).toContainText('ابدأ من هنا');
  await expect(page.getByTestId('studio-first-run-onboarding')).not.toContainText('Start here');
  await expect(page.getByTestId('studio-creator-header')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'مسودة درس جديدة' })).toBeVisible();
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('أفضل خطوة تالية');
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('إضافة ملف مصدر');
  await expect(page.getByText('مسودة').first()).toBeVisible();
  await expect(page.getByText('حالة التصيير: غير مصير')).toBeVisible();
  await expect(page.getByTestId('studio-smart-guidance')).not.toContainText('Recommended action');
  await expect(page.getByTestId('studio-creator-header')).not.toContainText('Next best action');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(page.getByTestId('studio-compact-workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.getByTestId('studio-compact-workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  await expect(page.getByTestId('studio-slide-rail')).toBeHidden();
  await page.locator('button[aria-controls="studio-compact-slides-workspace"]').click();
  await expect(page.getByTestId('studio-slide-rail')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-panel')).toBeHidden();
  await page.locator('button[aria-controls="studio-compact-inspector-workspace"]').click();
  await expect(page.getByTestId('studio-inspector-heading')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-panel')).toBeHidden();
  await page.locator('button[aria-controls="studio-compact-canvas-workspace"]').click();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('studio-compact-workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  await page.locator('button[aria-controls="studio-compact-inspector-workspace"]').click();
  await expect(page.getByTestId('studio-inspector-heading')).toBeVisible();
  await page.locator('button[aria-controls="studio-compact-canvas-workspace"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByTestId('studio-compact-workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('studio-canvas-stage')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await selectLanguage('en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

  await page.getByRole('button', { name: 'Skip guidance' }).click();
  await expect(page.getByTestId('studio-first-run-onboarding')).toBeHidden();
  await expect.poll(() => page.evaluate(() => (
    window.localStorage.getItem('visus-studio-first-run-onboarding-42-v1')
  ))).toBe('dismissed');
  await page.getByLabel('Lesson title').fill('Release Gate Lesson');
  await page.getByLabel('Category').fill('Release QA');
  await page.locator('input[type="file"][accept*=".txt"]').setInputFiles({
    name: 'release-gate.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Release gate source material.'),
  });
  await page.locator('button[aria-controls="studio-compact-inspector-workspace"]').click();
  await expect(page.getByRole('button', { name: 'Create Lesson Draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Create Lesson Draft' }).click();

  await expect(page.getByRole('button', { name: 'Preview In Watch' }).first()).toBeVisible();
  await expect(page.getByText('Ready').first()).toBeVisible();
  await expect(page.getByText('Moderation: Approved').first()).toBeVisible();
  await expect(page.getByText('Release Gate Lesson').first()).toBeVisible();

  await page.waitForLoadState('networkidle');
  expect(requestCounts.getTranscriptRequestCount()).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1536, height: 1000 });
  await page.goto('/studio?view=editor&lesson=' + CREATED_PROJECT_ID);
  await page.getByRole('tab', { name: 'Transcript', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Narration text / captions' }).first()).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByText('Page tools', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Merge with Next' })).toBeHidden();
  await page.getByText('Page tools', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Merge with Next' })).toBeVisible();

  await page.goto(`/watch?lesson=${CREATED_PROJECT_ID}`);

  await expect(page.getByRole('button', { name: 'Focus Mode' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: 'Release Gate Lesson' })).toBeVisible();
  await expect(page.getByText('Video source unavailable for this lesson.')).toBeVisible();
  await expect(page.getByText('Secure stream')).toHaveCount(0);
  await expect(page.getByLabel('Subtitle track', { exact: true })).toBeVisible();
  await expect(page.locator('#watch-subtitle-track')).toBeVisible();
  await expect(page.locator('#watch-subtitle-track')).toContainText('Original');
  await expect(page.getByTestId('watch-notes-column').getByText('Welcome to the release gate lesson.', { exact: true })).toBeVisible();

  expectNoBrowserErrors();
});

test('opening Studio and its tabs reads analysis without starting it', async ({ page }) => {
  const { expectNoBrowserErrors } = await setupAuthenticatedSession(page);
  await page.route('**/api/v1/capabilities/**', (route) => route.fulfill(jsonResponse({
    features: { ...CAPABILITIES_PAYLOAD.features, intelligence: { enabled: true } },
  })));
  const emptyReport = { enabled: true, status: 'empty' };
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/intelligence/`, (route) => (
    route.fulfill(jsonResponse(emptyReport))
  ));
  let analysisRequests = 0;
  await page.route(`**/api/v1/projects/${CREATED_PROJECT_ID}/intelligence/analyze/`, (route) => {
    analysisRequests += 1;
    return route.fulfill(jsonResponse(emptyReport));
  });

  await page.goto(`/studio?view=editor&lesson=${CREATED_PROJECT_ID}`);
  await expect(page.getByRole('tab', { name: 'Intelligence' })).toBeVisible();
  for (const name of ['Slides', 'Moderation', 'Intelligence']) {
    await page.getByRole('tab', { name, exact: true }).click();
  }
  const analyze = page.getByRole('button', { name: 'Analyze lesson', exact: true });
  await expect(analyze).toBeEnabled();
  await page.waitForLoadState('networkidle');
  expect(analysisRequests).toBe(0);

  await analyze.click();
  await expect.poll(() => analysisRequests).toBe(1);
  expectNoBrowserErrors();
});

test('public Watch uses catalog transcript without the project transcript endpoint', async ({ page }) => {
  const { expectNoBrowserErrors, requestCounts } = await setupAuthenticatedSession(page);
  requestCounts.resetTranscriptRequestCount();

  await page.goto(`/watch?lesson=${CREATED_PROJECT_ID}`);

  await expect(page.getByRole('heading', { name: 'Release Gate Lesson' })).toBeVisible();
  await expect(page.getByTestId('watch-notes-column').getByText('Welcome to the release gate lesson.', { exact: true })).toBeVisible();
  expect(requestCounts.getTranscriptRequestCount()).toBe(0);
  expectNoBrowserErrors();
});
