import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Copy,
  Eye,
  Filter,
  Gauge,
  Lightbulb,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import {
  analyzeMyAnalyticsIntelligence,
  createProject,
  fetchCategories,
  fetchMyAnalytics,
  fetchMyAnalyticsIntelligence,
} from '../api';
import CreateLessonModal from '../components/studio/CreateLessonModal';
import Button from '../components/ui/Button';
import SurfaceCard from '../components/ui/SurfaceCard';
import EmptyState from '../components/ui/EmptyState';
import Select from '../components/ui/Select';
import { PageContainer, PageHeader, PageToolbar } from '../components/ui/PageLayout';
import { usePageLoading } from '../components/ui/PageLoading';
import Skeleton from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18nProvider';
import { canAccessStudio } from '../lib/auth';
import { featureEnabled, useCapabilities } from '../lib/capabilities';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  clearRouteSessionState,
  onRouteReset,
  readRouteSessionState,
  writeRouteSessionState,
} from '../utils/routeSession';

const RANGE_OPTIONS = [
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
];

const DONUT_COLORS = [
  'var(--accent-primary)',
  '#38bdf8',
  '#34d399',
  '#f59e0b',
  '#fb7185',
  '#a78bfa',
];
const ANALYTICS_INTELLIGENCE_ENHANCEMENT_POLL_INTERVAL_MS = 6000;

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function compactNumber(value, options = {}) {
  const numeric = toNumber(value);
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
    ...options,
  }).format(numeric);
}

function percent(value) {
  return `${Math.max(0, Math.min(100, Math.round(toNumber(value))))}%`;
}

function formatPercentMetric(value) {
  const normalized = typeof value === 'string' ? value.replace('%', '').trim() : value;
  return percent(normalized);
}

function humanizeAnalyticsSignal(signal) {
  const text = String(signal || '').trim();
  if (!text) return '';
  const completionMatch = text.match(/\bcompletion(?:_rate)?\s*=\s*([0-9]+(?:\.[0-9]+)?%?)/i);
  const progressMatch = text.match(/\b(?:average_)?progress\s*=\s*([0-9]+(?:\.[0-9]+)?%?)/i);
  const compactProgressMatch = text.match(/\b([0-9]+(?:\.[0-9]+)?)%\s+completion,\s+([0-9]+(?:\.[0-9]+)?)%\s+average progress\b/i);
  if (compactProgressMatch) {
    const completion = formatPercentMetric(compactProgressMatch[1]);
    const progress = formatPercentMetric(compactProgressMatch[2]);
    const sentence = `About ${completion} of learners completed these lessons, while the average viewer reached ${progress} of the lesson.`;
    return text.replace(compactProgressMatch[0], sentence);
  }
  if (completionMatch && progressMatch) {
    const completion = formatPercentMetric(completionMatch[1]);
    const progress = formatPercentMetric(progressMatch[1]);
    return `About ${completion} of learners completed these lessons, while the average viewer reached ${progress} of the lesson.`;
  }
  if (completionMatch) {
    return `About ${formatPercentMetric(completionMatch[1])} of learners completed these lessons.`;
  }
  if (progressMatch) {
    return `The average viewer reached ${formatPercentMetric(progressMatch[1])} of the lesson.`;
  }
  return text
    .replace(/\bcompletion_rate\b/gi, 'completion')
    .replace(/\baverage_progress\b/gi, 'average progress')
    .replace(/\bengagement_score\b/gi, 'engagement score')
    .replace(/_/g, ' ');
}

function rangeDates(rangeKey) {
  const days = Math.max(1, Number(rangeKey || 7));
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - (days - 1));

  const fmt = (date) => date.toISOString().slice(0, 10);
  return {
    from: fmt(from),
    to: fmt(to),
  };
}

function isStaffUser(user) {
  return Boolean(user?.is_staff || user?.is_superuser);
}

function formatDate(value) {
  if (!value) return 'Recently updated';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Recently updated';
  return `Updated ${parsed.toLocaleDateString('en-US')}`;
}

