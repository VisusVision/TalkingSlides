import os
import re
import sys
import json
import uuid
from pathlib import Path

import django
import pytest
REPO_ROOT = Path(__file__).resolve().parents[2]
API_ROOT = REPO_ROOT / "services" / "api"
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.contrib.auth.models import User
from django.contrib.sessions.middleware import SessionMiddleware
from django.test.utils import override_settings
from rest_framework.test import force_authenticate
from tests.integration.studio_contract_client import StudioContractRequestFactory as APIRequestFactory  # noqa: E402

from core import views  # noqa: E402
from core.avatar_runtime_settings import default_avatar_runtime_settings, normalize_safe_avatar_motion_preset  # noqa: E402
from core.models import AvatarOverlayPreference, AvatarRenderJob, Job, Project, TranscriptPage, UserProfile  # noqa: E402
from tests.integration.schema_skip import skip_if_column_missing  # noqa: E402

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _enable_avatar_for_enabled_path_tests(settings):
    settings.ENABLE_AVATAR = True


def _with_session(request):
    middleware = SessionMiddleware(lambda req: None)
    middleware.process_request(request)
    request.session.save()
    return request


def _frontend_source(*parts):
    return (REPO_ROOT / "services" / "frontend" / "src" / Path(*parts)).read_text(encoding="utf-8")


def _create_avatar_playback_fixture(tmp_path, *, restored=False, pending=True):
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"avatar_playback_{suffix}", password="pass")
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_enabled=True,
        avatar_consent_confirmed=True,
        avatar_source_valid=True,
        avatar_image_processed=f"{suffix}/avatar.png",
    )
    lesson = Project.objects.create(
        title=f"Progressive Avatar {suffix}",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
        avatar_processing_status="ready",
        avatar_visible=True,
    )
    project_dir = tmp_path / str(lesson.id)
    avatar_dir = project_dir / "avatar"
    avatar_dir.mkdir(parents=True)
    (project_dir / f"{lesson.id}.mp4").write_bytes(b"video")
    fast_rel = f"{lesson.id}/avatar/avatar_track_fast.mp4"
    restored_rel = f"{lesson.id}/avatar/avatar_track_restored.mp4"
    (tmp_path / fast_rel).write_bytes(b"fast-avatar")
    if restored:
        (tmp_path / restored_rel).write_bytes(b"restored-avatar")
    preferred_rel = restored_rel if restored else fast_rel
    lesson.avatar_output_path = preferred_rel
    lesson.save(update_fields=["avatar_output_path"])
    job = Job.objects.create(
        project=lesson,
        job_type="video_export",
        status="done",
        progress=100,
        result_url=f"{lesson.id}/{lesson.id}.mp4",
    )
    sidecar = {
        "protection_mode": "public",
        "avatar": {
            "track_rel_path": preferred_rel,
            "track_fast_rel_path": fast_rel,
            "track_restored_rel_path": restored_rel if restored else "",
            "quality": "restored" if restored else "fast",
            "enhanced_available": restored,
            "enhanced_pending": pending,
            "version": "restored-v1" if restored else "fast-v1",
            "updated_at": "2026-05-16T00:00:00+00:00",
            "segments": [],
        },
    }
    (project_dir / "playback_assets.json").write_text(json.dumps(sidecar), encoding="utf-8")
    return lesson, job, fast_rel, restored_rel


def test_frontend_video_stage_uses_separate_avatar_overlay_layer():
    source = _frontend_source("components", "player", "VideoStage.jsx")

    assert "import AvatarOverlayLayer" in source
    assert "<AvatarOverlayLayer" in source
    assert "src={lesson.stream_url}" in source
    assert "src={avatarStreamUrl}" in source
    assert source.count("<video") == 1


def test_frontend_video_stage_fullscreen_targets_player_shell():
    source = _frontend_source("components", "player", "VideoStage.jsx")

    assert "data-testid=\"player-fullscreen-shell\"" in source
    assert "playerShellRef.current" in source
    assert "target.requestFullscreen?.()" in source
    assert "activeVideoRef.current.requestFullscreen" not in source
    assert "controlsList=\"nodownload nofullscreen noplaybackrate noremoteplayback\"" in source
    assert "visus-shell-video::-webkit-media-controls-fullscreen-button" in source
    assert "data-testid=\"player-shell-fullscreen\"" in source
    assert "<WatermarkOverlay lesson={watermarkLesson} captionsActive={Boolean(selectedTrack)} />" in source
    assert source.index("data-testid=\"player-fullscreen-shell\"") < source.index("<AvatarOverlayLayer")


def test_frontend_hls_player_uses_separate_avatar_overlay_layer():
    source = _frontend_source("components", "player", "HlsPlayer.jsx")

    assert "import AvatarOverlayLayer" in source
    assert "<AvatarOverlayLayer" in source
    assert "hls.loadSource(sourceUrl)" in source
    assert "src={avatarStreamUrl}" in source
    assert source.count("<video") == 1


def test_frontend_hls_player_fullscreen_targets_player_shell():
    source = _frontend_source("components", "player", "HlsPlayer.jsx")

    assert "data-testid=\"player-fullscreen-shell\"" in source
    assert "playerShellRef.current" in source
    assert "target.requestFullscreen?.()" in source
    assert "activeVideoRef.current.requestFullscreen" not in source
    assert "controlsList=\"nodownload nofullscreen noplaybackrate noremoteplayback\"" in source
    assert "visus-shell-video::-webkit-media-controls-fullscreen-button" in source
    assert "data-testid=\"player-shell-fullscreen\"" in source
    assert "<WatermarkOverlay lesson={watermarkLesson} captionsActive={Boolean(selectedTrack)} />" in source
    assert source.index("data-testid=\"player-fullscreen-shell\"") < source.index("<AvatarOverlayLayer")


def test_frontend_caption_layer_stays_above_avatar_overlay_and_theater():
    layer_source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")
    video_stage_source = _frontend_source("components", "player", "VideoStage.jsx")
    hls_source = _frontend_source("components", "player", "HlsPlayer.jsx")

    assert "baseVideo: 0" in layer_source
    assert "watermark: 20" in layer_source
    assert "avatar: 25" in layer_source
    assert "avatarTheater: 30" in layer_source
    assert "avatarControls: 40" in layer_source
    assert "videoControls: 50" in layer_source
    assert "captions: 60" in layer_source
    assert "data-testid=\"player-caption-layer\"" in video_stage_source
    assert "style={{ zIndex: AVATAR_OVERLAY_Z_INDEX.captions }}" in video_stage_source
    assert "data-testid=\"player-caption-layer\"" in hls_source
    assert "style={{ zIndex: AVATAR_OVERLAY_Z_INDEX.captions }}" in hls_source
    assert "selectedTextTrack.mode = 'hidden'" in video_stage_source
    assert "selectedTextTrack.mode = 'hidden'" in hls_source


def test_frontend_avatar_controls_are_hidden_by_default():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "data-testid=\"avatar-overlay-controls\"" in source
    assert "data-controls-visible={controlsVisible || dragging || resizing ? 'true' : 'false'}" in source
    assert "visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'" in source
    assert "'focus-ring inline-flex h-8 w-8 items-center justify-center rounded-full'" in source
    assert "interactive ? 'pointer-events-auto' : 'pointer-events-none'" in source
    assert "tabIndex={interactive ? undefined : -1}" in source
    assert "transition-opacity duration-200 ease-out" in source
    assert "theaterOpen || controlsVisible" not in source


