"""Owner-private binding for an operator-admitted, source-grounded Designer raster."""

from hashlib import sha256
import json
from pathlib import Path
from uuid import UUID

from django.conf import settings
from django.http import HttpResponse
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from ai_agents import static_pptx_review as pptx
from core.draft_concurrency import draft_mutation
from core.drafts import ensure_project_draft_data, get_studio_transcript_pages, mark_draft_dirty, save_project_draft_data
from core.models import Project

SELECTION = "designer_selection"
RECORD_NAME = "candidate.json"


def selection(page):
    return (page.get("editor_document") or {}).get(SELECTION)


def binding(project, page, source, original):
    from ai_agents.visual_outage_review import VisualReviewRefused, digest

    index = page["source_slide_index"]
    if (
        pptx.scope_for(project, source) != pptx.SHADOW_SCOPE
        or type(index) is not int or not 0 <= index < len(pptx.SHADOW_SLIDES)
        or page["split_index"] != 0
    ):
        raise VisualReviewRefused("designer_source_not_admitted")
    native_id, size, original_hash = pptx.SHADOW_SLIDES[index]
    if (len(original), sha256(original).hexdigest()) != (size, original_hash):
        raise VisualReviewRefused("designer_original_changed")
    document = {key: value for key, value in (page.get("editor_document") or {}).items() if key != SELECTION}
    fields = ("original_text", "narration_text", "rich_text_html", "subtitle_chunks", "whiteboard_mode")
    return {
        "owner_id": project.user_id, "project_id": project.pk, "page_id": page["id"],
        "page_key": page["page_key"], "source_index": index, "split_index": page["split_index"],
        "native_slide_id": native_id, "source_sha256": pptx.SHADOW_SHA256, "original_sha256": original_hash,
        "content_hash": digest({**{key: page.get(key) for key in fields}, "editor_document": document}),
    }


def admitted(project, page, *, source=None, original=None):
    from ai_agents.visual_outage_review import VisualReviewRefused, _read

    root = Path(settings.STORAGE_ROOT).resolve()
    if not pptx.shadow_enabled_for(project):
        raise VisualReviewRefused("designer_source_not_admitted")
    try:
        record = json.loads(_read(root, f"{project.pk}/designer/{RECORD_NAME}"))
        if not isinstance(record, dict) or not isinstance(record.get("binding"), dict):
            raise ValueError()
        candidate_id = record["id"]
        if str(UUID(candidate_id)) != candidate_id or not record.get("provenance"):
            raise ValueError()
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        raise VisualReviewRefused("designer_candidate_unavailable") from exc
    if record["binding"].get("page_id") != page["id"]:
        raise VisualReviewRefused("designer_candidate_page_mismatch")
    if source is None:
        source = _read(root, f"uploads/{project.pk}/lesson.pptx")
    original_path = f"{project.pk}/images/slide-{page['source_slide_index'] + 1}.png"
    if original is None:
        original = _read(root, original_path, png=True)
    if record["binding"] != binding(project, page, source, original):
        raise VisualReviewRefused("designer_candidate_binding_changed")
    path = f"{project.pk}/designer/{candidate_id}.png"
    raw = _read(root, path, png=True)
    image_hash = sha256(raw).hexdigest()
    if record.get("image_sha256") != image_hash:
        raise VisualReviewRefused("designer_candidate_asset_changed")
    return {"id": candidate_id, "image_sha256": image_hash}, {"path": path, "sha256": image_hash, "size": len(raw)}, raw


class DesignerSelectionView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, project_id, page_id, image=None):
        from ai_agents.visual_outage_review import VisualReviewRefused, _read

        project = Project.objects.filter(pk=project_id, user=request.user).first()
        if image not in (None, "candidate", "original") or not project or not pptx.shadow_enabled_for(project):
            return Response(status=404)
        page = next((page for page in get_studio_transcript_pages(project) if page["id"] == page_id), None)
        if page is None:
            return Response(status=404)
        try:
            candidate, _, raw = admitted(project, page)
            if image == "original":
                root = Path(settings.STORAGE_ROOT).resolve()
                raw = _read(root, f"{project.pk}/images/slide-{page['source_slide_index'] + 1}.png", png=True)
            if image:
                return HttpResponse(raw, content_type="image/png", headers={"Cache-Control": "private, no-store"})
            return Response({"candidate": candidate, "saved": selection(page), "draft_revision": project.draft_revision})
        except VisualReviewRefused as exc:
            if not image and selection(page):
                return Response({"saved": selection(page), "error": exc.code, "draft_revision": project.draft_revision})
            return Response(status=404)

    @draft_mutation()
    def put(self, request, project_id, page_id):
        from ai_agents.visual_outage_review import VisualReviewRefused

        project = Project.objects.filter(pk=project_id, user=request.user).first()
        if not project or not pptx.shadow_enabled_for(project):
            return Response(status=404)
        draft = ensure_project_draft_data(project)
        page = next((page for page in draft["transcript_pages"] if page["id"] == page_id), None)
        if page is None:
            return Response(status=404)
        if set(request.data) != {"candidate_id"}:
            return Response({"error": "Choose a candidate ID or Restore Original."}, status=400)
        candidate_id = request.data["candidate_id"]
        try:
            chosen = None
            if candidate_id is not None:
                chosen, _, _ = admitted(project, page)
                if chosen["id"] != candidate_id:
                    raise VisualReviewRefused("designer_candidate_not_admitted")
            elif selection(page) is None:
                return Response({"code": "designer_selection_missing", "error": "Original is already saved for this page."}, status=409)
        except VisualReviewRefused as exc:
            return Response({"code": exc.code, "error": "The candidate is unavailable for this saved page."}, status=409)
        document = page.setdefault("editor_document", {})
        if chosen is None:
            document.pop(SELECTION, None)
        else:
            document[SELECTION] = chosen
        save_project_draft_data(project, mark_draft_dirty(draft, visual_assets_dirty=True))
        return Response({"candidate": chosen, "saved": chosen, "draft_revision": project.draft_revision})