function formatActivityTimestamp(value) {
  if (!value) return 'Recent';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Recent';
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function emptyAnalyticsStats() {
  return {
    metrics: {
      totalLessons: 0,
      publishedLessons: 0,
      draftLessons: 0,
      totalViews: 0,
      uniqueViewers: 0,
      watchHours: 0,
      completionRate: 0,
      averageProgress: 0,
      engagementEvents: 0,
      likes: 0,
      comments: 0,
      trendViewsPct: null,
      trendWatchPct: null,
      trendCompletionPct: null,
      trendEngagementPct: null,
    },
    series: [],
    topLessons: [],
    recentLessons: [],
    recentActivity: [],
    categoryBreakdown: [],
    categoryOptions: [],
    insight: 'No activity yet. Share a published lesson to collect insights.',
    isEmpty: true,
    meta: {},
  };
}

function normalizeCategories(source) {
  if (!Array.isArray(source)) return [];
  return source
    .map((category) => ({
      id: category?.id ?? category?.slug ?? category?.name,
      slug: String(category?.slug || '').trim(),
      name: String(category?.name || category?.label || category?.slug || '').trim(),
    }))
    .filter((category) => category.slug && category.name);
}

function normalizeSeries(source) {
  if (!Array.isArray(source)) return [];
  return source
    .map((point, index) => {
      if (typeof point === 'number') {
        return {
          label: `D${index + 1}`,
          value: point,
          engagement: point,
        };
      }

      const rawDate = String(point?.label || point?.day || point?.date || `D${index + 1}`);
      return {
        label: rawDate.slice(5, 10) || rawDate.slice(0, 10),
        value: toNumber(point?.total_views ?? point?.views ?? point?.video_plays ?? point?.value, 0),
        engagement: toNumber(point?.engagement ?? point?.engagement_events ?? point?.value, 0),
      };
    })
    .filter((point) => point.value >= 0)
    .slice(-14);
}

function normalizeTopLessons(source) {
  if (!Array.isArray(source)) return [];
  return source
    .slice(0, 8)
    .map((item, index) => {
      const completionPct = toNumber(item?.completion_pct ?? item?.completion_rate ?? item?.completionRate, 0);
      const progressPct = toNumber(
        item?.progress_pct ?? item?.average_progress_pct ?? item?.average_progress ?? item?.retention_pct,
        completionPct,
      );
      return {
        id: item?.lesson_id || item?.id || `top-${index}`,
        title: String(item?.title || item?.name || `Lesson ${index + 1}`),
        progressPct,
        completionPct,
        retentionPct: progressPct,
        views: toNumber(item?.views ?? item?.total_views ?? item?.video_plays, 0),
        engagementEvents: toNumber(item?.engagement_events, 0),
        likes: toNumber(item?.likes, 0),
        comments: toNumber(item?.comments, 0),
      };
    })
    .filter((item) => (
      item.views > 0
      || item.engagementEvents > 0
      || item.likes > 0
      || item.comments > 0
      || item.progressPct > 0
      || item.completionPct > 0
    ));
}

function normalizeRecentLessons(source) {
  if (!Array.isArray(source)) return [];
  return source.slice(0, 8).map((item, index) => ({
    id: item?.lesson_id || item?.id || `recent-${index}`,
    title: String(item?.title || item?.name || `Lesson ${index + 1}`),
    publishedAt: String(item?.latest_activity_at || item?.published_at || item?.updated_at || item?.created_at || ''),
    views: toNumber(item?.views ?? item?.total_views ?? item?.video_plays, 0),
    completionPct: toNumber(item?.completion_pct ?? item?.completion_rate, 0),
    progressPct: toNumber(item?.progress_pct ?? item?.average_progress_pct ?? item?.average_progress, 0),
    engagementEvents: toNumber(item?.engagement_events, 0),
    likes: toNumber(item?.likes, 0),
    comments: toNumber(item?.comments, 0),
  }));
}

function normalizeRecentActivity(source) {
  if (!Array.isArray(source)) return [];
  return source.slice(0, 30).map((item, index) => ({
    id: `${item?.type || 'activity'}-${item?.lesson_id || index}-${item?.timestamp || index}`,
    type: String(item?.type || 'activity').toLowerCase(),
    timestamp: String(item?.timestamp || ''),
    title: String(item?.lesson_title || item?.title || 'Lesson activity'),
    value: item?.value,
  })).map((item) => {
    const progress = Math.max(0, Math.min(100, Math.round(toNumber(item.value, 0))));
    const labels = {
      progress: 'Progress',
      like: 'Like',
      comment: 'Comment',
    };
    const descriptions = {
      progress: `A learner reached ${progress}% progress`,
      like: 'A learner liked a lesson',
      comment: 'A learner commented',
    };
    return {
      ...item,
      label: labels[item.type] || 'Activity',
      description: descriptions[item.type] || 'Learner activity was recorded',
      timeLabel: formatActivityTimestamp(item.timestamp),
    };
  });
}

function normalizeCategoryBreakdown(source) {
  if (!Array.isArray(source)) return [];
  return source
    .slice(0, 8)
    .map((item, index) => {
      const views = toNumber(item?.views ?? item?.total_views ?? item?.video_plays, 0);
      const engagement = toNumber(item?.engagement_events ?? item?.engagement, 0);
      const lessonCount = toNumber(item?.lesson_count ?? item?.lessons ?? item?.count, 0);
      const value = Math.max(views, engagement, lessonCount);
      return {
        id: item?.category_slug || item?.slug || item?.category_id || `category-${index}`,
        name: String(item?.category_name || item?.name || item?.category || item?.label || 'Uncategorized'),
        views,
        engagement,
        lessonCount,
        completionRate: toNumber(item?.completion_rate ?? item?.average_progress, 0),
        value,
      };
    })
    .filter((item) => item.value > 0 || item.lessonCount > 0);
}

function trendValue(rawValue, hasActivity) {
  if (!hasActivity) return null;
  const numeric = toNumber(rawValue, NaN);
  if (!Number.isFinite(numeric) || Math.abs(numeric) < 0.05) return null;
  return numeric;
}

function buildInsight(metrics, categoryBreakdown) {
  if (metrics.totalLessons <= 0 || (metrics.totalViews <= 0 && metrics.engagementEvents <= 0)) {
    return 'No activity yet. Share a published lesson to collect insights.';
  }
  if (metrics.completionRate > 0 && metrics.completionRate < 50) {
    return 'Completion rate is low. Consider shorter sections or clearer lesson checkpoints.';
  }
  const topCategory = categoryBreakdown[0];
  if (topCategory?.name && topCategory.engagement > 0) {
    return `${topCategory.name} is currently driving the most recorded engagement in this range.`;
  }
  if (metrics.uniqueViewers > 0 && metrics.engagementEvents > metrics.uniqueViewers) {
    return 'Learners are generating repeat engagement through progress, likes, or comments.';
  }
  return 'Analytics are based on recorded progress, likes, and comments. More activity will make these signals more useful.';
}

function normalizeAnalyticsStats(payload) {
  if (!payload || typeof payload !== 'object') {
    return emptyAnalyticsStats();
  }

  const summary = payload.summary || payload.metrics || payload.kpis || {};
  const charts = payload.charts || {};
  const tables = payload.tables || {};
  const trends = summary.trends || payload.trends || {};
  const watchMinutes = toNumber(summary.estimated_watch_time_minutes ?? summary.watch_time_minutes, 0);
  const totalViews = toNumber(summary.total_views ?? summary.video_plays ?? summary.views, 0);
  const engagementEvents = toNumber(summary.engagement_events, 0);
  const likes = toNumber(summary.likes, 0);
  const comments = toNumber(summary.comments, 0);
  const hasActivity = totalViews > 0 || engagementEvents > 0 || likes > 0 || comments > 0;

  const categoryBreakdown = normalizeCategoryBreakdown(
    charts.category_popularity || charts.category_breakdown || tables.top_categories || payload.category_popularity,
  );

  const metrics = {
    totalLessons: toNumber(summary.total_lessons ?? summary.lessons_published, 0),
    publishedLessons: toNumber(summary.published_lessons ?? summary.lessons_published, 0),
    draftLessons: toNumber(summary.draft_lessons, 0),
    totalViews,
    uniqueViewers: toNumber(summary.unique_viewers, 0),
    watchHours: watchMinutes / 60,
    completionRate: toNumber(summary.completion_rate ?? summary.average_progress, 0),
    averageProgress: toNumber(summary.average_progress, 0),
    engagementEvents,
    likes,
    comments,
    trendViewsPct: trendValue(trends.video_plays_pct ?? trends.total_views_pct ?? payload.trend_views_pct, hasActivity),
    trendWatchPct: trendValue(trends.watch_time_pct ?? payload.trend_watch_pct, hasActivity),
    trendCompletionPct: trendValue(trends.completion_rate_pct ?? payload.trend_completion_pct, hasActivity),
    trendEngagementPct: trendValue(trends.engagement_events_pct ?? payload.trend_engagement_pct, hasActivity),
  };

  const topLessons = normalizeTopLessons(tables.top_lessons || payload.top_lessons || payload.topLessons);
  const recentLessons = normalizeRecentLessons(
    tables.recent_lessons || payload.recent_lessons || payload.recentLessons,
  );
  const recentActivity = normalizeRecentActivity(payload.recent_activity || tables.recent_activity);
  const series = normalizeSeries(
    charts.engagement_trend || charts.views_over_time || payload.views_series || payload.daily_views,
  );
  const categoryOptions = normalizeCategories(payload.options?.categories);

  return {
    metrics,
    series,
    topLessons,
    recentLessons,
    recentActivity,
    categoryBreakdown,
    categoryOptions,
    insight: buildInsight(metrics, categoryBreakdown),
    isEmpty: !hasActivity,
    meta: payload.meta || {},
  };
}

function TrendBadge({ value }) {
  if (value === null || value === undefined) return null;
  const numeric = toNumber(value, NaN);
  if (!Number.isFinite(numeric)) return null;
  const positive = numeric >= 0;
  return (
    <span className={`rounded-full px-2 py-1 text-[0.68rem] font-semibold ${
      positive
        ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
        : 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
    }`}>
      {positive ? '+' : ''}{numeric.toFixed(1)}%
    </span>
  );
}

function EmptyPanel({ title = 'No activity yet', message, icon: Icon = Gauge, className = '' }) {
  return (
    <EmptyState
      compact
      icon={Icon}
      title={title}
      titleAs="h3"
      description={message}
      className={`rounded-2xl border border-dashed border-[color:var(--border-subtle)] bg-[color:var(--surface-muted)]/30 ${className}`}
    />
  );
}

function CompletionRing({ value }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const boundedValue = Math.max(0, Math.min(100, toNumber(value)));
  const dashOffset = circumference - (boundedValue / 100) * circumference;

  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="var(--surface-muted)"
          strokeWidth="10"
        />
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="var(--accent-primary)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="font-['Manrope'] text-xl font-extrabold tracking-[-0.03em] text-[var(--text-primary)]">
          {percent(value)}
        </span>
      </div>
    </div>
  );
}

export function analyticsProviderStatusLabel(report) {
  if (!report || report.status === 'empty') return 'No report yet';
  if (report.enabled === false || report.status === 'disabled') return 'AI provider disabled';
  const provider = String(report.provider || '').toLowerCase();
  const enhancementStatus = analyticsEnhancementStatus(report);
  const fallbackUsed = Boolean(report.fallback_used);
  if (provider === 'ollama' && fallbackUsed) return 'Partial Ollama insight with heuristic fallback';
  if (provider === 'ollama') return 'Ollama insight completed';
  if (provider === 'heuristic' && fallbackUsed) return 'Heuristic fallback shown';
  if (provider === 'heuristic') return 'Heuristic insight';
  if (fallbackUsed) return 'Heuristic fallback shown';
  if (enhancementStatus === 'partial') return 'Partial Ollama insight with heuristic fallback';
  if (provider) return `${provider.charAt(0).toUpperCase()}${provider.slice(1)} analysis`;
  return 'Analysis';
}

function analyticsProviderStatusTone(report) {
  const label = analyticsProviderStatusLabel(report);
  if (label === 'No report yet') return 'bg-[color:var(--surface-muted)]/45 text-[var(--text-secondary)]';
  if (label === 'AI provider disabled') return 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]';
  if (label === 'Partial Ollama insight with heuristic fallback' || label === 'Heuristic fallback shown') {
    return 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]';
  }
  return 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]';
}

function analyticsReportHasUsableResult(report) {
  return Boolean(report?.id && String(report?.status || '').toLowerCase() === 'done');
}

