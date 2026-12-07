"""Publisher and staff endpoints for visual outage review."""

from django.http import HttpResponse
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from ai_agents import static_pptx_review
from ai_agents.models import VisualOutageReview
from ai_agents.visual_outage_review import (
    VisualReviewRefused, authorize, check_required_ocr, check_source, current_material, decision_expiry,
    digest, is_reviewer, latest_review, material, review_mode, scan, static_evidence,
)
from core.draft_concurrency import revision_matches
from core.models import Job, Project


def refusal(exc):
    return Response({"code": exc.code, "error": exc.code.replace("_", " ")}, status=409)


def review_payload(review):
    return {
        "id": review.id, "run_id": review.run_id, "status": review.status,
        "manifest": review.manifest, "manifest_hash": review.manifest_hash, "scope": review.scope,
        "reviewer_id": review.reviewer_id, "reason": review.reason,
        "decided_at": review.decided_at, "expires_at": review.expires_at,
        "revoked_at": review.revoked_at, "revoked_by_id": review.revoked_by_id, "revocation_reason": review.revocation_reason,
    }


def status_payload(project):
    """Status of the visual render gate, separate from publication moderation."""
    from core.drafts import has_dirty_draft
    from core.views import _draft_blocking_moderation_result, _active_video_export_job

    if _active_video_export_job(project):
        return {"state": "render_running", "can_rerender": False}
    review = latest_review(project)
    shadow = static_pptx_review.shadow_enabled_for(project)
    can_request = (review_mode() != "off" or static_pptx_review.enabled_for(project)) and not project.is_published and (
        shadow or not Job.objects.filter(project=project, job_type="video_export", status="done").exists()
    )
    if not has_dirty_draft(project):
        return {"state": "render_completed" if project.status == "ready" else "scan_pending", "can_rerender": False}

    if review:
        if review.manifest.get("draft_revision") != project.draft_revision:
            return {"state": "invalidated", "can_rerender": False, "can_request_review": can_request}
        try:
            current_material(project, review)
            if review.revoked_at:
                return {"state": "revoked", "can_rerender": False, "can_request_review": can_request}
            if review.status == "approved":
                authorize(project, review.pk)
                return {"state": "approved", "can_rerender": True, "review_id": review.pk}
            return {"state": "review_pending" if review.status == "open" else "rejected", "can_rerender": False}
        except VisualReviewRefused as exc:
            return {
                "state": "invalidated", "can_rerender": False, "reason": exc.code,
                "can_request_review": can_request and exc.code in {
                    "visual_review_material_changed", "visual_review_revoked_or_expired",
                    "visual_review_newer_moderation_block",
                    "designer_candidate_unavailable", "designer_candidate_binding_changed", "designer_candidate_asset_changed",
                },
            }

    summary = project.moderation_summary or {}
    scan_summary = summary.get("draft_visual_asset_scan") or summary.get("visual_asset_scan") or {}
    outage = "provider_unavailable" in (scan_summary.get("categories") or [])
    if outage or shadow:
        return {
            "state": "review_required" if can_request else "provider_unavailable",
            "can_rerender": False, "can_request_review": can_request,
        }
    blocking = _draft_blocking_moderation_result(project)
    if blocking:
        return {"state": "moderation_blocked", "can_rerender": False}
    return {"state": "ready", "can_rerender": True}


class ProjectVisualOutageReviewView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request, project_id):
        project = Project.objects.select_for_update().filter(pk=project_id).first()
        if project is None or project.user_id != request.user.pk:
            return Response({"error": "Project not found."}, status=404)
        if not revision_matches(request, project.draft_revision):
            return refusal(VisualReviewRefused("draft_revision_conflict"))
        if request.data:
            return Response({"error": "The server derives the review manifest."}, status=400)

        try:
            manifest, content = material(project)
            previous = latest_review(project)
            if previous and previous.manifest.get("draft_revision") == project.draft_revision:
                try:
                    current_material(project, previous)
                except VisualReviewRefused as exc:
                    if exc.code not in {"visual_review_material_changed", "visual_review_newer_moderation_block"}:
                        raise
                else:
                    if previous.status in {"open", "rejected"} or (
                        not previous.revoked_at and previous.expires_at and previous.expires_at > timezone.now()
                    ):
                        return Response(review_payload(previous))
            check_source(project, actor_id=request.user.pk)
            check_required_ocr(project, manifest, content)
            run = scan(project, manifest, content)
            verified, _ = material(project)
            if verified != manifest:
                raise VisualReviewRefused("visual_review_material_changed")
            manifest = {**manifest, "run_id": run.pk}
        except VisualReviewRefused as exc:
            return refusal(exc)
        review = VisualOutageReview.objects.create(
            project=project, run=run, requested_by=request.user, scope=manifest["scope"],
            manifest=manifest, manifest_hash=digest(manifest),
        )
        return Response(review_payload(review), status=201)