def test_frontend_avatar_controls_appear_on_hover_focus_and_tap():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "onPointerEnter={handleFramePointerEnter}" in source
    assert "onPointerDown={handleFramePointerDown}" in source
    assert "onFocus={handleFrameFocus}" in source
    assert "showControls({ autoHide: event.pointerType !== 'mouse' })" in source
    assert "window.setTimeout" in source
    assert "2600" in source


def test_frontend_avatar_overlay_hide_show_persists_locally():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "storageKey(lessonId, 'visible')" in source
    assert "setAvatarVisible(true)" in source
    assert "setAvatarVisible(false)" in source
    assert "Show avatar" in source
    assert "Hide avatar" in source


def test_frontend_hidden_avatar_renders_compact_show_control():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "title=\"Show avatar\"" in source
    assert "aria-label=\"Show avatar\"" in source
    assert "right-3 top-3" in source
    assert "pointer-events-auto inline-flex items-center gap-2 rounded-full" in source


def test_frontend_avatar_drag_position_is_clamped():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "export function clampAvatarPlacement" in source
    assert "Math.max(0, 1 - width)" in source
    assert "window.addEventListener('pointermove'" in source
    assert "function isInteractiveAvatarTarget(target)" in source
    assert "button" in source
    assert "'[data-avatar-control=\"true\"]'" in source
    assert "'[data-avatar-no-drag=\"true\"]'" in source
    assert "handleFramePointerDown" in source
    assert "if (isInteractiveAvatarTarget(event.target)) return;" in source
    assert "handleDragPointerDown(event)" in source
    assert "data-testid=\"avatar-drag-handle\"" not in source
    assert "writeStoredPlacement(lessonId, clamped)" in source


def test_frontend_avatar_reset_restores_default_position():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "Reset avatar position" in source
    assert "setCurrentPlacement(clampAvatarPlacement(authoredPlacement, bounds))" in source
    assert "clearStoredPlacement(lessonId)" in source


def test_frontend_avatar_theater_does_not_persist_and_keeps_caption_contract():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "data-testid=\"avatar-theater-overlay\"" in source
    assert "pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center" in source
    assert "style={{ bottom: videoControlSafeBottomCss(), zIndex: AVATAR_OVERLAY_Z_INDEX.avatarTheater }}" in source
    assert "data-avatar-theater-frame=\"true\"" in source
    assert "fixed inset-0" not in source
    assert "setTheaterOpen(false)" in source
    assert "avatarTheater: 30" in source
    assert "videoControls: 50" in source
    assert "captions: 60" in source
    assert "storageKey(lessonId, 'theater')" not in source


def test_frontend_avatar_theater_is_transparent_resizable_overlay():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "const THEATER_SCALE_DEFAULT = 1;" in source
    assert "const THEATER_SCALE_MIN = 0.32;" in source
    assert "const THEATER_SCALE_MAX = 1.35;" in source
    assert "const MANUAL_WIDTH_MIN = 0.20;" in source
    assert "const MANUAL_WIDTH_MAX = 0.98;" in source
    assert "const THEATER_ACTIVE_WIDTH_RATIO = 0.70;" in source
    assert "const VIDEO_CONTROL_SAFE_BOTTOM = 56;" in source
    assert "function videoControlSafeBottomCss()" in source
    assert "export function getSafeContainerRect(containerRect)" in source
    assert "export function clampAvatarRectToSafeArea(rect, safeRect)" in source
    assert "export function clampAvatarPlacementToSafeArea(placement, bounds = null)" in source
    assert "const THEATER_BASE_WIDTH_VW = 98;" in source
    assert "const THEATER_BASE_WIDTH_PX = 1800;" in source
    assert "const THEATER_MAX_HEIGHT_VH = 98;" in source
    assert "const THEATER_OBJECT_POSITION = '50% 45%';" in source
    assert "const theaterFrameClass = [" in source
    assert "'pointer-events-none relative flex aspect-video items-center justify-center overflow-hidden'" in source
    assert "'rounded-xl border border-white/30 bg-white/5 shadow-2xl ring-1 ring-black/30'" in source
    assert "'transition-all duration-200 ease-out'" in source
    assert "const theaterForegroundFrameClass = 'flex h-full w-full items-center justify-center overflow-hidden rounded-xl';" in source
    assert "const theaterForegroundClass = 'h-full w-full bg-transparent object-cover';" in source
    assert "function theaterPlacementStyle(scale)" in source
    assert "aspectRatio: '16 / 9'" in source
    assert "height: `min(${(THEATER_BASE_WIDTH_VW * clampedScale).toFixed(1)}%" in source
    assert "maxHeight: '100%'" in source
    assert "storageKey(lessonId, 'theater-scale')" in source
    assert "data-testid=\"avatar-overlay-video\"" in source
    assert "data-avatar-video-mode={theater ? 'theater' : 'pip'}" in source
    assert "theater ? theaterForegroundClass : 'h-full w-full bg-black object-cover'" in source
    assert "style={theater ? { objectPosition: THEATER_OBJECT_POSITION } : undefined}" in source
    assert "data-avatar-theater-foreground-frame=\"true\"" in source
    assert "style={theaterPlacementStyle(theaterScale)}" in source
    assert "className={theaterFrameClass}" in source
    assert "className={theaterForegroundFrameClass}" in source
    assert "data-testid=\"avatar-resize-grip\"" in source
    assert "data-avatar-resize-grip=\"true\"" in source
    assert "data-avatar-resize-bottom-offset" not in source
    assert "bottomOffset" not in source
    assert "MoveDiagonal" in source
    assert "MoveDiagonal2" not in source
    assert "data-avatar-resize-icon=\"sw-ne\"" in source
    assert "data-avatar-resize-direction=\"top-right-bottom-left\"" in source
    assert "data-avatar-player-control-pass-through=\"true\"" in source
    assert "data-avatar-video-control-safe-bottom={videoControlSafeBottomCss()}" in source
    assert "data-avatar-body-surface=\"true\"" in source
    assert "className=\"absolute inset-0 pointer-events-auto\"" in source
    assert "data-avatar-player-control-pass-through-bottom" not in source
    assert "PLAYER_CONTROL_PASS_THROUGH_BOTTOM" not in source
    assert "theaterButtonActive ? PLAYER_CONTROL_PASS_THROUGH_BOTTOM : '0px'" not in source
    assert "data-avatar-theater-active={theater ? 'true' : 'false'}" in source
    assert "aria-pressed={theater ? 'true' : 'false'}" in source
    assert "isAvatarEffectivelyLarge(currentPlacement, theaterOpen)" in source
    assert "Resize avatar theater" in source
    assert "handleResizePointerDown" in source
    assert "Capture the rendered theater rectangle first; resize gestures then use only manual bounds." in source
    assert "manualMaxWidthForBounds(bounds) * bounds.width" in source
    assert "safeRect.height / (rectWidth * HEIGHT_RATIO)" in source
    assert "setCurrentPlacement((previousPlacement) =>" in source
    assert "FLOATING_WIDTH_MAX" not in source
    assert "resizeState.mode === 'theater'" not in source
    assert "writeStoredTheaterScale(lessonId, nextScale)" not in source
    assert "clearStoredTheaterScale(lessonId)" in source
    assert "setTheaterScale(THEATER_SCALE_DEFAULT)" in source
    assert "Make avatar smaller" not in source
    assert "Make avatar larger" not in source
    assert "Reset avatar theater" in source
    assert source.count("'Reset avatar theater'") == 1
    assert "onTheaterReset={handleTheaterReset}" in source
    assert "onTheaterSizeReset" not in source
    assert "avatar-theater-background-video" not in source
    assert "backgroundAvatarVideoRef" not in source
    assert "theater-background" not in source
    assert "radial-gradient" not in source
    assert "blur-xl" not in source
    assert "scale-110" not in source
    assert "object-[50%_32%]" not in source