function ProviderLabel({ report }) {
  const label = analyticsProviderStatusLabel(report);
  const className = analyticsProviderStatusTone(report);
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${className}`}>
      {label}
    </span>
  );
}

function analyticsEnhancementStatus(report) {
  return String(report?.enhancement_status || '').trim().toLowerCase();
}

function analyticsRefreshStatus(report) {
  return String(report?.refresh_status || '').trim().toLowerCase();
}

const ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES = new Set([
  'pending',
  'running',
  'analyzing_chunks',
  'chunk_processing',
  'synthesizing',
  'final_synthesis',
  'final_aggregation',
]);
const ANALYTICS_FAILED_ENHANCEMENT_STATUSES = new Set([
  'failed',
  'unavailable',
  'disabled',
  'stale',
  'superseded',
  'degraded',
]);

function analyticsEnhancementPending(report) {
  return Boolean(
    report?.enhancement_pending
    || ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(analyticsEnhancementStatus(report))
    || ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(analyticsRefreshStatus(report)),
  );
}

function analyticsOllamaFallbackFailed(report) {
  return Boolean(
    report?.fallback_used
    && String(report?.provider || '').toLowerCase() === 'heuristic'
    && String(report?.enhancement_provider || '').toLowerCase() === 'ollama'
    && ANALYTICS_FAILED_ENHANCEMENT_STATUSES.has(analyticsEnhancementStatus(report)),
  );
}

function analyticsRetryOnCooldown(report) {
  if (!analyticsOllamaFallbackFailed(report)) return false;
  const availableAt = Date.parse(report?.retry_available_at || report?.metadata?.progressive_enhancement?.retry_available_at || '');
  return Number.isFinite(availableAt) && Date.now() < availableAt;
}

function analyticsUpToDate(report) {
  return Boolean(
    report?.id
    && !analyticsIntelligenceIsStale(report)
    && !analyticsEnhancementPending(report)
    && !analyticsOllamaFallbackFailed(report)
    && String(report?.provider || '').toLowerCase() === 'ollama',
  );
}

function analyticsEnhancementMeta(report) {
  return report?.metadata?.progressive_enhancement || {};
}

export function analyticsEnhancementLabelText(report) {
  const refreshStatus = analyticsRefreshStatus(report);
  if (report?.pending_report_id && ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(refreshStatus)) {
    return 'Updating insight...';
  }
  if (report?.latest_refresh_failed) {
    return 'Latest refresh failed';
  }
  const status = analyticsEnhancementStatus(report);
  const provider = String(report?.enhancement_provider || '').toLowerCase();
  if (provider !== 'ollama') return '';
  const failed = ANALYTICS_FAILED_ENHANCEMENT_STATUSES.has(status);
  const pending = ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(status);
  const meta = analyticsEnhancementMeta(report);
  const phase = String(meta.phase || '').toLowerCase();
  const chunkCount = Number(meta.chunk_count || report?.metadata?.chunk_count || 0);
  const completedChunks = Number(meta.completed_chunks || report?.metadata?.completed_chunks || 0);
  const failedChunks = Number(meta.failed_chunks || report?.metadata?.failed_chunks || 0);
  const degradedReason = String(meta.degraded_reason || '').toLowerCase();
  const chunkAnalysisTimedOut = failed
    && chunkCount > 0
    && completedChunks <= 0
    && degradedReason === 'chunk_timeout';
  const partialProgressTimedOut = failed
    && completedChunks > 0
    && degradedReason === 'ollama_no_progress_timeout';
  const finalAggregationTimedOut = failed
    && chunkCount > 0
    && completedChunks >= chunkCount
    && degradedReason === 'final_aggregation_timeout';
  const processedChunks = Math.min(chunkCount, completedChunks + failedChunks);
  const currentChunk = Number(meta.current_chunk_index || meta.current_chunk?.index || 0);
  const visibleProgress = Math.max(processedChunks, currentChunk);
  const usableReport = analyticsReportHasUsableResult(report);
  const reportProvider = String(report?.provider || '').toLowerCase();
  const partialWithFallback = Boolean(
    usableReport
    && reportProvider === 'ollama'
    && report?.fallback_used
    && (status === 'partial' || status === 'degraded' || failedChunks > 0 || completedChunks > 0),
  );
  const heuristicFallback = Boolean(
    usableReport
    && reportProvider === 'heuristic'
    && report?.fallback_used
    && failed,
  );
  if (pending) {
    if (phase === 'synthesizing' || phase === 'final_synthesis' || phase === 'final_aggregation') return 'Synthesizing final insight';
    if (chunkCount > 1) return `Ollama analyzing ${visibleProgress}/${chunkCount} chunks`;
    return 'Ollama enhancement running';
  }
  if (status === 'done') {
    return failedChunks > 0 || report?.fallback_used
      ? 'Partial Ollama insight with heuristic fallback'
      : 'Ollama insight completed';
  }
  if (status === 'partial' || partialWithFallback) return 'Partial Ollama insight with heuristic fallback';
  if (heuristicFallback) return 'Heuristic fallback shown';
  if (failed) {
    if (usableReport) return 'Heuristic fallback shown';
    if (finalAggregationTimedOut) return 'Ollama enhancement failed during final summary';
    if (chunkAnalysisTimedOut) return 'Ollama enhancement failed during chunk analysis';
    if (partialProgressTimedOut) return 'Ollama enhancement timed out after partial progress';
    if (analyticsOllamaFallbackFailed(report)) return 'Heuristic fallback shown';
    return 'Ollama enhancement failed';
  }
  return '';
}

function AnalyticsEnhancementLabel({ report }) {
  const status = analyticsEnhancementStatus(report);
  const refreshStatus = analyticsRefreshStatus(report);
  const pending = ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(status)
    || ANALYTICS_ACTIVE_ENHANCEMENT_STATUSES.has(refreshStatus);
  const failed = ANALYTICS_FAILED_ENHANCEMENT_STATUSES.has(status) || Boolean(report?.latest_refresh_failed);
  const label = analyticsEnhancementLabelText(report);
  if (!label) return null;
  const className = failed
    ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
    : pending
      ? 'bg-[var(--status-info-bg)] text-[var(--status-info-fg)]'
      : 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]';
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${className}`}>
      {label}
    </span>
  );
}

function IntelligenceLanguageLabel({ report }) {
  if (!report || report.status === 'empty') return null;
  const language = String(report.output_language || report.metadata?.output_language || '').toLowerCase();
  const detected = String(report.detected_language || report.metadata?.detected_language || '').toLowerCase();
  const label = language === 'tr'
    ? 'Turkish analysis'
    : language === 'en'
      ? 'English analysis'
      : detected === 'unknown'
        ? 'Language uncertain'
        : 'Language auto';
  return (
    <span className="inline-flex items-center rounded-full bg-[color:var(--surface-muted)]/45 px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
      {label}
    </span>
  );
}

function analyticsInputWasCompacted(report) {
  return Boolean(report?.metadata?.input_truncated || report?.metadata?.compaction?.input_truncated);
}

function analyticsIntelligenceIsStale(report) {
  return Boolean(report?.is_stale || report?.insight_stale);
}

export function analyticsDisplayReportAfterRefresh(currentReport, nextReport) {
  if (!nextReport) return currentReport || null;
  if (!currentReport || !analyticsReportHasUsableResult(currentReport)) return nextReport;
  if (nextReport.active_report_id && nextReport.active_report_id === currentReport.id) return nextReport;

  const nextRefreshStatus = analyticsRefreshStatus(nextReport) || analyticsEnhancementStatus(nextReport);
  const nextPending = analyticsEnhancementPending(nextReport);
  const nextFailedWithoutResult = (
    !analyticsReportHasUsableResult(nextReport)
    && (nextReport.latest_refresh_failed || ANALYTICS_FAILED_ENHANCEMENT_STATUSES.has(nextRefreshStatus))
  );

  if (!nextPending && !nextFailedWithoutResult) return nextReport;

  return {
    ...currentReport,
    current_source_hash: nextReport.current_source_hash || nextReport.source_hash || currentReport.current_source_hash || '',
    current_run_key: nextReport.current_run_key || nextReport.run_key || currentReport.current_run_key || '',
    insight_stale: true,
    is_stale: true,
    refresh_status: nextRefreshStatus || (nextPending ? 'pending' : 'failed'),
    enhancement_pending: nextPending,
    latest_refresh_failed: Boolean(nextFailedWithoutResult),
    pending_report_id: nextPending ? (nextReport.pending_report_id || nextReport.id || null) : null,
    latest_refresh_report_id: nextReport.latest_refresh_report_id || nextReport.id || null,
  };
}

function RiskBadge({ level, outputLanguage = 'en' }) {
  const normalized = String(level || '').toLowerCase();
  const normalizedLanguage = String(outputLanguage || '').toLowerCase();
  const className = normalized === 'high'
    ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
    : normalized === 'low'
      ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
      : 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]';
  const label = normalizedLanguage === 'tr'
    ? { high: 'Yüksek risk', medium: 'Orta risk', low: 'Düşük risk' }[normalized] || 'Risk bekleniyor'
    : normalized ? `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)} risk` : 'Risk pending';
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${className}`}>
      {label}
    </span>
  );
}

function HealthScoreRing({ value }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const boundedValue = Math.max(0, Math.min(100, toNumber(value)));
  const dashOffset = circumference - (boundedValue / 100) * circumference;

  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="var(--surface-muted)"
          strokeWidth="10"
        />
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="var(--accent-primary)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-['Manrope'] text-2xl font-extrabold tracking-[-0.03em] text-[var(--text-primary)]">
          {Math.round(boundedValue)}
        </span>
        <span className="text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-[var(--text-secondary)]">score</span>
      </div>
    </div>
  );
}

function intelligenceItemText(item) {
  if (typeof item === 'string') return humanizeAnalyticsSignal(item);
  if (!item || typeof item !== 'object') return '';
  return humanizeAnalyticsSignal(item.message || item.recommendation || item.title || item.type || '');
}

function intelligenceItemDetail(item) {
  if (!item || typeof item !== 'object') return '';
  return humanizeAnalyticsSignal(item.evidence || item.action_label || '');
}

function CollapsibleAnalyticsSection({ title, count = 0, icon: Icon = Lightbulb, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-muted)]/20">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="focus-ring motion-interactive flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left hover:bg-[color:var(--surface-muted)]/20"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Icon size={16} className="shrink-0 text-[var(--accent-primary)]" />
          <span className="min-w-0">
            <span className="block text-sm font-bold text-[var(--text-primary)]">{title}</span>
            <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
              {count} item{count === 1 ? '' : 's'}
            </span>
          </span>
        </span>
        <ChevronDown
          size={16}
          className={`motion-disclosure shrink-0 text-[var(--text-secondary)] ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <div className="motion-fade space-y-2 px-4 pb-4">{children}</div>}
    </section>
  );
}

