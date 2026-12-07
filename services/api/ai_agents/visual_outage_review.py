"""Exact-material review for a narrow visual classifier outage policy."""

from datetime import timedelta
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from django.conf import settings
from django.utils import timezone
from PIL import Image

from ai_agents import static_pptx_review
from ai_agents.models import AgentRun, VisualOutageReview
from ai_agents.policies import manual_moderation_blocks_publish, video_frame_audit_blocks_publish
from core.drafts import ensure_project_draft_data, get_studio_transcript_pages, has_dirty_draft
from core.designer_selection import admitted, selection
from core.models import Job

SCOPE = "render_visual_outage"
VERSION = 1
# A disabled classifier, invalid response, bad credentials and rejected inputs are
# deliberately outside this policy. Missing configuration is synthetic-only.
OUTAGE_REASONS = {"azure_content_safety_timeout", "azure_content_safety_service_unavailable"}
MAX_ASSET_BYTES = 8 * 1024 * 1024
MAX_SCENES = 24
POLICY_SETTINGS = (
    "ENABLE_VISUAL_MODERATION", "VISUAL_MODERATION_AUTO_ENABLED",
    "VISUAL_MODERATION_REQUIRE_SEMANTIC_PROVIDER", "VISUAL_MODERATION_BLOCK_RENDER_ON_REJECTION",
    "VISUAL_MODERATION_BLOCK_PUBLISH_ON_REJECTION", "VISUAL_MODERATION_SCAN_COVER",
    "VISUAL_MODERATION_SCAN_SLIDES", "VISUAL_MODERATION_PHASE", "VISUAL_SAFETY_PROVIDER",
    "VISUAL_SAFETY_CLASSIFIER_ENABLED", "AZURE_CONTENT_SAFETY_ENABLED",
    "AZURE_CONTENT_SAFETY_API_VERSION", "VISUAL_SAFETY_CATEGORIES", "VISUAL_SAFETY_BLOCK_SEVERITY",
    "OCR_MODERATION_PROVIDER", "OCR_MODERATION_PHASE", "VIDEO_FRAME_AUDIT_PHASE",
    "VISUAL_SAFETY_MAX_IMAGE_BYTES", "SOURCE_MODERATION_AUTO_ENABLED",
    "SOURCE_MODERATION_BLOCK_RENDER_ON_REJECTION", "SOURCE_MODERATION_PHASE",
    "TEXT_SAFETY_PROVIDER", "TEXT_SAFETY_CLASSIFIER_ENABLED", "OCR_MODERATION_AUTO_ENABLED",
    "OCR_MODERATION_BLOCK_RENDER_ON_REJECTION", "VIDEO_FRAME_AUDIT_AUTO_ENABLED",
    "VIDEO_FRAME_AUDIT_RUN_VISUAL_CHECK", "VIDEO_FRAME_AUDIT_RUN_OCR",
)
REQUIRED_SETTINGS = (
    "VISUAL_MODERATION_AUTO_ENABLED", "VISUAL_MODERATION_REQUIRE_SEMANTIC_PROVIDER",
    "VISUAL_MODERATION_BLOCK_RENDER_ON_REJECTION", "VISUAL_MODERATION_BLOCK_PUBLISH_ON_REJECTION",
    "VISUAL_MODERATION_SCAN_SLIDES", "VISUAL_SAFETY_CLASSIFIER_ENABLED",
    "AZURE_CONTENT_SAFETY_ENABLED", "SOURCE_MODERATION_AUTO_ENABLED",
    "SOURCE_MODERATION_BLOCK_RENDER_ON_REJECTION",
)