def test_frontend_watch_exposes_single_focus_mode_for_study_layout():
    source = _frontend_source("pages", "Watch.jsx")

    assert "Focus Mode" in source
    assert source.count("Focus Mode") == 1
    assert "focusModeKey" in source
    assert "Study Mode" not in source
    assert "handleStudyModeToggle" not in source
    assert "setStudyMode" not in source
    assert "lg:grid-cols-[minmax(0,1fr)_minmax(15rem,20rem)]" in source
    assert "mode=\"study-panel\"" in source
    assert "data-testid=\"study-mode-panel\"" in source
    assert "data-testid=\"study-mode-notes\"" in source
    assert "avatarOverlayMode={!avatarFeatureEnabled || focusMode ? 'disabled' : 'floating'}" in source


def test_frontend_studio_hides_advanced_avatar_runtime_and_placement_controls():
    source = _frontend_source("pages", "Studio.jsx")

    assert "Motion style" not in source
    assert "Restoration" not in source
    assert "LivePortrait" not in source
    assert "Save avatar settings" not in source
    assert "Save placement" not in source
    assert "avatarPlacement" not in source
    assert "const [avatarRuntimeSettings" not in source
    assert "setAvatarRuntimeSettings" not in source


def test_frontend_studio_keeps_avatar_only_rerender_button():
    source = _frontend_source("pages", "Studio.jsx")

    assert "rerenderProjectAvatar" in source
    assert "handleAvatarOnlyRerender" in source
    translations = _frontend_source("i18n", "translations.js")
    assert "studio.rerenderAvatarOnly" in source
    assert "Rerender avatar only" in translations


def test_frontend_secure_playback_path_keeps_hls_and_heartbeat():
    watch_source = _frontend_source("pages", "Watch.jsx")
    hls_source = _frontend_source("components", "player", "HlsPlayer.jsx")

    assert "usePlaybackHeartbeat" in watch_source
    assert "PLAYER_MODES.SECURE_HLS" in watch_source
    assert "<HlsPlayer" in watch_source
    assert "import Hls from 'hls.js'" in hls_source
    assert "hls.loadSource(sourceUrl)" in hls_source
    hls_constructor = re.search(r"new\s+Hls\s*\(\s*\{(?P<options>.*?)\}\s*\)", hls_source, re.DOTALL)
    assert hls_constructor is not None
    assert re.search(r"\benableWorker\s*:\s*true\b", hls_constructor.group("options"))
    assert "avatarOverlayMode = 'floating'" in hls_source
    assert "avatarOverlay?.enabled && avatarStreamUrl" in hls_source


def test_frontend_no_avatar_lesson_does_not_render_overlay_layer():
    source = _frontend_source("components", "player", "AvatarOverlayLayer.jsx")

    assert "if (!enabled || !src) return null;" in source


def test_avatar_overlay_preference_persists_per_user_and_lesson():
    skip_if_column_missing("core_project", "avatar_enabled_override")

    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"owner_{suffix}", password="pass")
    student = User.objects.create_user(username=f"student_{suffix}", password="pass")
    lesson = Project.objects.create(
        title="With Avatar",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
    )
    Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100)

    factory = APIRequestFactory()
    request = factory.put(
        f"/api/v1/projects/{lesson.id}/avatar-overlay/",
        {
            "anchor": "custom",
            "x_percent": 61.5,
            "y_percent": 14.0,
            "width_percent": 27.0,
            "visible": True,
            "pinned": False,
        },
        format="json",
    )
    force_authenticate(request, user=student)
    response = views.AvatarOverlayPreferenceView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert float(response.data["x_percent"]) == 61.5
    assert response.data["anchor"] == "custom"

    get_request = factory.get(f"/api/v1/projects/{lesson.id}/avatar-overlay/")
    force_authenticate(get_request, user=student)
    get_response = views.AvatarOverlayPreferenceView.as_view()(get_request, project_id=lesson.id)

    assert get_response.status_code == 200
    assert float(get_response.data["width_percent"]) == 27.0
    assert get_response.data["pinned"] is False


def test_avatar_overlay_default_placement_is_top_right_medium():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"default_place_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(
        title="Default Placement",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
    )
    Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url="default.mp4")

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/catalog/{lesson.id}/"))
    with override_settings(LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.CatalogDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    placement = response.data["avatar_overlay"]["placement"]
    assert placement["position"] == "top-right"
    assert placement["size"] == "medium"
    assert placement["x"] == 0.72
    assert placement["y"] == 0.08
    assert placement["width"] == 0.24


def test_avatar_profile_layout_defaults_save_and_invalid_values_fall_back_safely():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"profile_layout_{suffix}", password="pass")
    profile = UserProfile.objects.create(user=teacher, role="teacher")

    factory = APIRequestFactory()
    request = factory.patch(
        f"/api/v1/users/{teacher.id}/avatar/",
        {
            "avatar_overlay_default_position": "bottom-left",
            "avatar_overlay_size": "large",
            "avatar_overlay_visible": False,
        },
        format="json",
    )
    force_authenticate(request, user=teacher)

    response = views.AvatarProfileView.as_view()(request, user_id=teacher.id)

    assert response.status_code == 200
    profile.refresh_from_db()
    assert profile.avatar_overlay_default_position == "bottom-left"
    assert profile.avatar_overlay_size == "large"
    assert profile.avatar_overlay_visible is False
    assert response.data["profile"]["avatar_overlay_default_position"] == "bottom-left"
    assert response.data["profile"]["avatar_overlay_size"] == "large"
    assert response.data["profile"]["avatar_overlay_visible"] is False

    invalid_request = factory.patch(
        f"/api/v1/users/{teacher.id}/avatar/",
        {
            "avatar_overlay_default_position": "center",
            "avatar_overlay_size": "giant",
            "avatar_overlay_visible": "maybe",
        },
        format="json",
    )
    force_authenticate(invalid_request, user=teacher)

    invalid_response = views.AvatarProfileView.as_view()(invalid_request, user_id=teacher.id)

    assert invalid_response.status_code == 200
    profile.refresh_from_db()
    assert profile.avatar_overlay_default_position == "bottom-left"
    assert profile.avatar_overlay_size == "large"
    assert profile.avatar_overlay_visible is False
    assert not Job.objects.filter(project__user=teacher, job_type__icontains="avatar").exists()