function IntelligenceList({ title, items, emptyText, icon: Icon = Lightbulb }) {
  const visibleItems = Array.isArray(items) ? items.filter(Boolean).slice(0, 6) : [];
  return (
    <CollapsibleAnalyticsSection title={title} count={visibleItems.length} icon={Icon}>
      {visibleItems.length > 0 ? (
        <div className="space-y-2">
          {visibleItems.map((item, index) => {
            const text = intelligenceItemText(item);
            const detail = intelligenceItemDetail(item);
            return (
              <article key={`${title}-${index}-${text}`} className="rounded-2xl bg-[color:var(--surface-muted)]/30 p-3">
                <p className="text-sm font-semibold text-[var(--text-primary)]">{text}</p>
                {detail && <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{detail}</p>}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="rounded-2xl bg-[color:var(--surface-muted)]/25 p-3 text-sm text-[var(--text-secondary)]">{emptyText}</p>
      )}
    </CollapsibleAnalyticsSection>
  );
}

function analyticsActionLabel(item) {
  const type = String(item?.type || '').toLowerCase();
  if (type.includes('example') || type.includes('intro')) return 'Add examples';
  if (type.includes('narration') || type.includes('segment') || type.includes('pacing')) return 'Expand narration';
  if (type.includes('cover') || type.includes('discovery') || type.includes('category')) return 'Improve organization';
  if (type.includes('completion') || type.includes('progress') || type.includes('retention')) return 'Review complex lessons';
  if (type.includes('engagement') || type.includes('comment')) return 'Prompt learner response';
  return humanizeAnalyticsSignal(type).replace(/\b\w/g, (char) => char.toUpperCase()) || 'Review priority';
}

function analyticsPriorityItems(report) {
  const recommendations = Array.isArray(report?.recommendations) ? report.recommendations : [];
  const lessonActions = Array.isArray(report?.lesson_actions) ? report.lesson_actions : [];
  return [...recommendations, ...lessonActions].filter(Boolean).slice(0, 4);
}

function PriorityFixList({ report }) {
  const items = analyticsPriorityItems(report);
  return (
    <section className="space-y-3">
      <div>
        <p className="text-sm font-bold text-[var(--text-primary)]">What to fix first</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">Start with the highest-signal lesson improvements from this range.</p>
      </div>
      {items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item, index) => {
            const text = intelligenceItemText(item);
            const detail = intelligenceItemDetail(item);
            const lessonTitle = humanizeAnalyticsSignal(item?.lesson_title || '');
            return (
              <article key={`priority-fix-${index}-${text}`} className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-muted)]/25 p-4">
                <span className="inline-flex rounded-full bg-[color:var(--hover-accent-soft)] px-3 py-1 text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
                  {analyticsActionLabel(item)}
                </span>
                {lessonTitle && <p className="mt-3 text-xs font-semibold text-[var(--text-secondary)]">{lessonTitle}</p>}
                <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--text-primary)]">{text || 'Review this analytics signal.'}</p>
                {detail && <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">{detail}</p>}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="rounded-xl bg-[color:var(--surface-muted)]/25 p-4 text-sm text-[var(--text-secondary)]">
          No priority fixes yet. More learner activity will make this section more specific.
        </p>
      )}
    </section>
  );
}

function analyticsIntelligenceCopyText(report) {
  if (!report || report.status !== 'done') return '';
  const lines = [
    `Analytics Intelligence (${report.provider || 'unknown'})`,
    `Health score: ${toNumber(report.health_score)} / 100`,
    `Risk: ${report.risk_level || 'unknown'}`,
    '',
    humanizeAnalyticsSignal(report.summary || ''),
    '',
    'Insights:',
    ...(Array.isArray(report.insights) ? report.insights : []).map((item) => `- ${intelligenceItemText(item)}`),
    '',
    'Recommendations:',
    ...(Array.isArray(report.recommendations) ? report.recommendations : []).map((item) => `- ${intelligenceItemText(item)}`),
    '',
    'Lesson actions:',
    ...(Array.isArray(report.lesson_actions) ? report.lesson_actions : []).map((item) => `- ${item.lesson_title ? `${item.lesson_title}: ` : ''}${intelligenceItemText(item)}`),
    '',
    'Category actions:',
    ...(Array.isArray(report.category_actions) ? report.category_actions : []).map((item) => `- ${item.category ? `${item.category}: ` : ''}${intelligenceItemText(item)}`),
  ];
  return lines.filter((line, index) => line || lines[index - 1]).join('\n').trim();
}

function CategoryDonut({ categories }) {
  const visibleCategories = categories.slice(0, 6);
  const total = visibleCategories.reduce((sum, category) => sum + Math.max(0, toNumber(category.value, 0)), 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  if (total <= 0 || visibleCategories.length === 0) return null;

  return (
    <div className="flex flex-col gap-5 rounded-2xl bg-[color:var(--surface-muted)]/25 p-4 sm:flex-row sm:items-center">
      <div className="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={radius}
            fill="none"
            stroke="var(--surface-muted)"
            strokeWidth="12"
          />
          {visibleCategories.map((category, index) => {
            const value = Math.max(0, toNumber(category.value, 0));
            const segmentLength = (value / total) * circumference;
            const dashOffset = -offset;
            offset += segmentLength;
            return (
              <circle
                key={`donut-${category.id}`}
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke={DONUT_COLORS[index % DONUT_COLORS.length]}
                strokeWidth="12"
                strokeLinecap="butt"
                strokeDasharray={`${segmentLength} ${circumference - segmentLength}`}
                strokeDashoffset={dashOffset}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-['Manrope'] text-lg font-extrabold tracking-[-0.03em] text-[var(--text-primary)]">
            {compactNumber(total)}
          </span>
          <span className="text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-[var(--text-secondary)]">events</span>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        {visibleCategories.slice(0, 4).map((category, index) => (
          <div key={`legend-${category.id}`} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: DONUT_COLORS[index % DONUT_COLORS.length] }}
              />
              <span className="line-clamp-1 font-semibold text-[var(--text-primary)]">{category.name}</span>
            </span>
            <span className="font-semibold text-[var(--text-secondary)]">{compactNumber(category.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function KpiCard({ icon: Icon, label, value, trend, hint, emptyHint, active, children }) {
  return (
    <SurfaceCard className="min-h-[10.5rem] space-y-4">
      <SurfaceCard.Header>
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[color:var(--hover-accent-soft)] text-[var(--accent-primary)]">
          <Icon size={18} />
        </span>
        <TrendBadge value={trend} />
      </SurfaceCard.Header>
      <SurfaceCard.Body className="space-y-2">
        <p className="text-[0.66rem] font-semibold uppercase tracking-[0.13em] text-[var(--text-secondary)]">{label}</p>
        <SurfaceCard.Title as="p" className="text-3xl font-extrabold">{value}</SurfaceCard.Title>
        <SurfaceCard.Description className="min-h-[1rem] text-[0.72rem]">
          {active ? hint : emptyHint}
        </SurfaceCard.Description>
      </SurfaceCard.Body>
      {children}
    </SurfaceCard>
  );
}

function AnalyticsDashboardSkeleton({ intelligenceFeatureEnabled }) {
  return (
    <div className="space-y-6" role="status" aria-live="polite" aria-label="Loading analytics dashboard">
      <span className="sr-only">Loading analytics...</span>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton.Card key={`analytics-kpi-skeleton-${index}`} className="min-h-[10.5rem] space-y-4">
            <div className="flex items-center justify-between">
              <Skeleton className="h-10 w-10" rounded="lg" />
              <Skeleton className="h-6 w-16" rounded="full" />
            </div>
            <Skeleton className="h-3 w-28" rounded="full" />
            <Skeleton className="h-8 w-24" rounded="full" />
            <Skeleton className="h-3 w-36" rounded="full" />
          </Skeleton.Card>
        ))}
      </section>

      <section className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,0.9fr)]">
        <Skeleton.Card className="min-h-[24rem] space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" rounded="full" />
              <Skeleton className="h-3 w-52" rounded="full" />
            </div>
            <Skeleton className="h-7 w-20" rounded="full" />
          </div>
          <div className="flex min-h-64 flex-1 items-end gap-2 rounded-2xl bg-[color:var(--surface-container-low)] px-2 pt-8">
            {[58, 42, 74, 35, 66, 48, 82].map((height, index) => (
              <Skeleton
                key={`analytics-bar-skeleton-${index}`}
                className="min-h-10 flex-1 rounded-b-none"
                rounded="lg"
                style={{ height: `${height}%` }}
              />
            ))}
          </div>
        </Skeleton.Card>

        <Skeleton.Card className="min-h-[24rem] space-y-6">
          <div className="space-y-2">
            <Skeleton className="h-5 w-44" rounded="full" />
            <Skeleton className="h-3 w-56" rounded="full" />
          </div>
          <div className="flex items-center gap-5">
            <Skeleton className="h-32 w-32 shrink-0" rounded="full" />
            <Skeleton.Text lines={4} className="flex-1" />
          </div>
          <Skeleton.Text lines={5} />
        </Skeleton.Card>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Skeleton.List count={4} itemClassName="token-surface-elevated p-4">
          {(index) => (
            <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
              <Skeleton className="h-9 w-9" rounded="lg" />
              <div className="space-y-3">
                <Skeleton className={index % 2 === 0 ? 'h-4 w-4/5' : 'h-4 w-2/3'} rounded="full" />
                <Skeleton className="h-2 w-full" rounded="full" />
                <Skeleton className="h-3 w-5/6" rounded="full" />
              </div>
            </div>
          )}
        </Skeleton.List>

        <Skeleton.List count={3} itemClassName="token-surface-elevated p-4">
          {() => (
            <div className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3">
              <Skeleton className="mt-1 h-3 w-3" rounded="full" />
              <div className="space-y-3">
                <Skeleton className="h-4 w-3/4" rounded="full" />
                <Skeleton.Text lines={2} />
              </div>
            </div>
          )}
        </Skeleton.List>
      </section>

      <SurfaceCard as="section" variant="elevated" padding="none" className="overflow-hidden">
        <div className="border-b border-[var(--border-subtle)] px-5 py-4 sm:px-8 sm:py-6">
          <Skeleton className="h-5 w-40" rounded="full" />
          <Skeleton className="mt-2 h-3 w-52" rounded="full" />
        </div>
        <div tabIndex={0} className="focus-ring rounded-control overflow-x-auto">
          <table className="min-w-full text-left">
            <tbody>
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton.TableRow key={`analytics-table-skeleton-${index}`} columns={4} />
              ))}
            </tbody>
          </table>
        </div>
      </SurfaceCard>

      {intelligenceFeatureEnabled && (
        <Skeleton.Card className="space-y-6 bg-[color:var(--hover-accent-soft)] p-6">
          <div className="flex items-start gap-4">
            <Skeleton className="h-11 w-11" rounded="lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-6 w-44" rounded="full" />
              <Skeleton className="h-3 w-2/3" rounded="full" />
            </div>
          </div>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <Skeleton.Text lines={5} />
            <Skeleton className="h-36 w-full" rounded="lg" />
          </div>
        </Skeleton.Card>
      )}
    </div>
  );
}

export default function Analytics({ user }) {
  const { t } = useI18n();
  const location = useLocation();
  const { capabilities } = useCapabilities();
  const intelligenceFeatureEnabled = featureEnabled(capabilities, 'intelligence');
  const avatarFeatureEnabled = featureEnabled(capabilities, 'avatar');
  const directAnalyticsState = useMemo(() => {
    const params = new URLSearchParams(location.search || '');
    const range = String(params.get('range') || '').trim();
    const category = String(params.get('category') || '').trim();
    return {
      hasDirectState: Boolean(range || category),
      rangeKey: RANGE_OPTIONS.some((option) => option.key === range) ? range : '',
      categorySlug: category,
    };
  }, [location.search]);
  const storedAnalyticsState = useMemo(
    () => (directAnalyticsState.hasDirectState ? {} : readRouteSessionState('analytics', user)),
    [directAnalyticsState.hasDirectState, user],
  );
  const [rangeKey, setRangeKey] = useState(
    () => directAnalyticsState.rangeKey || String(storedAnalyticsState.rangeKey || '7'),
  );
  const [categorySlug, setCategorySlug] = useState(
    () => directAnalyticsState.categorySlug || String(storedAnalyticsState.categorySlug || ''),
  );
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stats, setStats] = useState(() => emptyAnalyticsStats());
  const [categories, setCategories] = useState([]);
  const [analyticsCategories, setAnalyticsCategories] = useState([]);
  const [recentActivityExpanded, setRecentActivityExpanded] = useState(
    () => Boolean(storedAnalyticsState.recentActivityExpanded),
  );
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [intelligenceReport, setIntelligenceReport] = useState(null);
  const [intelligenceLoading, setIntelligenceLoading] = useState(false);
  const [intelligenceAnalyzing, setIntelligenceAnalyzing] = useState(false);
  const [intelligenceError, setIntelligenceError] = useState('');
  const [intelligenceCopied, setIntelligenceCopied] = useState(false);
  const [intelligenceLoadedFilterKey, setIntelligenceLoadedFilterKey] = useState('');

  const canCreateLesson = canAccessStudio(user);
  const canReviewModeration = isStaffUser(user);
  const hasActivity = !stats.isEmpty;
  const analyticsFilters = useMemo(() => {
    const dateRange = rangeDates(rangeKey);
    return {
      ...dateRange,
      range: rangeKey,
      category: categorySlug || undefined,
    };
  }, [categorySlug, rangeKey]);
  const analyticsFilterKey = useMemo(() => JSON.stringify(analyticsFilters), [analyticsFilters]);

  usePageLoading(loading, 'analytics-dashboard');

  useEffect(() => {
    if (!directAnalyticsState.hasDirectState) return;
    setRangeKey(directAnalyticsState.rangeKey || '7');
    setCategorySlug(directAnalyticsState.categorySlug || '');
  }, [directAnalyticsState]);

  useEffect(() => {
    writeRouteSessionState('analytics', user, {
      rangeKey,
      categorySlug,
      recentActivityExpanded,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    });
  }, [categorySlug, rangeKey, recentActivityExpanded, user]);

  useEffect(() => onRouteReset('analytics', () => {
    clearRouteSessionState('analytics', user);
    setRangeKey('7');
    setCategorySlug('');
    setRecentActivityExpanded(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }), [user]);

  useEffect(() => {
    if (loading || directAnalyticsState.hasDirectState || !storedAnalyticsState.scrollY) return undefined;
    const restoreId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: Number(storedAnalyticsState.scrollY) || 0, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(restoreId);
  }, [directAnalyticsState.hasDirectState, loading, storedAnalyticsState.scrollY]);

  useEffect(() => {
    const persistScroll = () => {
      writeRouteSessionState('analytics', user, {
        rangeKey,
        categorySlug,
        recentActivityExpanded,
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
  }, [categorySlug, rangeKey, recentActivityExpanded, user]);

  const loadStats = useCallback(async (activeRef = { current: true }) => {
    setLoading(true);
    setError('');

    try {
      const payload = await fetchMyAnalytics(analyticsFilters);

      if (!activeRef.current) return;
      const normalized = normalizeAnalyticsStats(payload);
      setStats(normalized);
      setAnalyticsCategories(normalized.categoryOptions);
    } catch (statsError) {
      if (!activeRef.current) return;
      setStats(emptyAnalyticsStats());
      setAnalyticsCategories([]);
      setError(statsError.message || 'Could not load analytics.');
    } finally {
      if (activeRef.current) {
        setLoading(false);
      }
    }
  }, [analyticsFilters, user]);

  const loadIntelligenceReport = useCallback(async (activeRef = { current: true }) => {
    if (!intelligenceFeatureEnabled) {
      setIntelligenceReport(null);
      setIntelligenceError('');
      setIntelligenceLoadedFilterKey('');
      setIntelligenceLoading(false);
      return;
    }
    setIntelligenceLoading(true);
    setIntelligenceError('');
    setIntelligenceLoadedFilterKey('');

    try {
      const payload = await fetchMyAnalyticsIntelligence(analyticsFilters);
      if (!activeRef.current) return;
      setIntelligenceReport(payload);
      setIntelligenceLoadedFilterKey(analyticsFilterKey);
    } catch (intelligenceLoadError) {
      if (!activeRef.current) return;
      setIntelligenceReport(null);
      setIntelligenceLoadedFilterKey(analyticsFilterKey);
      setIntelligenceError(intelligenceLoadError.message || 'Analytics Intelligence is unavailable.');
    } finally {
      if (activeRef.current) {
        setIntelligenceLoading(false);
      }
    }
  }, [analyticsFilterKey, analyticsFilters, intelligenceFeatureEnabled]);

  useEffect(() => {
    const activeRef = { current: true };
    loadStats(activeRef);
    return () => {
      activeRef.current = false;
    };
  }, [loadStats, refreshNonce]);

  useEffect(() => {
    const activeRef = { current: true };
    loadIntelligenceReport(activeRef);
    return () => {
      activeRef.current = false;
    };
  }, [intelligenceFeatureEnabled, loadIntelligenceReport, refreshNonce]);

  useEffect(() => {
    if (!intelligenceFeatureEnabled || !analyticsEnhancementPending(intelligenceReport)) return undefined;

    let active = true;
    const poll = async () => {
      try {
        const payload = await fetchMyAnalyticsIntelligence(analyticsFilters);
        if (!active) return;
        setIntelligenceReport(payload);
        setIntelligenceLoadedFilterKey(analyticsFilterKey);
      } catch {
        // Keep the heuristic report visible if a polling read fails.
      }
    };

    const intervalId = window.setInterval(poll, ANALYTICS_INTELLIGENCE_ENHANCEMENT_POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [analyticsFilterKey, analyticsFilters, intelligenceFeatureEnabled, intelligenceReport]);

  useEffect(() => {
    if (!canCreateLesson) {
      setCategories([]);
      return;
    }

    fetchCategories()
      .then((payload) => setCategories(Array.isArray(payload) ? payload : []))
      .catch(() => setCategories([]));
  }, [canCreateLesson]);

  const handleCreateLesson = async ({
    file,
    coverFile,
    title,
    category,
    pauseSec,
    whiteboardModeAll,
    avatarEnabled,
  }) => {
    if (!file) return;

    setCreateError('');
    setCreateSubmitting(true);

    const formData = new FormData();
    formData.append('lesson_file', file);
    if (coverFile) formData.append('cover_file', coverFile);
    if (title) formData.append('title', title);
    if (category) formData.append('category', category);
    if (user?.id) formData.append('user_id', user.id);
    if (pauseSec) formData.append('pause_sec', pauseSec);
    if (whiteboardModeAll) formData.append('whiteboard_mode_all', '1');
    formData.append('avatar_enabled', avatarFeatureEnabled && avatarEnabled ? '1' : '0');

    try {
      await createProject(formData);
      setCreateModalOpen(false);
    } catch (createLessonError) {
      setCreateError(createLessonError.message || 'Project upload failed.');
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleAnalyzeAnalytics = useCallback(async ({ auto = false, force = false } = {}) => {
    if (!intelligenceFeatureEnabled) return null;
    if (analyticsEnhancementPending(intelligenceReport)) return null;
    setIntelligenceAnalyzing(true);
    setIntelligenceError('');
    setIntelligenceCopied(false);

    try {
      const payload = await analyzeMyAnalyticsIntelligence(analyticsFilters, { force: Boolean(force) && !auto });
      setIntelligenceReport((currentReport) => analyticsDisplayReportAfterRefresh(currentReport, payload));
      setIntelligenceLoadedFilterKey(analyticsFilterKey);
      return payload;
    } catch (analyzeError) {
      setIntelligenceError(analyzeError.message || 'Analytics analysis failed.');
      return null;
    } finally {
      setIntelligenceAnalyzing(false);
    }
  }, [analyticsFilterKey, analyticsFilters, intelligenceFeatureEnabled, intelligenceReport]);

  const handleCopyIntelligence = async () => {
    const text = analyticsIntelligenceCopyText(intelligenceReport);
    if (!text) return;
    try {
      await copyTextToClipboard(text);
      setIntelligenceCopied(true);
      window.setTimeout(() => setIntelligenceCopied(false), 2200);
    } catch {
      setIntelligenceError('Could not copy analytics suggestions.');
    }
  };

  const seriesMax = useMemo(
    () => Math.max(1, ...stats.series.map((point) => toNumber(point.value, 0))),
    [stats.series],
  );
  const hasChartActivity = stats.series.some((point) => toNumber(point.value, 0) > 0);
  const categoryMax = useMemo(
    () => Math.max(1, ...stats.categoryBreakdown.map((item) => toNumber(item.value, 0))),
    [stats.categoryBreakdown],
  );
  const visibleRecentActivity = recentActivityExpanded
    ? stats.recentActivity
    : stats.recentActivity.slice(0, 3);
  const intelligenceStale = analyticsIntelligenceIsStale(intelligenceReport);
  const intelligenceCompacted = analyticsInputWasCompacted(intelligenceReport);
  const intelligenceEnhancementPending = analyticsEnhancementPending(intelligenceReport);
  const intelligenceRefreshFailed = Boolean(intelligenceReport?.latest_refresh_failed);
  const intelligenceEnhancementFailed = (
    ANALYTICS_FAILED_ENHANCEMENT_STATUSES.has(analyticsEnhancementStatus(intelligenceReport))
    && !analyticsReportHasUsableResult(intelligenceReport)
  ) || intelligenceRefreshFailed;
  const intelligenceRetryOllama = analyticsOllamaFallbackFailed(intelligenceReport);
  const intelligenceRetryCooldown = analyticsRetryOnCooldown(intelligenceReport);
  const intelligenceUpToDate = analyticsUpToDate(intelligenceReport);
  const intelligenceButtonDisabled = intelligenceAnalyzing
    || intelligenceEnhancementPending
    || intelligenceReport?.enabled === false
    || intelligenceRetryCooldown
    || intelligenceUpToDate;
  const intelligenceButtonLabel = intelligenceAnalyzing
    ? 'Analyzing...'
    : intelligenceEnhancementPending
      ? 'Enhancing...'
      : intelligenceRetryCooldown
        ? 'Retry available soon'
        : intelligenceRetryOllama
          ? 'Retry Ollama'
          : intelligenceUpToDate
            ? 'Up to date'
            : intelligenceStale
              ? 'Re-analyze'
              : 'Analyze analytics';
  const showInitialAnalyticsSkeleton = loading && stats.isEmpty && !error;

  return (
    <PageContainer width="wide" gap="md" motion="enter" aria-busy={loading}>
      <PageHeader
        title="Performance Overview"
        titleSize="headline"
        description="Real engagement signals from lesson progress, likes, and comments."
        actions={canCreateLesson && (
          <Button onClick={() => setCreateModalOpen(true)}>
            <Plus size={17} aria-hidden="true" />
            {t('navigation.createLesson')}
          </Button>
        )}
        motion="fade"
      />

      <PageToolbar motion="fade" aria-label="Analytics filters">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {analyticsCategories.length > 0 && (
            <label className="focus-within:ring-focus inline-flex h-10 items-center gap-2 rounded-full border border-[color:var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-secondary)]">
              <Filter size={14} />
              <span className="sr-only">Filter by category</span>
              <Select
                value={categorySlug}
                onChange={(event) => setCategorySlug(event.target.value)}
                size="sm"
                className="min-w-[10rem] rounded-full border-0 bg-[var(--surface-elevated)] px-1 text-xs font-semibold"
                style={{ backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)' }}
              >
                <option value="" style={{ backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)' }}>All categories</option>
                {analyticsCategories.map((category) => (
                  <option
                    key={category.slug}
                    value={category.slug}
                    style={{ backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)' }}
                  >
                    {category.name}
                  </option>
                ))}
              </Select>
            </label>
          )}

          <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-control border border-[color:var(--border-subtle)] bg-[var(--surface-elevated)] p-1">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setRangeKey(option.key)}
                aria-pressed={rangeKey === option.key}
                className={`focus-ring motion-interactive rounded-control px-3 py-2 text-xs font-semibold active:scale-[0.98] ${
                  rangeKey === option.key
                    ? 'bg-[var(--surface-container-highest)] text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-container-high)] hover:text-[var(--text-primary)]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setRefreshNonce((value) => value + 1)}
            disabled={loading}
            className="border border-[color:var(--border-subtle)] bg-[var(--surface-elevated)] text-xs hover:bg-[var(--surface-container-high)] disabled:cursor-wait"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </Button>
        </div>
      </PageToolbar>

      {error && (
        <SurfaceCard variant="danger" padding="sm">
          <p className="text-sm text-[color:var(--feedback-danger-fg)]">{error}</p>
        </SurfaceCard>
      )}

      {showInitialAnalyticsSkeleton ? (
        <AnalyticsDashboardSkeleton intelligenceFeatureEnabled={intelligenceFeatureEnabled} />
      ) : (
        <>
      {!loading && stats.isEmpty && !error && (
        <SurfaceCard padding="md">
          <EmptyState
            icon={Gauge}
            title="No analytics yet"
            description="Publish lessons and collect watch activity to see insights. This dashboard stays empty until real progress, likes, or comments are recorded."
            className="min-h-0 px-0 py-0"
          >
            <div className="grid grid-cols-3 gap-2 text-center text-xs text-[var(--text-secondary)]">
              <div className="rounded-2xl bg-[color:var(--surface-muted)]/35 p-3">
                <p className="font-['Manrope'] text-xl font-bold text-[var(--text-primary)]">{compactNumber(stats.metrics.publishedLessons)}</p>
                <p>Published</p>
              </div>
              <div className="rounded-2xl bg-[color:var(--surface-muted)]/35 p-3">
                <p className="font-['Manrope'] text-xl font-bold text-[var(--text-primary)]">{compactNumber(stats.metrics.draftLessons)}</p>
                <p>Drafts</p>
              </div>
              <div className="rounded-2xl bg-[color:var(--surface-muted)]/35 p-3">
                <p className="font-['Manrope'] text-xl font-bold text-[var(--text-primary)]">0</p>
                <p>Events</p>
              </div>
            </div>
          </EmptyState>
        </SurfaceCard>
      )}

      {canReviewModeration && (
        <SurfaceCard className="flex flex-wrap items-center justify-between gap-4">
          <SurfaceCard.Header className="items-start">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[color:var(--hover-accent-soft)] text-[var(--accent-primary)]">
              <ShieldCheck size={20} />
            </span>
            <div>
              <p className="label-sm">Moderation Review</p>
              <SurfaceCard.Title>
                Staff moderation queue
              </SurfaceCard.Title>
              <SurfaceCard.Description className="mt-1">
                Open review requests now live in the dedicated moderation dashboard.
              </SurfaceCard.Description>
            </div>
          </SurfaceCard.Header>
          <Link
            to="/moderation"
            className="focus-ring motion-interactive inline-flex h-10 items-center justify-center rounded-full bg-[image:var(--accent-gradient)] px-4 text-sm font-bold text-[var(--accent-inverse)] active:scale-[0.98]"
          >
            Open Moderation
          </Link>
        </SurfaceCard>
      )}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={Eye}
          label="Total Views"
          value={compactNumber(stats.metrics.totalViews)}
          trend={stats.metrics.trendViewsPct}
          active={hasActivity}
          hint={`${compactNumber(stats.metrics.uniqueViewers)} unique viewers`}
          emptyHint="No activity yet"
        />
        <KpiCard
          icon={Clock3}
          label="Watch Time"
          value={`${compactNumber(stats.metrics.watchHours)} hrs`}
          trend={stats.metrics.trendWatchPct}
          active={hasActivity}
          hint={stats.meta?.estimated_metrics ? 'Estimated from progress.' : 'Recorded watch time.'}
          emptyHint="No watch time yet"
        />
        <SurfaceCard className="flex min-h-32 items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-400/15 text-indigo-300">
                <CheckCircle2 size={18} />
              </span>
              <TrendBadge value={stats.metrics.trendCompletionPct} />
            </div>
            <p className="mt-4 text-[0.66rem] font-semibold uppercase tracking-[0.13em] text-[var(--text-secondary)]">Completion Rate</p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {hasActivity ? `${percent(stats.metrics.averageProgress)} average progress` : 'No activity yet'}
            </p>
          </div>
          <CompletionRing value={stats.metrics.completionRate} />
        </SurfaceCard>
        <KpiCard
          icon={MessageSquare}
          label="Engagement Events"
          value={compactNumber(stats.metrics.engagementEvents)}
          trend={stats.metrics.trendEngagementPct}
          active={hasActivity}
          hint={`${compactNumber(stats.metrics.likes)} likes / ${compactNumber(stats.metrics.comments)} comments`}
          emptyHint="No engagement yet"
        />
      </section>

      <section className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,0.9fr)]">
        <SurfaceCard className="flex min-h-[24rem] flex-col gap-6">
          <SurfaceCard.Header>
            <div>
              <SurfaceCard.Title>Views over time</SurfaceCard.Title>
              <SurfaceCard.Description className="text-xs">Recorded progress activity by day</SurfaceCard.Description>
            </div>
            <span className="rounded-full bg-[color:var(--surface-muted)]/40 px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
              {rangeKey} days
            </span>
          </SurfaceCard.Header>

          {hasChartActivity ? (
            <div data-testid="analytics-chart-body" className="flex min-h-[17rem] flex-1 flex-col gap-3">
              <div className="relative flex min-h-64 flex-1 items-end gap-2 rounded-2xl bg-[color:var(--surface-container-low)] px-2 pt-8">
                <div className="pointer-events-none absolute inset-x-2 top-1/3 border-t border-dashed border-[color:var(--border-subtle)]" />
                <div className="pointer-events-none absolute inset-x-2 top-2/3 border-t border-dashed border-[color:var(--border-subtle)]" />
                {stats.series.map((point) => {
                  const pointValue = toNumber(point.value, 0);
                  const hasValue = pointValue > 0;
                  const height = Math.max(8, Math.round((pointValue / seriesMax) * 100));
                  return (
                    <div key={`${point.label}-${point.value}`} className="group z-10 flex min-w-0 flex-1 flex-col justify-end gap-2">
                      <div
                        className={`relative rounded-t-xl transition ${
                          hasValue
                            ? 'bg-[var(--accent-primary)] opacity-95 shadow-[0_0_18px_var(--hover-accent-soft)] group-hover:opacity-100'
                            : 'bg-[color:var(--surface-muted)]/45'
                        }`}
                        style={{
                          height: hasValue ? `${height}%` : '0.35rem',
                          minHeight: hasValue ? '2.5rem' : '0.35rem',
                        }}
                      >
                        <span className="absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-[var(--surface-elevated)] px-2 py-1 text-[0.62rem] text-[var(--text-primary)] shadow-soft group-hover:block">
                          {compactNumber(point.value)}
                        </span>
                      </div>
                      <span className="truncate text-center text-[0.62rem] font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">{point.label}</span>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>0</span>
                <span>{compactNumber(seriesMax)} views</span>
              </div>
            </div>
          ) : (
            <EmptyPanel title="No recorded activity" message="No recorded activity in this range." className="min-h-[17rem] flex-1" />
          )}
        </SurfaceCard>

        <SurfaceCard className="flex min-h-[24rem] flex-col gap-6 xl:max-h-[34rem]">
          <SurfaceCard.Header layout="stack">
            <SurfaceCard.Title>Category Breakdown</SurfaceCard.Title>
            <SurfaceCard.Description className="text-xs">Engagement by owned lesson category</SurfaceCard.Description>
          </SurfaceCard.Header>
          {stats.categoryBreakdown.length > 0 ? (
            <div data-testid="analytics-category-list" tabIndex={0} className="focus-ring min-h-0 flex-1 space-y-4 overflow-y-auto rounded-control pe-1">
              {stats.categoryBreakdown.length <= 6 && (
                <CategoryDonut categories={stats.categoryBreakdown} />
              )}
              {stats.categoryBreakdown.map((category, index) => {
                const width = Math.max(6, Math.round((category.value / categoryMax) * 100));
                const color = DONUT_COLORS[index % DONUT_COLORS.length];
                return (
                  <article key={category.id} data-testid="analytics-category-row" className="space-y-2">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <p className="line-clamp-1 font-semibold text-[var(--text-primary)]">{category.name}</p>
                      <p className="text-xs font-semibold text-[var(--accent-primary)]">{compactNumber(category.value)}</p>
                    </div>
                    <div className="h-2.5 rounded-full bg-[color:var(--surface-muted)]">
                      <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
                    </div>
                    <p className="text-[0.68rem] text-[var(--text-secondary)]">
                      {compactNumber(category.views)} views / {compactNumber(category.engagement)} events / {compactNumber(category.lessonCount)} lessons
                    </p>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyPanel title="No category activity" message="Category breakdown will appear once lessons collect activity." icon={Filter} className="min-h-[17rem] flex-1" />
          )}
        </SurfaceCard>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <SurfaceCard className="space-y-6">
          <SurfaceCard.Header layout="stack">
            <SurfaceCard.Title>Top Lessons</SurfaceCard.Title>
            <SurfaceCard.Description className="text-xs">Ranked by recorded lesson activity</SurfaceCard.Description>
          </SurfaceCard.Header>

          {stats.topLessons.length > 0 ? (
            <div className="space-y-3">
              {stats.topLessons.slice(0, 6).map((lesson, index) => (
                <article key={`top-${lesson.id}`} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3 rounded-2xl bg-[color:var(--surface-muted)]/30 p-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-elevated)] text-sm font-bold text-[var(--accent-primary)]">
                    {index + 1}
                  </span>
                  <div className="min-w-0 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <p className="line-clamp-2 text-sm font-semibold text-[var(--text-primary)]">{lesson.title}</p>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[0.68rem] font-semibold ${
                        lesson.progressPct > 0
                          ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                          : 'bg-[color:var(--surface-muted)] text-[var(--text-secondary)]'
                      }`}>
                        {lesson.progressPct > 0 ? `${percent(lesson.progressPct)} progress` : 'No progress yet'}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[color:var(--surface-muted)]">
                      <div className="h-full rounded-full bg-[image:var(--accent-gradient)]" style={{ width: percent(lesson.progressPct) }} />
                    </div>
                    <p className="text-[0.68rem] text-[var(--text-secondary)]">
                      {compactNumber(lesson.views)} views / {compactNumber(lesson.engagementEvents)} events / {compactNumber(lesson.likes)} likes / {compactNumber(lesson.comments)} comments
                      {lesson.completionPct > 0 ? ` / ${percent(lesson.completionPct)} completed` : ''}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyPanel title="No top lessons yet" message="Top lessons will appear after viewers start lessons in this range." icon={Eye} />
          )}
        </SurfaceCard>

        <SurfaceCard data-testid="analytics-recent-activity-card" className="flex max-h-[34rem] flex-col gap-6 overflow-hidden">
          <SurfaceCard.Header>
            <div>
              <SurfaceCard.Title>Recent Activity</SurfaceCard.Title>
              <SurfaceCard.Description className="text-xs">Aggregate activity only. Viewer identities are not shown.</SurfaceCard.Description>
            </div>
            {stats.recentActivity.length > 3 && (
              <button
                type="button"
                onClick={() => setRecentActivityExpanded((value) => !value)}
                className="focus-ring motion-interactive shrink-0 rounded-full border border-[color:var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-container-high)]"
              >
                {recentActivityExpanded ? 'Show less' : `Show ${stats.recentActivity.length - 3} more`}
              </button>
            )}
          </SurfaceCard.Header>
          {stats.recentActivity.length > 0 ? (
            <div data-testid="analytics-recent-activity-list" className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              {visibleRecentActivity.map((activity) => (
                <article key={activity.id} data-testid="analytics-recent-activity-row" className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3">
                  <span className="mt-1.5 h-3 w-3 rounded-full bg-[var(--accent-primary)] shadow-[0_0_0_4px_var(--hover-accent-soft)]" />
                  <div className="min-w-0 rounded-2xl bg-[color:var(--surface-muted)]/30 p-4">
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <p className="line-clamp-1 min-w-0 text-sm font-semibold text-[var(--text-primary)]">{activity.title}</p>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-1 text-[0.62rem] font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
                          {activity.label}
                        </span>
                        <span className="text-[0.68rem] text-[var(--text-secondary)]">{activity.timeLabel}</span>
                      </div>
                    </div>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{activity.description}</p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyPanel title="No recent activity yet" message="Activity will appear here after viewers like, comment, or make progress on your lessons." icon={Clock3} className="min-h-[17rem] flex-1" />
          )}
        </SurfaceCard>
      </section>

      <SurfaceCard as="section" variant="elevated" padding="none" className="overflow-hidden">
        <SurfaceCard.Header layout="stack" className="border-b border-[var(--border-subtle)] px-5 py-4 sm:px-8 sm:py-6">
          <SurfaceCard.Title>Recent Lessons</SurfaceCard.Title>
          <SurfaceCard.Description className="mt-1 text-xs">Creator-scoped lesson activity</SurfaceCard.Description>
        </SurfaceCard.Header>

        <div tabIndex={0} className="focus-ring rounded-control overflow-x-auto">
          <table className="min-w-full text-left">
            <thead>
              <tr className="text-[0.62rem] uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-semibold sm:px-8">Lesson Name</th>
                <th className="px-5 py-3 font-semibold sm:px-8">Views</th>
                <th className="px-5 py-3 font-semibold sm:px-8">Progress</th>
                <th className="px-5 py-3 font-semibold sm:px-8">Engagement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--border-subtle)]">
              {stats.recentLessons.length > 0 ? (
                stats.recentLessons.map((lesson) => (
                  <tr key={`recent-${lesson.id}`} className="hover:bg-[color:var(--surface-muted)]/40">
                    <td className="px-5 py-4 sm:px-8">
                      <p className="text-sm font-semibold text-[var(--text-primary)]">{lesson.title}</p>
                      <p className="mt-1 text-[0.68rem] text-[var(--text-secondary)]">{formatDate(lesson.publishedAt)}</p>
                    </td>
                    <td className="px-5 py-4 text-sm text-[var(--text-primary)] sm:px-8">{compactNumber(lesson.views)}</td>
                    <td className="px-5 py-4 sm:px-8">
                      {lesson.progressPct > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-14 rounded-full bg-[color:var(--surface-muted)]">
                            <div className="h-full rounded-full bg-emerald-400" style={{ width: percent(lesson.progressPct) }} />
                          </div>
                          <span className="text-xs font-medium text-[var(--text-primary)]">{percent(lesson.progressPct)}</span>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--text-secondary)]">No progress yet</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-sm text-[var(--text-primary)] sm:px-8">
                      {compactNumber(lesson.engagementEvents)}
                      <p className="mt-1 text-[0.68rem] text-[var(--text-secondary)]">
                        {compactNumber(lesson.likes)} likes / {compactNumber(lesson.comments)} comments
                      </p>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="px-5 py-6 sm:px-8">
                    <EmptyState
                      as="div"
                      compact
                      icon={Eye}
                      title="No recent lesson activity"
                      titleAs="h3"
                      description="Recent lesson activity will appear after viewers interact with your lessons."
                      className="min-h-0 px-3 py-4"
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>

      {intelligenceFeatureEnabled && (
      <SurfaceCard padding="md" className="space-y-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[color:var(--hover-accent-soft)] text-[var(--accent-primary)]">
              <Sparkles size={20} />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SurfaceCard.Title as="p" className="text-2xl font-extrabold">Smart Insights</SurfaceCard.Title>
                <ProviderLabel report={intelligenceReport} />
                <AnalyticsEnhancementLabel report={intelligenceReport} />
                <IntelligenceLanguageLabel report={intelligenceReport} />
                {intelligenceStale && (
                  <span className="inline-flex items-center rounded-full bg-[var(--status-warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-warning-fg)]">
                    Stale
                  </span>
                )}
              </div>
              <SurfaceCard.Description className="mt-2 max-w-3xl">
                Suggestions are advisory. They do not change your lessons until you edit them.
              </SurfaceCard.Description>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {intelligenceReport?.status === 'done' && (
              <button
                type="button"
                onClick={handleCopyIntelligence}
                className="focus-ring motion-interactive inline-flex h-10 items-center gap-2 rounded-full border border-[color:var(--border-subtle)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-container-high)]"
              >
                <Copy size={14} />
                {intelligenceCopied ? 'Copied' : 'Copy'}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleAnalyzeAnalytics({ force: intelligenceStale })}
              disabled={intelligenceButtonDisabled}
              className="focus-ring motion-interactive inline-flex h-10 items-center gap-2 rounded-full bg-[image:var(--accent-gradient)] px-4 text-xs font-bold text-[var(--accent-inverse)] active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            >
              <RefreshCw size={14} className={(intelligenceAnalyzing || intelligenceEnhancementPending) ? 'animate-spin' : ''} />
              {intelligenceButtonLabel}
            </button>
          </div>
        </div>

        {intelligenceError && (
          <div className="flex items-start gap-2 rounded-2xl bg-[color:var(--feedback-danger-bg)] p-3 text-sm text-[color:var(--feedback-danger-fg)]">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>{intelligenceError}</span>
          </div>
        )}
        {intelligenceEnhancementFailed && (
          <div className="flex items-start gap-2 rounded-2xl bg-[var(--status-warning-bg)] p-3 text-sm text-[var(--status-warning-fg)]">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              {intelligenceRefreshFailed
                ? 'Latest refresh failed; previous insight kept.'
                : (
                  <>
                    {intelligenceRetryOllama ? 'Heuristic fallback shown. Retry Ollama when available. ' : ''}
                    {intelligenceReport?.enhancement_last_failure_reason || intelligenceReport?.enhancement_error_safe || 'Ollama enhancement failed; heuristic analysis kept.'}
                  </>
                )}
            </span>
          </div>
        )}

        {intelligenceLoading && !intelligenceReport ? (
          <div role="status" aria-live="polite" aria-label="Loading latest analytics report" className="rounded-2xl bg-[color:var(--surface-muted)]/25 p-5">
            <span className="sr-only">Loading latest report...</span>
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="space-y-3">
                <Skeleton className="h-4 w-36" rounded="full" />
                <Skeleton.Text lines={4} />
              </div>
              <Skeleton className="h-28 w-full" rounded="lg" />
            </div>
          </div>
        ) : intelligenceReport?.status === 'done' ? (
          <div className="space-y-6">
            {(intelligenceStale || intelligenceCompacted) && (
              <div className="rounded-2xl bg-[color:var(--surface-muted)]/25 p-3 text-sm text-[var(--text-secondary)]">
                {intelligenceStale && (
                  <p className="font-semibold text-[var(--status-warning-fg)]">This analytics report is out of date for the selected filters.</p>
                )}
                {intelligenceCompacted && (
                  <p className={intelligenceStale ? 'mt-1' : ''}>Large analytics dataset summarized before analysis.</p>
                )}
              </div>
            )}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="rounded-xl border border-[color:color-mix(in_srgb,var(--accent-primary),transparent_72%)] bg-[color:var(--hover-accent-soft)] p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Gauge size={17} className="text-[var(--accent-primary)]" />
                  <p className="text-sm font-bold text-[var(--text-primary)]">Smart insight</p>
                  <RiskBadge
                    level={intelligenceReport.risk_level}
                    outputLanguage={intelligenceReport.output_language}
                  />
                </div>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-primary)]">
                  {humanizeAnalyticsSignal(intelligenceReport.summary)}
                </p>
                <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  Based on aggregate creator analytics for the selected range.
                  {intelligenceReport.last_analyzed_at ? ` Last analyzed ${formatActivityTimestamp(intelligenceReport.last_analyzed_at)}.` : ''}
                </p>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-xl bg-[color:var(--surface-muted)]/25 p-5">
                <div>
                  <p className="label-sm">Health</p>
                  <p className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                    {analyticsActionLabel(analyticsPriorityItems(intelligenceReport)[0])}
                  </p>
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">Priority signal</p>
                </div>
                <HealthScoreRing value={intelligenceReport.health_score} />
              </div>
            </div>

            <PriorityFixList report={intelligenceReport} />

            <div className="grid gap-4 lg:grid-cols-2">
              <IntelligenceList
                title="Evidence"
                items={intelligenceReport.insights}
                emptyText="Evidence appears after lessons collect activity."
                icon={Lightbulb}
              />
              <IntelligenceList
                title="More recommendations"
                items={intelligenceReport.recommendations}
                emptyText="No additional recommendations yet."
                icon={CheckCircle2}
              />
              <IntelligenceList
                title="Lesson actions"
                items={intelligenceReport.lesson_actions}
                emptyText="Lesson-specific actions appear after lessons collect activity."
                icon={Eye}
              />
              <IntelligenceList
                title="Category patterns"
                items={intelligenceReport.category_actions}
                emptyText="Category patterns appear when category signals differ."
                icon={Filter}
              />
            </div>

            {(Array.isArray(intelligenceReport.limitations) && intelligenceReport.limitations.length > 0) && (
              <CollapsibleAnalyticsSection
                title="Limitations"
                count={intelligenceReport.limitations.length}
                icon={AlertTriangle}
              >
                <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {intelligenceReport.limitations.slice(0, 4).map((item, index) => (
                    <li key={`analytics-limitation-${index}`}>{String(item)}</li>
                  ))}
                </ul>
              </CollapsibleAnalyticsSection>
            )}
          </div>
        ) : intelligenceReport?.status === 'disabled' || intelligenceReport?.enabled === false ? (
          <div className="rounded-2xl bg-[color:var(--surface-muted)]/25 p-5 text-sm text-[var(--text-secondary)]">
            Analytics Intelligence is disabled for this environment.
          </div>
        ) : (
          <div className="rounded-2xl bg-[color:var(--surface-muted)]/25 p-5">
            <p className="text-sm text-[var(--text-secondary)]">{stats.insight}</p>
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              Smart insights are being prepared automatically when creator analytics change.
            </p>
          </div>
        )}
      </SurfaceCard>
      )}

      <SurfaceCard className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--status-info-bg)] text-[var(--status-info-fg)]">
            <Users size={18} />
          </span>
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {compactNumber(stats.metrics.publishedLessons)} published lessons
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {compactNumber(stats.metrics.draftLessons)} drafts in this creator scope
            </p>
          </div>
        </div>
        {loading && (
          <p className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            <RefreshCw size={14} className="animate-spin" />
            Loading analytics...
          </p>
        )}
      </SurfaceCard>
        </>
      )}

      <CreateLessonModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        categories={categories}
        submitting={createSubmitting}
        submitError={createError}
        onSubmit={handleCreateLesson}
      />
    </PageContainer>
  );
}