class StaffVisualOutageReviewView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def _get(self, request, project_id, review_id):
        project = Project.objects.select_for_update().filter(pk=project_id).first()
        if not project:
            return None, None, Response({"error": "Project not found."}, status=404)
        if not is_reviewer(request.user, project):
            return project, None, Response({"error": "Visual review permission required."}, status=403)
        review = VisualOutageReview.objects.select_related("run").filter(pk=review_id, project=project).first()
        if not review:
            return project, None, Response({"error": "Visual review not found."}, status=404)
        return project, review, None

    @transaction.atomic
    def get(self, request, project_id, review_id, asset_index=None, evidence=None):
        project, review, error = self._get(request, project_id, review_id)
        if error is not None:
            return error
        if asset_index is None and evidence is None:
            return Response(review_payload(review))
        try:
            manifest, content = current_material(project, review, completed=review.status == "approved" and not project.draft_data)
            headers = {"Cache-Control": "private, no-store"}
            if evidence:
                if review.scope not in static_pptx_review.STATIC_SCOPES:
                    return Response({"error": "Review evidence not found."}, status=404)
                if evidence == "source":
                    asset_index = -2
                    headers["Content-Disposition"] = f'attachment; filename="{manifest["source"]["name"]}"'
                    response = HttpResponse(
                        static_evidence(project, manifest, original=True),
                        content_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
                        headers=headers,
                    )
                else:
                    asset_index = -1
                    response = Response(static_evidence(project, manifest), headers=headers)
            elif 0 <= asset_index < len(content):
                response = HttpResponse(content[asset_index], content_type="image/png", headers=headers)
            else:
                return Response({"error": "Review asset not found."}, status=404)
        except VisualReviewRefused as exc:
            return refusal(exc)
        if review.status == "open" and request.method == "GET":
            key = str(request.user.pk)
            review.viewed_assets[key] = sorted({asset_index, *review.viewed_assets.get(key, [])})
            review.save(update_fields=["viewed_assets"])
        return response

    @transaction.atomic
    def post(self, request, project_id, review_id):
        project, review, error = self._get(request, project_id, review_id)
        if error is not None:
            return error
        decision = request.data.get("decision")
        reason = request.data.get("reason")
        if (
            decision not in ("approve", "reject", "revoke") or not isinstance(reason, str)
            or not reason.strip() or len(reason) > 2000 or set(request.data) - {"decision", "reason", "reviewed_all_assets"}
        ):
            return Response({"error": "A valid decision and reason are required."}, status=400)
        now = timezone.now()
        if decision == "revoke":
            if review.status != "approved" or review.revoked_at:
                return refusal(VisualReviewRefused("visual_review_not_active"))
            review.revoked_at = now
            review.revoked_by = request.user
            review.revocation_reason = reason.strip()
            review.save(update_fields=["revoked_at", "revoked_by", "revocation_reason"])
            return Response(review_payload(review))
        if review.status != "open":
            return refusal(VisualReviewRefused("visual_review_already_decided"))
        try:
            manifest, content = current_material(project, review)
            if decision == "approve":
                required = list(range(len(manifest["scenes"])))
                if review.scope in static_pptx_review.STATIC_SCOPES:
                    required = [-2, -1, *required]
                if request.data.get("reviewed_all_assets") is not True or review.viewed_assets.get(
                    str(request.user.pk), [],
                ) != required:
                    raise VisualReviewRefused("visual_review_evidence_incomplete")
                check_source(project, actor_id=request.user.pk)
                check_required_ocr(project, manifest, content)
                current_material(project, review)
        except VisualReviewRefused as exc:
            return refusal(exc)
        review.status = "approved" if decision == "approve" else "rejected"
        review.reviewer = request.user
        review.decided_at = now
        review.expires_at = decision_expiry(now) if decision == "approve" else None
        review.reason = reason.strip()
        review.save(update_fields=["status", "reviewer", "decided_at", "expires_at", "reason"])
        return Response(review_payload(review))