def test_avatar_overlay_placement_saves_and_returns_normalized_payload():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"place_owner_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Placed Avatar", user=teacher, status="ready")
    Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url="placed.mp4")

    factory = APIRequestFactory()
    request = factory.put(
        f"/api/v1/projects/{lesson.id}/avatar-overlay/",
        {"avatar_placement": {"position": "bottom-left", "size": "large"}},
        format="json",
    )
    force_authenticate(request, user=teacher)
    response = views.AvatarOverlayPreferenceView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    placement = response.data["avatar_placement"]
    assert placement["position"] == "bottom-left"
    assert placement["size"] == "large"
    assert placement["width"] == 0.3
    assert placement["x"] == 0.04
    assert placement["y"] == pytest.approx(0.7513)


def test_avatar_overlay_custom_coordinates_are_clamped():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"place_clamp_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Clamped Avatar", user=teacher, status="ready")

    factory = APIRequestFactory()
    request = factory.put(
        f"/api/v1/projects/{lesson.id}/avatar-overlay/",
        {"avatar_placement": {"position": "custom", "x": 2, "y": -5, "width": 0.6}},
        format="json",
    )
    force_authenticate(request, user=teacher)
    response = views.AvatarOverlayPreferenceView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    placement = response.data["avatar_placement"]
    assert placement["position"] == "custom"
    assert placement["size"] == "large"
    assert placement["width"] == 0.35
    assert placement["x"] == 0.65
    assert placement["y"] == 0


def test_avatar_overlay_invalid_position_is_normalized():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"place_invalid_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Invalid Placement", user=teacher, status="ready")

    factory = APIRequestFactory()
    request = factory.put(
        f"/api/v1/projects/{lesson.id}/avatar-overlay/",
        {"avatar_placement": {"position": "center", "size": "medium"}},
        format="json",
    )
    force_authenticate(request, user=teacher)
    response = views.AvatarOverlayPreferenceView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_placement"]["position"] == "top-right"
    assert response.data["avatar_placement"]["size"] == "medium"


def test_project_patch_updates_avatar_placement_without_render_job():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"place_patch_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(
        title="Patch Placement",
        user=teacher,
        status="ready",
        avatar_processing_status="ready",
        avatar_visible=True,
    )
    job = Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url="patch.mp4")

    factory = APIRequestFactory()
    request = factory.patch(
        f"/api/v1/projects/{lesson.id}/",
        {"avatar_placement": {"position": "top-left", "size": "small"}},
        format="json",
    )
    force_authenticate(request, user=teacher)
    response = views.ProjectDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    lesson.refresh_from_db()
    assert lesson.avatar_processing_status == "ready"
    assert lesson.avatar_visible is True
    assert list(Job.objects.filter(project=lesson).values_list("id", flat=True)) == [job.id]
    assert response.data["avatar_placement"]["position"] == "top-left"
    assert response.data["avatar_placement"]["size"] == "small"
    pref = AvatarOverlayPreference.objects.get(user=teacher, lesson=lesson)
    assert pref.anchor == "top-left"


def test_playback_token_includes_saved_avatar_placement(tmp_path):
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"place_token_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(
        title="Placement Token",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
    )
    Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url=f"{lesson.id}/{lesson.id}.mp4")
    AvatarOverlayPreference.objects.create(
        user=teacher,
        lesson=lesson,
        anchor="custom",
        x_percent=62,
        y_percent=12,
        width_percent=22,
    )

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    placement = response.data["avatar_overlay"]["placement"]
    assert placement == {
        "position": "custom",
        "size": "medium",
        "x": 0.62,
        "y": 0.12,
        "width": 0.22,
    }


def test_playback_token_returns_fast_avatar_when_restoration_pending(tmp_path):
    lesson, _job, fast_rel, _restored_rel = _create_avatar_playback_fixture(tmp_path, restored=False, pending=True)

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    overlay = response.data["avatar_overlay"]
    assert overlay["enabled"] is True
    assert overlay["quality"] == "fast"
    assert overlay["enhanced_available"] is False
    assert overlay["enhanced_pending"] is True
    assert fast_rel not in overlay["stream_url"]
    token = overlay["stream_url"].rstrip("/").rsplit("/", 1)[-1]
    _job_id, file_type, rel_path, _grant_id, _bind_key = views.validate_media_token(token)
    assert file_type == "avatar"
    assert rel_path == fast_rel


def test_playback_token_returns_fast_avatar_without_restoration_pending(tmp_path):
    lesson, _job, fast_rel, _restored_rel = _create_avatar_playback_fixture(tmp_path, restored=False, pending=False)

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    overlay = response.data["avatar_overlay"]
    assert overlay["enabled"] is True
    assert overlay["quality"] == "fast"
    assert overlay["enhanced_available"] is False
    assert overlay["enhanced_pending"] is False
    token = overlay["stream_url"].rstrip("/").rsplit("/", 1)[-1]
    _job_id, file_type, rel_path, _grant_id, _bind_key = views.validate_media_token(token)
    assert file_type == "avatar"
    assert rel_path == fast_rel


def test_playback_token_suppresses_overlay_when_final_media_has_avatar_burned_in(tmp_path):
    lesson, _job, fast_rel, _restored_rel = _create_avatar_playback_fixture(tmp_path, restored=False, pending=False)
    sidecar_path = tmp_path / str(lesson.id) / "playback_assets.json"
    sidecar = json.loads(sidecar_path.read_text(encoding="utf-8"))
    sidecar["avatar_burned_in"] = True
    sidecar["avatar"]["layout_by_page"] = [
        {
            "index": 0,
            "page_key": "slide-1",
            "effective_avatar_layout": {
                "position": "bottom-right",
                "size": "large",
                "visible": True,
            },
            "avatar_layout_source": "publisher",
        }
    ]
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    overlay = response.data["avatar_overlay"]
    assert overlay["enabled"] is False
    assert overlay["stream_url"] == ""
    assert overlay["quality"] == "fast"
    assert overlay["layout_by_page"] == [
        {
            "index": 0,
            "page_key": "slide-1",
            "position": "bottom-right",
            "size": "large",
            "visible": True,
            "source": "publisher",
            "sources": {
                "position": "publisher",
                "size": "publisher",
                "visible": "publisher",
            },
        }
    ]
    assert response.data["avatar_available"] is False
    assert fast_rel not in overlay["stream_url"]


def test_playback_token_prefers_restored_avatar_when_available(tmp_path):
    lesson, _job, _fast_rel, restored_rel = _create_avatar_playback_fixture(tmp_path, restored=True, pending=False)

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    overlay = response.data["avatar_overlay"]
    assert overlay["enabled"] is True
    assert overlay["quality"] == "restored"
    assert overlay["enhanced_available"] is True
    assert overlay["enhanced_pending"] is False
    token = overlay["stream_url"].rstrip("/").rsplit("/", 1)[-1]
    _job_id, file_type, rel_path, _grant_id, _bind_key = views.validate_media_token(token)
    assert file_type == "avatar"
    assert rel_path == restored_rel


