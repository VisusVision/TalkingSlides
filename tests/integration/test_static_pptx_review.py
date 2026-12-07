"""Technical authorization tests using fixture pins and isolated Django state."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import json

import pytest
from django.contrib.auth.models import Permission, User
from PIL import Image
from rest_framework.test import APIClient

from ai_agents import static_pptx_review
from ai_agents.visual_outage_review import VisualReviewRefused
from core import views
from core.designer_selection import binding
from core.drafts import get_studio_transcript_pages
from core.models import Job, Project, TranscriptPage, UserProfile
from worker import tasks

pytestmark = pytest.mark.django_db


def client(user):
    result = APIClient()
    result.force_authenticate(user)
    return result


def png(color):
    stream = BytesIO()
    Image.new("RGB", (40, 24), color).save(stream, format="PNG")
    return stream.getvalue()


@pytest.fixture
def lesson(settings, tmp_path, monkeypatch):
    for name in (
        "DEBUG", "G1_D2_STATIC_PPTX_REVIEW_ENABLED", "ENABLE_VISUAL_MODERATION",
        "VISUAL_MODERATION_AUTO_ENABLED", "VISUAL_MODERATION_REQUIRE_SEMANTIC_PROVIDER",
        "VISUAL_MODERATION_BLOCK_RENDER_ON_REJECTION", "VISUAL_MODERATION_BLOCK_PUBLISH_ON_REJECTION",
        "VISUAL_MODERATION_SCAN_SLIDES", "VISUAL_SAFETY_CLASSIFIER_ENABLED",
        "AZURE_CONTENT_SAFETY_ENABLED", "SOURCE_MODERATION_AUTO_ENABLED",
        "SOURCE_MODERATION_BLOCK_RENDER_ON_REJECTION",
    ):
        setattr(settings, name, True)
    settings.STORAGE_ROOT = str(tmp_path)
    settings.VISUAL_OUTAGE_REVIEW_MODE = "off"
    settings.VISUAL_SAFETY_PROVIDER = "azure_content_safety"
    settings.AZURE_CONTENT_SAFETY_ENDPOINT = ""
    settings.AZURE_CONTENT_SAFETY_KEY = ""
    settings.ALLOW_WEAK_LOCAL_VISUAL_APPROVAL = False
    settings.OCR_MODERATION_AUTO_ENABLED = False
    owner = User.objects.create_user("fixture-owner", is_staff=True, is_superuser=True)
    UserProfile.objects.create(user=owner, role="publisher")
    staff = User.objects.create_user("fixture-reviewer", is_staff=True)
    staff.user_permissions.add(Permission.objects.get(codename="decide_visual_outage_review"))
    project = Project.objects.create(user=owner, title="Synthetic fixture")
    source = tmp_path / "uploads" / str(project.pk) / "lesson.pptx"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"fixture source")
    monkeypatch.setattr(static_pptx_review, "SOURCE_SIZE", source.stat().st_size)
    monkeypatch.setattr(static_pptx_review, "SOURCE_SHA256", sha256(source.read_bytes()).hexdigest())
    slides, notes, pages = [], [], []
    for index, color in enumerate(("white", "red", "green", "blue", "yellow", "purple")):
        relative = f"{project.pk}/images/slide-{index + 1}.png"
        image = tmp_path / relative
        image.parent.mkdir(parents=True, exist_ok=True)
        image.write_bytes(png(color))
        slides.append((256 + index, image.stat().st_size, sha256(image.read_bytes()).hexdigest()))
        note = tmp_path / str(project.pk) / "notes" / "notes" / f"slide-{index + 1}.txt"
        note.parent.mkdir(parents=True, exist_ok=True)
        note.write_bytes(f"Original note {index}".encode())
        notes.append(sha256(note.read_bytes()).hexdigest())
        pages.append(TranscriptPage.objects.create(
            project=project, page_key=f"s{index + 1}-p1", order=index, source_slide_index=index,
            narration_text=f"Narration {index}.", editor_document={"scene": {
                "source_type": "pptx", "original_background_path": relative,
                "background_mode": "original", "background_fit": "contain",
            }},
        ))
    monkeypatch.setattr(static_pptx_review, "SLIDES", slides)
    monkeypatch.setattr(static_pptx_review, "NOTE_HASHES", notes)
    publisher, reviewer = client(owner), client(staff)
    base = f"/api/v1/projects/{project.pk}/"
    saved = publisher.patch(
        base + "transcript/", {"draft_only": True, "pages": [{"id": pages[0].pk, "narration_text": "Revised narration."}]},
        format="json", HTTP_X_DRAFT_REVISION="0",
    )
    assert saved.status_code == 200
    assert saved.data["draft_revision"] == 1
    return project, source, pages, publisher, reviewer, base


def open_review(lesson):
    project, _, _, publisher, _, base = lesson
    response = publisher.post(base + "visual-outage-review/", {}, format="json", HTTP_X_DRAFT_REVISION="1")
    assert response.status_code == 201, response.data
    assert response.data["scope"] == static_pptx_review.SCOPE
    return f"/api/v1/admin/projects/{project.pk}/visual-outage-reviews/{response.data['id']}/"


DECISION = {"decision": "approve", "reason": "Automated fixture only", "reviewed_all_assets": True}


def test_designer_selection_binds_identity_review_and_restoration(lesson, settings, tmp_path, monkeypatch):
    project, source, pages, publisher, reviewer, base = lesson
    project.refresh_from_db()
    settings.G1_SHADOW_REVIEW_LESSON = f"{project.pk}:{project.user_id}"
    monkeypatch.setattr(static_pptx_review, "SHADOW_SIZE", source.stat().st_size)
    monkeypatch.setattr(static_pptx_review, "SHADOW_SHA256", sha256(source.read_bytes()).hexdigest())
    monkeypatch.setattr(static_pptx_review, "SHADOW_SLIDES", static_pptx_review.SLIDES)
    monkeypatch.setattr(static_pptx_review, "SHADOW_NOTE_HASHES", static_pptx_review.NOTE_HASHES)
    from ai_agents.models import VisualOutageReview
    from ai_agents.visual_outage_review import material, snapshot_slides

    # Native index zero is valid even though the Studio page has a positive ID.
    before = get_studio_transcript_pages(project)
    page = before[0]
    candidate_id = str(uuid4())
    original = (tmp_path / str(project.pk) / "images/slide-1.png").read_bytes()
    candidate = png("purple")
    candidate_hash = sha256(candidate).hexdigest()
    candidate_dir = tmp_path / str(project.pk) / "designer"
    candidate_dir.mkdir()
    path = candidate_dir / f"{candidate_id}.png"
    path.write_bytes(candidate)
    record = {
        "id": candidate_id, "image_sha256": candidate_hash, "provenance": {"kind": "fixture"},
        "binding": binding(project, page, source.read_bytes(), original),
    }
    (candidate_dir / "candidate.json").write_text(json.dumps(record), encoding="utf-8")
    route = base + f"transcript-pages/{pages[0].pk}/designer/"

    def choose(revision, value, url=route, actor=publisher):
        return actor.put(url, {"candidate_id": value}, format="json", HTTP_X_DRAFT_REVISION=str(revision))

    assert reviewer.get(route).status_code == 404
    assert choose(1, candidate_id, actor=reviewer).status_code == 404
    assert choose(1, candidate_id, url=base + f"transcript-pages/{pages[1].pk}/designer/").status_code == 409
    other = Project.objects.create(user=project.user, title="Other source")
    assert choose(1, candidate_id, url=route.replace(f"/projects/{project.pk}/", f"/projects/{other.pk}/")).status_code in (404, 409)
    assert choose(1, str(uuid4())).status_code == 409
    assert publisher.get(route + "original/").content == original
    assert publisher.get(route + "candidate/").content == candidate
    assert publisher.get(route).data["saved"] is None
    assert choose(1, candidate_id).status_code == 200
    assert choose(1, None).data["code"] == "draft_revision_conflict"
    assert publisher.get(route).data["saved"] == {"id": candidate_id, "image_sha256": candidate_hash}
    project.refresh_from_db()
    ordered, raw = material(project)
    assert raw[0] == candidate and ordered["scenes"][0]["asset"]["sha256"] == candidate_hash
    assert ordered["scenes"][0]["designer_candidate_id"] == candidate_id
    assert all("designer_candidate_id" not in scene for scene in ordered["scenes"][1:])
    snapshots = tmp_path / "snapshots"
    snapshots.mkdir()
    slides = snapshot_slides(ordered, raw, snapshots)
    resolved = tasks._build_render_slides_from_draft(project.pk, slides)
    assert resolved[0]["source_slide_index"] == 0
    assert Path(resolved[0]["image_path"]).read_bytes() == candidate
    assert resolved[0]["reviewed_image_sha256"] == candidate_hash

    review = publisher.post(base + "visual-outage-review/", {}, format="json", HTTP_X_DRAFT_REVISION="2")
    assert review.status_code == 201, review.data
    historical = VisualOutageReview.objects.values().get(pk=review.data["id"])
    path.write_bytes(png("blue"))
    with pytest.raises(VisualReviewRefused, match="designer_candidate_asset_changed"):
        material(project)
    path.unlink()
    with pytest.raises(VisualReviewRefused, match="visual_review_asset_unreadable"):
        material(project)
    path.write_bytes(candidate)
    source_before = source.read_bytes()
    source.write_bytes(b"different source")
    assert choose(2, candidate_id).data["code"] == "designer_source_not_admitted"
    source.write_bytes(source_before)

    assert choose(2, None).status_code == 200
    project.refresh_from_db()
    assert material(project)[1][0] == original
    assert get_studio_transcript_pages(project) == before
    assert VisualOutageReview.objects.values().get(pk=review.data["id"]) == historical
    replacement = publisher.post(base + "visual-outage-review/", {}, format="json", HTTP_X_DRAFT_REVISION="3")
    assert replacement.status_code == 201, replacement.data
    assert replacement.data["id"] != review.data["id"]
    assert "designer_candidate_id" not in replacement.data["manifest"]["scenes"][0]

    edit = {"draft_only": True, "pages": [{"id": pages[0].pk, "narration_text": "A later draft."}]}
    assert publisher.patch(base + "transcript/", edit, format="json", HTTP_X_DRAFT_REVISION="3").status_code == 200
    assert choose(4, candidate_id).data["code"] == "designer_candidate_binding_changed"


def fetch_evidence(reviewer, review):
    for index in range(6):
        assert reviewer.get(f"{review}assets/{index}/").status_code == 200
    assert reviewer.get(review + "source/").content == b"fixture source"
    evidence = reviewer.get(review + "evidence/").data
    assert evidence["slides"][0]["speaker_note"] == "Original note 0"
    assert evidence["slides"][0]["narration"] == "Revised narration."


def test_review_fences_and_separate_publication(lesson, settings):
    project, _, pages, publisher, reviewer, base = lesson
    request = base + "visual-outage-review/"
    settings.DEBUG = False
    assert publisher.post(request, {}, format="json", HTTP_X_DRAFT_REVISION="1").status_code == 409
    settings.DEBUG = True
    assert publisher.post(request, {}, format="json", HTTP_X_DRAFT_REVISION="0").status_code == 409
    assert publisher.post(request, {"manifest": {}}, format="json", HTTP_X_DRAFT_REVISION="1").status_code == 400
    review = open_review(lesson)
    assert APIClient().get(review + "source/").status_code == 401
    assert publisher.post(review, DECISION, format="json").status_code == 403
    assert publisher.post(
        f"/api/v1/moderation/projects/{project.pk}/approve/", {"reason": "Owner"}, format="json",
        HTTP_X_DRAFT_REVISION="1",
    ).status_code == 403
    assert reviewer.post(
        f"/api/v1/moderation/projects/{project.pk}/approve/", {"reason": "Too early"}, format="json",
        HTTP_X_DRAFT_REVISION="1",
    ).status_code == 409
    assert reviewer.post(review, {**DECISION, "manifest_hash": "forged"}, format="json").status_code == 400
    assert reviewer.post(review, DECISION, format="json").data["code"] == "visual_review_evidence_incomplete"
    other = Project.objects.create(user=project.user, title="Other")
    assert reviewer.get(review.replace(f"/projects/{project.pk}/", f"/projects/{other.pk}/")).status_code == 404
    fetch_evidence(reviewer, review)
    assert reviewer.post(review, DECISION, format="json").data["status"] == "approved"
    mutation = {"draft_only": True, "pages": [{"id": pages[0].pk, "narration_text": "Changed again."}]}
    assert publisher.patch(base + "transcript/", mutation, format="json", HTTP_X_DRAFT_REVISION="1").status_code == 200
    assert publisher.patch(base + "transcript/", mutation, format="json", HTTP_X_DRAFT_REVISION="1").status_code == 409
    assert publisher.post(base + "rerender/", {}, format="json", HTTP_X_DRAFT_REVISION="2").status_code == 409


@pytest.mark.parametrize("change", ["source", "chart", "reorder", "missing", "appearance"])
def test_material_changes_refuse_approval(lesson, change):
    project, source, pages, publisher, reviewer, base = lesson
    review = open_review(lesson)
    fetch_evidence(reviewer, review)
    images = source.parents[2] / str(project.pk) / "images"
    if change == "source":
        source.write_bytes(b"another source")
    elif change == "chart":
        (images / "slide-5.png").write_bytes(png("orange"))
    elif change == "reorder":
        first, second = images / "slide-1.png", images / "slide-2.png"
        original = first.read_bytes()
        first.write_bytes(second.read_bytes())
        second.write_bytes(original)
    elif change == "missing":
        (images / "slide-6.png").unlink()
    else:
        response = publisher.patch(
            base + f"transcript-pages/{pages[0].pk}/scene/", {"background_fit": "cover", "draft_only": True},
            format="json", HTTP_X_DRAFT_REVISION="1",
        )
        assert response.status_code == 200
    assert reviewer.post(review, DECISION, format="json").status_code == 409


def reserve_render(lesson, monkeypatch):
    project, source, _, publisher, reviewer, base = lesson
    review = open_review(lesson)
    fetch_evidence(reviewer, review)
    assert reviewer.post(review, DECISION, format="json").data["status"] == "approved"
    dispatched = []
    monkeypatch.setattr(views, "_dispatch_render_job", lambda **kwargs: dispatched.append(kwargs))
    response = publisher.post(base + "rerender/", {}, format="json", HTTP_X_DRAFT_REVISION="1")
    assert response.status_code == 202, response.data
    payload, = dispatched
    monkeypatch.setattr(tasks.process_pptx_to_video, "update_state", lambda **kwargs: None)
    monkeypatch.setattr(tasks, "STORAGE_ROOT", str(source.parents[2]))
    return review, payload


@pytest.mark.parametrize("change", ["revoke", "source", "chart", "missing"])
def test_worker_independently_refuses_changed_authorization(lesson, monkeypatch, change):
    project, source, _, _, reviewer, _ = lesson
    review, payload = reserve_render(lesson, monkeypatch)
    job_id = payload["job_id"]
    if change == "revoke":
        assert reviewer.post(review, {"decision": "revoke", "reason": "Fixture revocation"}, format="json").status_code == 200
    elif change == "source":
        source.write_bytes(b"replacement")
    elif change == "chart":
        (source.parents[2] / str(project.pk) / "images" / "slide-5.png").write_bytes(png("black"))
    else:
        (source.parents[2] / str(project.pk) / "images" / "slide-6.png").unlink()
    if change != "revoke":
        assert reviewer.get(review + "evidence/").status_code == 409
    with pytest.raises(VisualReviewRefused, match="visual_review_") as failure:
        tasks.process_pptx_to_video.run(*payload["task_args"], **payload["task_kwargs"], job_id=job_id)
    job = Job.objects.get(pk=job_id)
    assert job.status == "failed" and not job.result_url
    assert failure.value.code in job.error_message


def test_worker_stages_exact_images_and_refuses_finalize_after_revocation(lesson, monkeypatch):
    project, _, _, _, reviewer, _ = lesson
    review, payload = reserve_render(lesson, monkeypatch)
    job_id = payload["job_id"]
    staged = []

    def capture_chord(slides, callback):
        staged.extend(slide.args[0] for slide in slides.tasks)
        return SimpleNamespace(apply_async=lambda **kwargs: SimpleNamespace(id="fixture-chord"))

    monkeypatch.setattr(tasks, "chord", capture_chord)
    result = tasks.process_pptx_to_video.run(*payload["task_args"], **payload["task_kwargs"], job_id=job_id)
    assert result["n_slides"] == len(staged) == 6
    for index, slide in enumerate(staged):
        snapshot = Path(slide["image_path"])
        assert snapshot.parent.name == "reviewed_slides"
        assert sha256(snapshot.read_bytes()).hexdigest() == static_pptx_review.SLIDES[index][2]
    assert reviewer.post(review, {"decision": "revoke", "reason": "Fixture revocation"}, format="json").status_code == 200
    with pytest.raises(VisualReviewRefused, match="visual_review_revoked_or_expired"):
        tasks.concat_and_finalize.run([], str(project.pk), use_draft=True, job_id=job_id)
    job = Job.objects.get(pk=job_id)
    assert job.status == "failed" and not job.result_url


def test_media_seal_refuses_a_missing_hls_segment(tmp_path, settings):
    from ai_agents.visual_outage_review import static_render_artifacts

    settings.STORAGE_ROOT = str(tmp_path)
    folder = "1/draft_renders/draft-test"
    mp4, srt, vtt = (f"{folder}/1.{extension}" for extension in ("mp4", "srt", "vtt"))
    playlist = f"{folder}/drm/hls/index.m3u8"
    audio = [f"1/draft_work/2/audio-{index}.mp3" for index in range(6)]
    for filename in (mp4, srt, vtt, playlist, *audio):
        path = tmp_path / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"fixture content")
    (tmp_path / playlist).write_text("#EXTM3U\n#EXTINF:6.0,\nseg_00000.ts\n#EXT-X-ENDLIST\n", encoding="utf-8")
    playback = {
        "job_id": 2, "project_id": 1, "mp4_rel_path": mp4, "srt_rel_path": srt,
        "vtt_rel_path": vtt, "tts_audio": audio, "hls": {"enabled": True, "manifest_rel_path": playlist},
    }
    with pytest.raises(VisualReviewRefused, match="visual_review_incomplete_render"):
        static_render_artifacts(1, 2, playback, mp4=mp4, srt=srt)