class VisualReviewRefused(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def review_mode():
    mode = getattr(settings, "VISUAL_OUTAGE_REVIEW_MODE", "off")
    if mode == "synthetic" and settings.DEBUG:
        return mode
    return "human" if mode == "human" else "off"


def is_reviewer(user, project):
    return bool(
        user.is_authenticated and user.is_active and user.is_staff and user.pk != project.user_id
        and user.has_perm("ai_agents.decide_visual_outage_review")
    )


def _policy(*, static=False):
    mode = "static_pptx_demo" if static else review_mode()
    if mode == "off":
        raise VisualReviewRefused("visual_review_disabled")
    if not all(getattr(settings, name, False) for name in REQUIRED_SETTINGS):
        raise VisualReviewRefused("visual_review_policy_requirements")
    if getattr(settings, "ALLOW_WEAK_LOCAL_VISUAL_APPROVAL", False):
        raise VisualReviewRefused("visual_review_policy_requirements")
    return {"mode": mode, "version": VERSION, "settings": {name: getattr(settings, name, None) for name in POLICY_SETTINGS}}


def _read(root, relative_path, *, png=False):
    try:
        path = (root / relative_path).resolve(strict=True)
        if path != root / relative_path or not path.is_relative_to(root):
            raise ValueError()
        with path.open("rb") as stream:
            raw = stream.read(MAX_ASSET_BYTES + 1)
        if not raw or len(raw) > MAX_ASSET_BYTES:
            raise ValueError()
        if png:
            with Image.open(BytesIO(raw)) as image:
                if image.format != "PNG" or image.width * image.height > 12_000_000 or image.n_frames != 1:
                    raise ValueError()
                image.verify()
            with Image.open(BytesIO(raw)) as image:
                image.load()
        return raw
    except (OSError, RuntimeError, ValueError, Image.DecompressionBombError) as exc:
        raise VisualReviewRefused("visual_review_asset_unreadable") from exc


def static_note(root, project_id, order, scope=static_pptx_review.SCOPE):
    raw = _read(root, f"{project_id}/notes/notes/slide-{order + 1}.txt")
    hashes = static_pptx_review.SHADOW_NOTE_HASHES if scope == static_pptx_review.SHADOW_SCOPE else static_pptx_review.NOTE_HASHES
    if sha256(raw).hexdigest() != hashes[order]:
        raise VisualReviewRefused("visual_review_static_pptx_extraction_changed")
    return raw.decode("utf-8")


def static_evidence(project, manifest, *, original=False):
    root = Path(settings.STORAGE_ROOT).resolve()
    if original:
        raw = _read(root, manifest["source"]["path"])
        if static_pptx_review.scope_for(project, raw) != manifest["scope"]:
            raise VisualReviewRefused("visual_review_static_pptx_source_refused")
        return raw
    pages = get_studio_transcript_pages(project)
    return {
        "manifest": manifest,
        "disclosure": (
            "Fictional example · three readings · same stick and location"
            if manifest["scope"] == static_pptx_review.SHADOW_SCOPE else "Synthetic demonstration data. No seedlings were measured."
        ),
        "validation": (
            "The source package and notes are pinned by hash. Compare the original source, saved narration and each final render image before deciding. "
            "Azure did not complete a semantic scan."
        ),
        "slides": [
            {
                "source_slide_id": scene["source_slide_id"],
                "speaker_note": static_note(root, project.pk, order, manifest["scope"]),
                "narration": page["narration_text"],
                "caption_chunks": page.get("subtitle_chunks"),
            }
            for order, (scene, page) in enumerate(zip(manifest["scenes"], pages, strict=True))
        ],
    }


def material(project, *, completed=False):
    """Return a canonical manifest and the very bytes that were hashed."""
    root = Path(settings.STORAGE_ROOT).resolve()
    source_dir = root / "uploads" / str(project.pk)
    source_names = sorted(path.name for path in source_dir.glob("lesson.*"))
    static = source_names == ["lesson.pptx"] and static_pptx_review.enabled_for(project)
    policy = _policy(static=static)
    if manual_moderation_blocks_publish(project):
        raise VisualReviewRefused("visual_review_mandatory_check_blocked")
    if not completed and (project.is_published or (
        not static_pptx_review.shadow_enabled_for(project)
        and Job.objects.filter(project=project, job_type="video_export", status="done").exists()
    )):
        raise VisualReviewRefused("visual_review_requires_private_first_render")
    if not completed and not has_dirty_draft(project):
        raise VisualReviewRefused("visual_review_requires_saved_draft")
    if not static and source_names != ["lesson.txt"]:
        raise VisualReviewRefused("visual_review_unsupported_source")
    source_path = f"uploads/{project.pk}/{source_names[0]}"
    source = _read(root, source_path)
    scope = SCOPE
    if static:
        scope = static_pptx_review.scope_for(project, source)
        if scope is None:
            raise VisualReviewRefused("visual_review_static_pptx_source_refused")
    else:
        try:
            source.decode("utf-8-sig")
        except UnicodeError as exc:
            raise VisualReviewRefused("visual_review_unsupported_source") from exc

    project_fields = ensure_project_draft_data(project)["project"]
    if any(project_fields.get(key) for key in ("cover_image_original", "cover_image_processed")):
        raise VisualReviewRefused("visual_review_unsupported_asset")
    pages = get_studio_transcript_pages(project)
    if not 0 < len(pages) <= MAX_SCENES:
        raise VisualReviewRefused("visual_review_unsupported_scene")
    pinned_slides = static_pptx_review.SHADOW_SLIDES if scope == static_pptx_review.SHADOW_SCOPE else static_pptx_review.SLIDES
    if static and len(pages) != len(pinned_slides):
        raise VisualReviewRefused("visual_review_incomplete_assets")
    expected_indices = set(range(len(pages)))
    if {page["source_slide_index"] for page in pages} != expected_indices:
        raise VisualReviewRefused("visual_review_incomplete_assets")
    image_dir = root / str(project.pk) / "images"
    if {path.name for path in image_dir.glob("slide-*.png")} != {f"slide-{i + 1}.png" for i in expected_indices}:
        raise VisualReviewRefused("visual_review_incomplete_assets")

    scenes = []
    content = []
    for order, page in enumerate(pages):
        scene = (page.get("editor_document") or {}).get("scene") or {}
        relative_path = f"{project.pk}/images/slide-{page['source_slide_index'] + 1}.png"
        if static:
            if (
                page["order"] != order or page["source_slide_index"] != order or page["split_index"]
                or page["whiteboard_mode"] or scene.get("source_type") != "pptx"
                or scene.get("background_mode") != "original"
                or scene.get("background_fit") != "contain"
                or scene.get("original_background_path") != relative_path
                or scene.get("highlight_enabled") or (scene.get("highlight") or {}).get("enabled")
                or scene.get("highlight_preview_path") or scene.get("custom_background_path")
                or not str(page.get("narration_text") or "").strip()
            ):
                raise VisualReviewRefused("visual_review_unsupported_scene")
        elif (
            page["order"] != order or page["split_index"] or not page["whiteboard_mode"]
            or scene.get("background_mode", "whiteboard") != "whiteboard"
            or scene.get("source_type", "txt") != "txt" or scene.get("highlight_enabled")
            or any(scene.get(name) for name in (
                "original_background_path", "custom_background_path", "source_background_path", "highlight_preview_path",
            ))
        ):
            raise VisualReviewRefused("visual_review_unsupported_scene")
        raw = _read(root, relative_path, png=True)
        asset_hash = sha256(raw).hexdigest()
        scene_manifest = {
            "id": page["id"], "key": page["page_key"], "order": order, "source_index": page["source_slide_index"],
            "text_hash": digest({name: page.get(name) for name in ("original_text", "narration_text", "rich_text_html")}),
            "appearance_hash": digest(page.get("editor_document") or {}),
            "asset": {"path": relative_path, "sha256": asset_hash, "size": len(raw)},
        }
        if static:
            slide_id, size, expected_hash = pinned_slides[order]
            if (len(raw), asset_hash) != (size, expected_hash):
                raise VisualReviewRefused("visual_review_static_pptx_extraction_changed")
            scene_manifest.update({
                "source_slide_id": slide_id, "speaker_note_hash": digest(static_note(root, project.pk, order, scope)),
                "narration_hash": digest(page["narration_text"]),
                "subtitle_chunks_hash": digest(page.get("subtitle_chunks")),
            })
        chosen = selection(page)
        if chosen is not None:
            if scope != static_pptx_review.SHADOW_SCOPE:
                raise VisualReviewRefused("designer_source_not_admitted")
            candidate, asset, raw = admitted(project, page, source=source, original=raw)
            if chosen != candidate:
                raise VisualReviewRefused("designer_candidate_binding_changed")
            scene_manifest.update(asset=asset, designer_candidate_id=candidate["id"])
        content.append(raw)
        scenes.append(scene_manifest)

    manifest = {
        "version": VERSION, "scope": scope,
        "policy_hash": digest(policy), "mode": policy["mode"],
        "owner_id": project.user_id, "project_id": project.pk, "draft_revision": project.draft_revision,
        "source": {"path": source_path, "sha256": sha256(source).hexdigest(), "size": len(source)},
        "project_content_hash": digest(project_fields), "scenes": scenes,
    }
    if static:
        manifest["source"]["name"] = static_pptx_review.SHADOW_NAME if scope == static_pptx_review.SHADOW_SCOPE else static_pptx_review.SOURCE_NAME
    return manifest, content


def outage_run_matches(project, run, manifest):
    if (
        run.project_id != project.pk or run.phase != getattr(settings, "VISUAL_MODERATION_PHASE", "visual_asset_scan")
        or run.purpose != "moderation" or run.status != "done" or not run.completed_at
        or run.final_decision != "needs_admin_review" or run.input_hash != digest(manifest)
    ):
        return False
    reasons = set(OUTAGE_REASONS)
    if manifest["mode"] in {"synthetic", "static_pptx_demo"}:
        reasons.add("azure_content_safety_missing_config")
    findings = list(run.findings.all())
    return len(findings) == len(manifest["scenes"]) and {
        (finding.location.get("page_key"), finding.location.get("slide_order")) for finding in findings
    } == {(scene["key"], scene["source_index"]) for scene in manifest["scenes"]} and all(
        finding.category == "provider_unavailable" and finding.provider == "azure_content_safety"
        and finding.decision == "needs_admin_review" and finding.evidence_excerpt in reasons
        for finding in findings
    )


def current_material(project, review, *, completed=False):
    current, content = material(project, completed=completed)
    expected = {**current, "run_id": review.run_id}
    if (
        review.project_id != project.pk or review.scope != current["scope"]
        or review.manifest != expected or review.manifest_hash != digest(expected)
    ):
        raise VisualReviewRefused("visual_review_material_changed")
    if not outage_run_matches(project, review.run, current):
        raise VisualReviewRefused("visual_review_unsupported_provider_result")
    newer = AgentRun.objects.filter(project=project, phase=review.run.phase, pk__gt=review.run_id)
    if current["scope"] == SCOPE:
        newer = newer.filter(final_decision__in=("block", "revision_required", "needs_admin_review"))
    if newer.exists():
        raise VisualReviewRefused("visual_review_newer_moderation_block")
    return current, content


def authorize(project, review_id, *, completed=False):
    review = VisualOutageReview.objects.select_related("run", "reviewer").filter(pk=review_id, project=project).first()
    if not review or review.status != "approved" or latest_review(project).pk != review.pk:
        raise VisualReviewRefused("visual_review_approval_required")
    if review.revoked_at or not review.expires_at or review.expires_at <= timezone.now():
        raise VisualReviewRefused("visual_review_revoked_or_expired")
    if not review.reviewer or not is_reviewer(review.reviewer, project):
        raise VisualReviewRefused("visual_review_reviewer_unauthorized")
    manifest, content = current_material(project, review, completed=completed)
    return review, manifest, content


def latest_review(project):
    return project.visual_outage_reviews.select_related("run").order_by("-pk").first()


def check_source(project, *, actor_id=None):
    from worker.tasks import _run_auto_source_moderation_for_draft

    result = _run_auto_source_moderation_for_draft(project.pk, triggered_by_user_id=actor_id)
    if not result.get("enabled") or result.get("status") != "done" or result.get("final_decision") != "allow":
        raise VisualReviewRefused("visual_review_mandatory_check_blocked")


def check_required_ocr(project, manifest, content):
    if not getattr(settings, "OCR_MODERATION_AUTO_ENABLED", False):
        return
    from worker.tasks import _run_auto_ocr_slide_moderation_after_export

    with TemporaryDirectory(prefix="visual-review-ocr-", dir=settings.STORAGE_ROOT) as directory:
        result = _run_auto_ocr_slide_moderation_after_export(
            project.pk, snapshot_slides(manifest, content, Path(directory)),
        )
    if not ocr_passed(result, expected_count=len(manifest["scenes"])):
        raise VisualReviewRefused("visual_review_mandatory_ocr_blocked")


def ocr_passed(result, *, expected_count):
    if not getattr(settings, "OCR_MODERATION_AUTO_ENABLED", False):
        return True
    return (
        result.get("status") == "done" and result.get("final_decision") == "allow"
        and result.get("scanned_asset_count") == expected_count and result.get("failed_asset_count") == 0
    )


def scan(project, manifest, content):
    from worker.tasks import _run_auto_visual_asset_moderation_after_export

    with TemporaryDirectory(prefix="visual-review-", dir=settings.STORAGE_ROOT) as directory:
        slides = snapshot_slides(manifest, content, Path(directory))
        result = _run_auto_visual_asset_moderation_after_export(
            project.pk, slides, use_draft=True, input_hash=digest(manifest),
        )
    run = AgentRun.objects.filter(pk=result.get("run_id"), project=project).first()
    if not run or not outage_run_matches(project, run, manifest):
        raise VisualReviewRefused("visual_review_unsupported_provider_result")
    return run


def snapshot_slides(manifest, content, directory):
    static = manifest["scope"] in static_pptx_review.STATIC_SCOPES
    slides = []
    for scene, raw in zip(manifest["scenes"], content, strict=True):
        path = directory / f"slide-{scene['source_index'] + 1}.png"
        path.write_bytes(raw)
        if sha256(path.read_bytes()).hexdigest() != scene["asset"]["sha256"]:
            raise VisualReviewRefused("visual_review_asset_readback_failed")
        slide = {
            "index": scene["source_index"], "source_slide_index": scene["source_index"],
            "source_type": "pptx" if static else "txt", "page_key": scene["key"], "transcript_page_id": scene["id"],
            "moderation_image_path": str(path),
        }
        if static:
            slide.update({"image_path": str(path), "reviewed_image_sha256": scene["asset"]["sha256"]})
        if scene.get("designer_candidate_id"):
            slide["designer_candidate_id"] = scene["designer_candidate_id"]
        slides.append(slide)
    return slides


def decision_expiry(now):
    return now + timedelta(hours=24)

def render_review(project):
    """Require an exact grant when current or historical visual evidence is an outage."""
    review = latest_review(project)
    summary = project.moderation_summary or {}
    scan_summary = summary.get("draft_visual_asset_scan") or summary.get("visual_asset_scan") or {}
    if review or static_pptx_review.shadow_enabled_for(project) or any(
        selection(page) is not None for page in get_studio_transcript_pages(project)
    ) or "provider_unavailable" in (scan_summary.get("categories") or []):
        if review_mode() == "off" and not (
            static_pptx_review.enabled_for(project) or (review and review.scope in static_pptx_review.STATIC_SCOPES)
        ):
            raise VisualReviewRefused("visual_review_disabled")
        authorized, _, _ = authorize(project, getattr(review, "pk", None))
        return authorized.pk
    return None


def static_render_artifacts(project_id, job_id, playback, *, mp4, srt, scenes=None):
    try:
        return static_pptx_review.render_artifacts(
            Path(settings.STORAGE_ROOT).resolve(), project_id, job_id, playback, mp4=mp4, srt=srt, scenes=scenes,
        )
    except (OSError, ValueError, TypeError) as exc:
        raise VisualReviewRefused("visual_review_incomplete_render") from exc


def check_publication_render(project, *, require_publication_decision=True):
    completed = Job.objects.filter(
        project=project, job_type="video_export", status="done",
    ).exclude(result_url="").order_by("-id").first()
    if not completed:
        raise VisualReviewRefused("render_not_ready")
    if not completed.visual_review_id:
        return
    root = Path(settings.STORAGE_ROOT).resolve()
    candidate_dir = root / str(project.pk) / "draft_renders"
    for artifact in (completed.result_url, completed.srt_url):
        path = (root / artifact).resolve()
        if not path.is_relative_to(candidate_dir) or not path.is_file():
            raise VisualReviewRefused("render_artifact_missing")
    if video_frame_audit_blocks_publish(project):
        raise VisualReviewRefused("visual_review_mandatory_frame_audit_blocked")
    if completed.draft_revision != project.draft_revision or has_dirty_draft(project):
        raise VisualReviewRefused("visual_review_material_changed")
    review, manifest, _ = authorize(project, completed.visual_review_id, completed=True)
    if review.scope in static_pptx_review.STATIC_SCOPES:
        try:
            playback = json.loads(_read(root, f"{project.pk}/playback_assets.json"))
            if not isinstance(playback, dict):
                raise ValueError()
        except ValueError as exc:
            raise VisualReviewRefused("visual_review_incomplete_render") from exc
        sealed = (project.moderation_summary or {}).get("visual_render_review") or {}
        artifacts = static_render_artifacts(
            project.pk, completed.pk, playback or {}, mp4=completed.result_url, srt=completed.srt_url,
            scenes=manifest["scenes"] if review.scope == static_pptx_review.SHADOW_SCOPE else None,
        )
        if (
            sealed.get("manifest_hash") != review.manifest_hash or sealed.get("artifacts") != artifacts
            or (review.scope == static_pptx_review.SHADOW_SCOPE and sealed.get("scenes") != manifest["scenes"])
        ):
            raise VisualReviewRefused("visual_review_render_changed")
    if require_publication_decision and (
        project.moderation_status != "admin_approved" or not project.manual_moderation_by_id
        or (project.moderation_summary or {}).get("visual_publication_review_revision") != project.draft_revision
    ):
        raise VisualReviewRefused("publication_review_required")