def test_avatar_stream_allows_fast_token_after_restored_pointer_exists(tmp_path):
    lesson, job, fast_rel, _restored_rel = _create_avatar_playback_fixture(tmp_path, restored=True, pending=False)
    token = views.generate_media_token(job.id, "avatar", rel_path=fast_rel)

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/stream/{token}/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.MediaStreamView.as_view()(request, token=token)

    assert response.status_code == 200


def test_frontend_watch_polls_for_enhanced_avatar_and_merges_overlay():
    source = _frontend_source("pages", "Watch.jsx")

    assert "AVATAR_ENHANCEMENT_POLL_INTERVAL_MS = 15000" in source
    assert "lesson?.avatar_overlay?.enhanced_pending" in source
    assert "if (!avatarFeatureEnabled || !activeLessonId || !playbackActive || !enhancedPending || loadingLesson) return undefined;" in source
    assert "fetchPlaybackToken(activeLessonId)" in source
    assert "mergePlaybackIntoLesson(previous, playbackData)" in source
    assert "nextOverlay.enhanced_available && nextUrl && nextUrl !== currentUrl" in source


def test_worker_lesson_avatar_restoration_is_explicitly_gated():
    source = (REPO_ROOT / "services" / "worker" / "tasks.py").read_text(encoding="utf-8")

    assert '_env_enabled("AVATAR_PROGRESSIVE_RESTORATION_ENABLED", False)' in source
    assert "restoration_requested" in source
    assert '"restoration_enabled": False,' in source
    assert '"avatar_track_fast.mp4"' in source
    assert 'quality="fast"' in source


def test_avatar_runtime_settings_default_to_safe_values(monkeypatch):
    monkeypatch.delenv("AVATAR_LIVEPORTRAIT_MOTION_PRESET", raising=False)
    monkeypatch.delenv("AVATAR_LIVEPORTRAIT_ENABLED", raising=False)
    monkeypatch.delenv("AVATAR_LESSON_AVATAR_USE_RESTORATION", raising=False)
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"runtime_default_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Runtime Defaults", user=teacher, status="ready")

    factory = APIRequestFactory()
    request = factory.get(f"/api/v1/projects/{lesson.id}/")
    force_authenticate(request, user=teacher)
    response = views.ProjectDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_runtime_settings"] == {
        "motion_preset": "natural_conservative",
        "restoration_enabled": False,
        "liveportrait_enabled": True,
    }


def test_lesson_avatar_restoration_env_updates_default_runtime_settings(monkeypatch):
    monkeypatch.setenv("AVATAR_LESSON_AVATAR_USE_RESTORATION", "1")

    assert default_avatar_runtime_settings()["restoration_enabled"] is True


def test_avatar_runtime_settings_patch_normalizes_unsafe_values_without_base_rerender():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"runtime_patch_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Runtime Patch", user=teacher, status="ready")
    job = Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url="runtime.mp4")

    factory = APIRequestFactory()
    request = factory.patch(
        f"/api/v1/projects/{lesson.id}/",
        {
            "avatar_runtime_settings": {
                "motion_preset": "expressive_debug",
                "restoration_enabled": True,
                "liveportrait_enabled": False,
            }
        },
        format="json",
    )
    force_authenticate(request, user=teacher)
    response = views.ProjectDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_runtime_settings"] == {
        "motion_preset": "natural_conservative",
        "restoration_enabled": True,
        "liveportrait_enabled": False,
    }
    lesson.refresh_from_db()
    assert lesson.draft_data["metadata"]["dirty"] is False
    assert list(Job.objects.filter(project=lesson).values_list("id", flat=True)) == [job.id]


def test_avatar_runtime_settings_allow_natural_visible_but_not_expressive_debug():
    assert normalize_safe_avatar_motion_preset("natural_visible") == "natural_visible"
    assert normalize_safe_avatar_motion_preset("expressive_debug") == "natural_conservative"


def test_per_project_runtime_settings_are_passed_to_avatar_options(monkeypatch):
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"runtime_opts_{suffix}", password="pass")
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_enabled=True,
        avatar_consent_confirmed=True,
        avatar_image_processed="avatars/runtime/processed.png",
        avatar_source_valid=True,
        avatar_moderation_status="approved",
    )
    lesson = Project.objects.create(
        title="Runtime Options",
        user=teacher,
        status="ready",
        draft_data={
            "metadata": {
                "dirty": False,
                "avatar_runtime_settings": {
                    "motion_preset": "subtle_gaze",
                    "restoration_enabled": True,
                    "liveportrait_enabled": False,
                },
            }
        },
    )
    monkeypatch.setenv("AVATAR_LIVEPORTRAIT_CMD", "echo liveportrait")
    monkeypatch.setenv("AVATAR_MUSETALK_CMD", "echo musetalk")

    options = views._resolve_avatar_options_for_project(lesson, type("Req", (), {"data": {}})())

    assert options["motion_preset"] == "subtle_gaze"
    assert options["restoration_enabled"] is True
    assert options["liveportrait_enabled"] is False
    assert options["avatar_runtime_settings"]["motion_preset"] == "subtle_gaze"


def test_playback_token_includes_avatar_runtime_settings(tmp_path):
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"runtime_token_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(
        title="Runtime Token",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
        draft_data={
            "metadata": {
                "dirty": False,
                "avatar_runtime_settings": {
                    "motion_preset": "subtle_blink",
                    "restoration_enabled": True,
                    "liveportrait_enabled": True,
                },
            }
        },
    )
    Job.objects.create(project=lesson, job_type="video_export", status="done", progress=100, result_url=f"{lesson.id}/{lesson.id}.mp4")

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_runtime_settings"] == {
        "motion_preset": "subtle_blink",
        "restoration_enabled": True,
        "liveportrait_enabled": True,
    }


def test_avatar_runtime_status_reports_static_fallback_warning():
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"runtime_status_{suffix}", password="pass")
    UserProfile.objects.create(user=teacher, role="teacher")
    lesson = Project.objects.create(title="Runtime Status", user=teacher, status="ready")
    AvatarRenderJob.objects.create(
        lesson=lesson,
        teacher=teacher,
        source_image_hash="i",
        tts_audio_hash="a",
        engine_used="liveportrait+musetalk",
        render_status="done",
        metadata={
            "avatar_engine_selected": "liveportrait+musetalk",
            "liveportrait_succeeded": False,
            "liveportrait_fallback_used": True,
            "musetalk_source_kind": "static_fallback",
        },
    )

    factory = APIRequestFactory()
    request = factory.get(f"/api/v1/projects/{lesson.id}/")
    force_authenticate(request, user=teacher)
    response = views.ProjectDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_runtime_status"]["static_fallback_used"] is True
    assert response.data["avatar_runtime_status"]["warning"] == "Avatar used static fallback because motion stage failed."


