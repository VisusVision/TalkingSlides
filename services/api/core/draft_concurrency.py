"""Serialize Studio edits and compare the revision before any side effects."""

from functools import wraps

from django.db import transaction
from django.db.models import F
from rest_framework.response import Response

from core.models import Project


def revision_matches(request, revision):
    return request.headers.get("X-Draft-Revision") == str(revision)


def draft_mutation(*, project_settings=False, render_only=False, allow_empty_render=False):
    def decorate(method):
        @wraps(method)
        @transaction.atomic
        def mutate(view, request, project_id, *args, **kwargs):
            from core.views import _can_manage_project, _studio_transcript_response_payload

            project = Project.objects.select_for_update().filter(pk=project_id).first()
            if project is None:
                return method(view, request, project_id, *args, **kwargs)
            if not _can_manage_project(request.user, project):
                return method(view, request, project_id, *args, **kwargs)

            settings_fields = {"tts_settings", "avatar_enabled", "avatar_runtime_settings"}
            requires_revision = not project_settings or bool(settings_fields.intersection(request.data))
            if requires_revision and not revision_matches(request, project.draft_revision):
                missing = request.headers.get("X-Draft-Revision") is None
                return Response(
                    {
                        **_studio_transcript_response_payload(project, request),
                        "code": "draft_revision_required" if missing else "draft_revision_conflict",
                        "error": (
                            "Read the current Studio draft before saving."
                            if missing else "Another change was saved. Reload the current draft before reapplying your edits."
                        ),
                    },
                    status=428 if missing else 409,
                )

            before = project.draft_revision
            changes_content = requires_revision and not render_only
            if changes_content:
                # An empty transcript patch can request a render of the existing saved revision.
                changes_content = not (
                    allow_empty_render
                    and request.data.get("trigger_rerender") is True and request.data.get("pages") == []
                )
            if changes_content:
                updated = Project.objects.filter(pk=project_id, draft_revision=before).update(
                    draft_revision=F("draft_revision") + 1,
                )
                if updated != 1:
                    return Response({"code": "draft_revision_conflict", "error": "Reload the saved draft."}, status=409)
            response = method(view, request, project_id, *args, **kwargs)
            if changes_content and response.status_code >= 400:
                current = Project.objects.get(pk=project_id)
                # Some existing save-and-render routes persist edits, then report a moderation refusal.
                if current.draft_data == project.draft_data:
                    Project.objects.filter(pk=project_id).update(draft_revision=before)
            if requires_revision and isinstance(response.data, dict):
                revision = Project.objects.values_list("draft_revision", flat=True).get(pk=project_id)
                response.data["draft_revision"] = revision
                response["X-Draft-Revision"] = str(revision)
            return response

        return mutate

    return decorate