def test_avatar_visibility_hides_ready_artifact_without_deleting_it(tmp_path):
    skip_if_column_missing("core_project", "avatar_visible")

    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"avatar_owner_{suffix}", password="pass")
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_enabled=True,
        avatar_consent_confirmed=True,
        avatar_image_processed="avatars/teacher/processed.png",
        avatar_source_valid=True,
        avatar_moderation_status="approved",
    )
    (tmp_path / "avatars" / "teacher").mkdir(parents=True)
    (tmp_path / "avatars" / "teacher" / "processed.png").write_bytes(b"source")

    lesson = Project.objects.create(
        title="Ready Avatar",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
        avatar_enabled_override=True,
        avatar_processing_status="ready",
        avatar_visible=True,
        avatar_output_path="1/avatar/avatar_track.mp4",
    )
    lesson.avatar_output_path = f"{lesson.id}/avatar/avatar_track.mp4"
    lesson.save(update_fields=["avatar_output_path"])
    avatar_path = tmp_path / lesson.avatar_output_path
    avatar_path.parent.mkdir(parents=True)
    avatar_path.write_bytes(b"avatar-track")
    (tmp_path / str(lesson.id)).mkdir(parents=True, exist_ok=True)
    (tmp_path / str(lesson.id) / "playback_assets.json").write_text(
        json.dumps({"avatar": {"track_rel_path": lesson.avatar_output_path}}),
        encoding="utf-8",
    )
    Job.objects.create(
        project=lesson,
        job_type="video_export",
        status="done",
        progress=100,
        result_url=f"{lesson.id}/{lesson.id}.mp4",
    )

    factory = APIRequestFactory()
    request = factory.patch(
        f"/api/v1/projects/{lesson.id}/",
        {"avatar_visible": False},
        format="json",
    )
    force_authenticate(request, user=teacher)
    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = views.ProjectDetailView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    lesson.refresh_from_db()
    assert lesson.avatar_visible is False
    assert lesson.avatar_processing_status == "ready"
    assert avatar_path.exists()

    public_request = _with_session(factory.get(f"/api/v1/catalog/{lesson.id}/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        public_response = views.CatalogDetailView.as_view()(public_request, project_id=lesson.id)

    assert public_response.status_code == 200
    assert public_response.data["avatar_overlay"]["enabled"] is False
    assert public_response.data["avatar_available"] is False


def test_watch_payload_exposes_avatar_only_when_visible_and_ready(tmp_path):
    skip_if_column_missing("core_project", "avatar_processing_status")

    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"watch_avatar_{suffix}", password="pass")
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_enabled=True,
        avatar_consent_confirmed=True,
        avatar_image_processed="avatars/watch/processed.png",
        avatar_source_valid=True,
        avatar_moderation_status="approved",
    )
    (tmp_path / "avatars" / "watch").mkdir(parents=True)
    (tmp_path / "avatars" / "watch" / "processed.png").write_bytes(b"source")

    lesson = Project.objects.create(
        title="Watch Avatar",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
        avatar_enabled_override=True,
        avatar_processing_status="queued",
        avatar_visible=True,
        avatar_processing_message="Avatar is still processing and will be added when ready.",
    )
    Job.objects.create(
        project=lesson,
        job_type="video_export",
        status="done",
        progress=100,
        result_url=f"{lesson.id}/{lesson.id}.mp4",
    )
    sidecar_path = tmp_path / str(lesson.id) / "playback_assets.json"
    sidecar_path.parent.mkdir(parents=True)
    sidecar_path.write_text(
        json.dumps(
            {
                "timeline": [
                    {"order": 0, "page_key": "s1-p1", "start": 0.0, "end": 2.0},
                    {"order": 1, "page_key": "s2-p1", "start": 2.0, "end": 5.0},
                ],
                "avatar": {
                    "track_rel_path": f"{lesson.id}/avatar/avatar_track.mp4",
                    "publisher_avatar_layout": {
                        "position": "top-right",
                        "size": "medium",
                        "visible": True,
                    },
                    "layout_by_page": [
                        {
                            "index": 0,
                            "page_key": "s1-p1",
                            "effective_avatar_layout": {
                                "position": "top-right",
                                "size": "medium",
                                "visible": True,
                            },
                            "avatar_layout_source": "publisher",
                        },
                        {
                            "index": 1,
                            "page_key": "s2-p1",
                            "effective_avatar_layout": {
                                "position": "bottom-left",
                                "size": "large",
                                "visible": False,
                            },
                            "avatar_layout_source": "slide",
                        },
                    ],
                },
            }
        ),
        encoding="utf-8",
    )

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/catalog/{lesson.id}/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        queued_response = views.CatalogDetailView.as_view()(request, project_id=lesson.id)

    assert queued_response.status_code == 200
    assert queued_response.data["avatar_processing_status"] == "queued"
    assert queued_response.data["avatar_overlay"]["enabled"] is False

    lesson.avatar_processing_status = "ready"
    lesson.avatar_output_path = f"{lesson.id}/avatar/avatar_track.mp4"
    lesson.save(update_fields=["avatar_processing_status", "avatar_output_path"])
    avatar_path = tmp_path / lesson.avatar_output_path
    avatar_path.parent.mkdir(parents=True)
    avatar_path.write_bytes(b"avatar-track")

    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        ready_response = views.CatalogDetailView.as_view()(
            _with_session(factory.get(f"/api/v1/catalog/{lesson.id}/")),
            project_id=lesson.id,
        )

    assert ready_response.status_code == 200
    assert ready_response.data["avatar_available"] is True
    assert ready_response.data["avatar_overlay"]["enabled"] is True
    assert ready_response.data["avatar_overlay"]["layout_by_page"] == [
        {
            "index": 0,
            "page_key": "s1-p1",
            "position": "top-right",
            "size": "medium",
            "visible": True,
            "source": "publisher",
            "sources": {
                "position": "publisher",
                "size": "publisher",
                "visible": "publisher",
            },
            "start": 0.0,
            "end": 2.0,
        },
        {
            "index": 1,
            "page_key": "s2-p1",
            "position": "bottom-left",
            "size": "large",
            "visible": False,
            "source": "slide",
            "sources": {
                "position": "slide",
                "size": "slide",
                "visible": "slide",
            },
            "start": 2.0,
            "end": 5.0,
        },
    ]


def test_playback_layout_uses_active_scene_over_stale_sidecar_metadata():
    teacher = User.objects.create_user(username=f"layout_scene_{uuid.uuid4().hex[:8]}", password="pass")
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_overlay_default_position="top-right",
        avatar_overlay_size="medium",
        avatar_overlay_visible=True,
    )
    lesson = Project.objects.create(title="Active avatar layout", user=teacher)
    TranscriptPage.objects.create(
        project=lesson,
        order=0,
        source_slide_index=0,
        split_index=0,
        page_key="s1-p1",
        editor_document={"scene": {"background_mode": "original"}},
    )
    TranscriptPage.objects.create(
        project=lesson,
        order=1,
        source_slide_index=1,
        split_index=0,
        page_key="s2-p1",
        editor_document={
            "scene": {
                "background_mode": "original",
                "avatar_layout": {
                    "position": "bottom-left",
                    "size": "large",
                    "visible": False,
                },
            }
        },
    )
    stale_layout = {
        "effective_avatar_layout": {
            "position": "top-left",
            "size": "small",
            "visible": True,
        },
        "avatar_layout_source": "system",
    }
    sidecar = {
        "timeline": [
            {"index": 0, "page_key": "s1-p1", "start": 0.0, "end": 2.0},
            {"index": 1, "page_key": "s2-p1", "start": 2.0, "end": 5.0},
        ],
        "avatar": {
            "publisher_avatar_layout": {
                "position": "top-left",
                "size": "small",
                "visible": True,
            },
            "layout_by_page": [
                {"index": 0, "page_key": "s1-p1", **stale_layout},
                {"index": 1, "page_key": "s2-p1", **stale_layout},
            ],
        },
    }

    rows = views._avatar_layout_by_page_from_sidecar(sidecar, project=lesson)

    assert rows == [
        {
            "index": 0,
            "page_key": "s1-p1",
            "position": "top-right",
            "size": "medium",
            "visible": True,
            "source": "publisher",
            "sources": {
                "position": "publisher",
                "size": "publisher",
                "visible": "publisher",
            },
            "start": 0.0,
            "end": 2.0,
        },
        {
            "index": 1,
            "page_key": "s2-p1",
            "position": "bottom-left",
            "size": "large",
            "visible": False,
            "source": "slide",
            "sources": {
                "position": "slide",
                "size": "slide",
                "visible": "slide",
            },
            "start": 2.0,
            "end": 5.0,
        },
    ]


def _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch, runtime_settings=None):
    suffix = uuid.uuid4().hex[:8]
    teacher = User.objects.create_user(username=f"avatar_only_{suffix}", password="pass")
    source_rel = f"avatars/{suffix}/processed.png"
    UserProfile.objects.create(
        user=teacher,
        role="teacher",
        avatar_enabled=True,
        avatar_consent_confirmed=True,
        avatar_image_processed=source_rel,
        avatar_source_valid=True,
        avatar_source_hash="source-hash",
        avatar_moderation_status="approved",
    )
    source_path = tmp_path / source_rel
    source_path.parent.mkdir(parents=True, exist_ok=True)
    source_path.write_bytes(b"avatar-source")
    monkeypatch.setenv("AVATAR_LIVEPORTRAIT_CMD", "echo liveportrait")
    monkeypatch.setenv("AVATAR_MUSETALK_CMD", "echo musetalk")
    monkeypatch.setattr(
        views,
        "stored_avatar_source_state",
        lambda *_args, **_kwargs: {
            "valid": True,
            "validation_current": True,
            "error": "",
            "source_hash": "source-hash",
            "preview_stale": False,
            "preview_source_hash": "preview-hash",
        },
    )

    metadata = {"dirty": False}
    if runtime_settings:
        metadata["avatar_runtime_settings"] = runtime_settings
    lesson = Project.objects.create(
        title=f"Avatar only {suffix}",
        user=teacher,
        status="ready",
        moderation_status="approved",
        is_published=True,
        avatar_enabled_override=True,
        avatar_processing_status="ready",
        avatar_visible=True,
        draft_data={"metadata": metadata},
    )
    base_dir = tmp_path / str(lesson.id)
    audio_path = base_dir / "audio" / "slide_001.mp3"
    slide_path = base_dir / "images" / "slide_001.png"
    video_path = base_dir / f"{lesson.id}.mp4"
    for path in [audio_path, slide_path, video_path]:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")
    sidecar = {
        "mp4_rel_path": f"{lesson.id}/{lesson.id}.mp4",
        "hls": {"enabled": False, "packaging_status": "not_required"},
        "avatar": None,
        "final_segments": [
            {
                "index": 0,
                "slide": f"{lesson.id}/images/slide_001.png",
                "transcript": "Avatar only segment.",
                "tts_audio": f"{lesson.id}/audio/slide_001.mp3",
                "duration": 1.25,
                "pause_seconds": 0.0,
                "part_rel_path": f"{lesson.id}/parts/part_001.mp4",
            }
        ],
    }
    (base_dir / "playback_assets.json").write_text(json.dumps(sidecar), encoding="utf-8")
    base_job = Job.objects.create(
        project=lesson,
        job_type="video_export",
        status="done",
        progress=100,
        result_url=f"{lesson.id}/{lesson.id}.mp4",
    )
    return teacher, lesson, base_job


def _post_avatar_rerender(teacher, lesson):
    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)
    return views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)


def test_avatar_only_rerender_enqueues_avatar_task_without_base_rerender(tmp_path, monkeypatch):
    runtime_settings = {
        "motion_preset": "subtle_gaze",
        "restoration_enabled": True,
        "liveportrait_enabled": False,
    }
    teacher, lesson, base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch, runtime_settings)
    pref = AvatarOverlayPreference.objects.create(
        user=teacher,
        lesson=lesson,
        anchor="bottom-left",
        x_percent=4,
        y_percent=74,
        width_percent=30,
    )
    captured = {}

    def fake_dispatch(task_name, *, args=None, kwargs=None, queue=None):
        captured["task_name"] = task_name
        captured["args"] = args
        captured["kwargs"] = kwargs
        captured["queue"] = queue
        return type("AsyncResult", (), {"id": "avatar-only-task-1"})()

    monkeypatch.setattr(views, "_dispatch_celery_task", fake_dispatch)
    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)

    with override_settings(STORAGE_ROOT=str(tmp_path), CELERY_AVATAR_QUEUE="avatar"):
        response = views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 202
    assert response.data["avatar_processing_status"] == "queued"
    assert response.data["avatar_job_id"]
    assert captured["task_name"] == "worker.tasks.render_lesson_avatar_overlay"
    assert captured["queue"] == "avatar"
    assert Job.objects.filter(project=lesson, job_type="video_export").count() == 1
    avatar_job = Job.objects.get(project=lesson, job_type="avatar_render")
    assert avatar_job.celery_task_id == "avatar-only-task-1"
    task_kwargs = captured["kwargs"]
    assert task_kwargs["base_job_id"] == base_job.id
    assert "render_results" not in task_kwargs
    assert "avatar_options" not in task_kwargs

    manifest = json.loads(Path(task_kwargs["handoff_manifest_path"]).read_text(encoding="utf-8"))
    assert manifest["base_job_id"] == base_job.id
    assert manifest["avatar_job_id"] == avatar_job.id
    assert manifest["avatar_settings"]["motion_preset"] == "subtle_gaze"
    assert manifest["avatar_settings"]["restoration_enabled"] is True
    assert manifest["avatar_settings"]["liveportrait_enabled"] is False
    assert manifest["avatar_settings"]["avatar_runtime_settings"] == runtime_settings
    assert Path(manifest["ordered_results"][0]["tts_audio_path"]).exists()
    assert manifest["render_metadata"]["avatar_only_rerender"] is True

    lesson.refresh_from_db()
    assert lesson.avatar_processing_status == "queued"
    assert lesson.avatar_last_job_id == str(avatar_job.id)
    pref.refresh_from_db()
    assert pref.anchor == "bottom-left"
    assert float(pref.width_percent) == 30.0


def test_repeated_avatar_only_rerender_reuses_active_reservation(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    dispatched = []

    def fake_dispatch(task_name, *, args=None, kwargs=None, queue=None):
        dispatched.append({"task_name": task_name, "kwargs": kwargs, "queue": queue})
        return type("AsyncResult", (), {"id": f"avatar-only-task-{len(dispatched)}"})()

    monkeypatch.setattr(views, "_dispatch_celery_task", fake_dispatch)

    with override_settings(STORAGE_ROOT=str(tmp_path), CELERY_AVATAR_QUEUE="avatar"):
        first = _post_avatar_rerender(teacher, lesson)
        second = _post_avatar_rerender(teacher, lesson)

    assert first.status_code == 202
    assert first.data["avatar_processing_status"] == "queued"
    assert second.status_code == 200
    assert second.data["avatar_processing_status"] == "queued"
    assert second.data["avatar_job_id"] == str(first.data["avatar_job_id"])
    assert second.data["message"] == "Avatar rerender is already queued or processing."
    assert Job.objects.filter(project=lesson, job_type="avatar_render", status="pending").count() == 1
    assert len(dispatched) == 1


def test_avatar_only_rerender_treats_pending_avatar_job_as_active(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    pending_job = Job.objects.create(project=lesson, job_type="avatar_render", status="pending", progress=0)
    lesson.avatar_processing_status = "none"
    lesson.avatar_last_job_id = ""
    lesson.save(update_fields=["avatar_processing_status", "avatar_last_job_id"])
    monkeypatch.setattr(
        views,
        "_dispatch_celery_task",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("duplicate avatar task should not be queued")),
    )

    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = _post_avatar_rerender(teacher, lesson)

    assert response.status_code == 200
    assert response.data["avatar_processing_status"] == "queued"
    assert response.data["avatar_job_id"] == str(pending_job.id)
    assert response.data["message"] == "Avatar rerender is already queued or processing."
    assert Job.objects.filter(project=lesson, job_type="avatar_render").count() == 1


def test_avatar_only_rerender_dispatch_sees_reserved_job_state(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    observed = {}

    def fake_dispatch(task_name, *, args=None, kwargs=None, queue=None):
        avatar_job_id = kwargs["avatar_job_id"]
        job = Job.objects.get(pk=avatar_job_id)
        lesson.refresh_from_db()
        observed["job_status"] = job.status
        observed["project_status"] = lesson.avatar_processing_status
        observed["project_job_id"] = lesson.avatar_last_job_id
        return type("AsyncResult", (), {"id": "avatar-only-task-reserved"})()

    monkeypatch.setattr(views, "_dispatch_celery_task", fake_dispatch)

    with override_settings(STORAGE_ROOT=str(tmp_path), CELERY_AVATAR_QUEUE="avatar"):
        response = _post_avatar_rerender(teacher, lesson)

    assert response.status_code == 202
    assert observed["job_status"] == "pending"
    assert observed["project_status"] == "queued"
    assert observed["project_job_id"] == str(response.data["avatar_job_id"])


def test_avatar_only_rerender_rejects_missing_playback_assets(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    (tmp_path / str(lesson.id) / "playback_assets.json").unlink()
    monkeypatch.setattr(
        views,
        "_dispatch_celery_task",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("avatar task should not be queued")),
    )

    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)

    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 409
    assert response.data["error"] == "Playback assets are not ready."
    assert Job.objects.filter(project=lesson, job_type="avatar_render").count() == 0


def test_avatar_only_rerender_rejects_missing_base_render(tmp_path, monkeypatch):
    teacher, lesson, base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    base_job.delete()
    monkeypatch.setattr(
        views,
        "_dispatch_celery_task",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("avatar task should not be queued")),
    )

    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)

    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 409
    assert response.data["error"] == "Base lesson render is not ready."
    assert Job.objects.filter(project=lesson, job_type="avatar_render").count() == 0


def test_avatar_only_rerender_does_not_duplicate_active_avatar_job(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    lesson.avatar_processing_status = "processing"
    lesson.avatar_last_job_id = "existing-avatar-job"
    lesson.save(update_fields=["avatar_processing_status", "avatar_last_job_id"])
    monkeypatch.setattr(
        views,
        "_dispatch_celery_task",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("duplicate avatar task should not be queued")),
    )

    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)

    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["avatar_processing_status"] == "processing"
    assert response.data["avatar_job_id"] == "existing-avatar-job"
    assert Job.objects.filter(project=lesson, job_type="avatar_render").count() == 0


def test_avatar_only_rerender_rejects_invalid_avatar_prerequisites(tmp_path, monkeypatch):
    teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    monkeypatch.setattr(
        views,
        "_resolve_avatar_options_for_project",
        lambda *_args, **_kwargs: {
            "requested": True,
            "enabled": False,
            "disabled_reason": "avatar_source_invalid",
            "teacher_id": teacher.id,
        },
    )
    monkeypatch.setattr(
        views,
        "_dispatch_celery_task",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("invalid avatar should not be queued")),
    )

    factory = APIRequestFactory()
    request = factory.post(f"/api/v1/projects/{lesson.id}/avatar/rerender/", {}, format="json")
    force_authenticate(request, user=teacher)

    with override_settings(STORAGE_ROOT=str(tmp_path)):
        response = views.ProjectAvatarRerenderView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 400
    assert response.data["error"] == "avatar_source_invalid"
    assert Job.objects.filter(project=lesson, job_type="avatar_render").count() == 0
    lesson.refresh_from_db()
    assert lesson.avatar_processing_status == "failed"


def test_playback_token_uses_base_video_job_while_avatar_rerender_is_queued(tmp_path, monkeypatch):
    teacher, lesson, base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    Job.objects.create(
        project=lesson,
        job_type="avatar_render",
        status="pending",
        progress=0,
        result_url=f"{lesson.id}/avatar/avatar_track.mp4",
    )
    lesson.avatar_processing_status = "queued"
    lesson.avatar_last_job_id = "avatar-job"
    lesson.save(update_fields=["avatar_processing_status", "avatar_last_job_id"])
    issued_tokens = []

    def fake_generate_media_token(job_id, file_type, **kwargs):
        issued_tokens.append({"job_id": job_id, "file_type": file_type, **kwargs})
        return f"{file_type}-token"

    monkeypatch.setattr(views, "generate_media_token", fake_generate_media_token)
    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))

    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["video_url"]
    assert response.data["avatar_processing_status"] == "queued"
    video_tokens = [token for token in issued_tokens if token["file_type"] == "video"]
    assert video_tokens
    assert video_tokens[0]["job_id"] == base_job.id


def test_playback_payload_works_with_queued_avatar(tmp_path, monkeypatch):
    _teacher, lesson, _base_job = _setup_avatar_only_rerender_lesson(tmp_path, monkeypatch)
    lesson.avatar_processing_status = "queued"
    lesson.avatar_last_job_id = "avatar-job"
    lesson.avatar_output_path = ""
    lesson.avatar_visible = True
    lesson.save(
        update_fields=[
            "avatar_processing_status",
            "avatar_last_job_id",
            "avatar_output_path",
            "avatar_visible",
        ]
    )

    factory = APIRequestFactory()
    request = _with_session(factory.get(f"/api/v1/projects/{lesson.id}/playback-token/"))
    with override_settings(STORAGE_ROOT=str(tmp_path), LESSON_PROTECTION_DEFAULT_MODE="public"):
        response = views.PlaybackTokenView.as_view()(request, project_id=lesson.id)

    assert response.status_code == 200
    assert response.data["video_url"]
    assert response.data["avatar_processing_status"] == "queued"
    assert response.data["avatar_available"] is False
    assert response.data["avatar_overlay"]["enabled"] is False
    assert response.data["avatar_overlay"]["stream_url"] == ""
