import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from core.models import Project, TranscriptPage, UserProfile


@pytest.mark.django_db
def test_draft_mutations_compare_the_same_revision_across_routes():
    owner = get_user_model().objects.create_user(username="revision-owner")
    project = Project.objects.create(user=owner, title="Draft revision check")
    page = TranscriptPage.objects.create(project=project, page_key="s1-p1", narration_text="Active")
    first, second = APIClient(), APIClient()
    first.force_authenticate(owner)
    second.force_authenticate(owner)
    transcript = f"/api/v1/projects/{project.pk}/transcript/"
    scene = f"/api/v1/projects/{project.pk}/transcript-pages/{page.pk}/scene/"
    revision = first.get(transcript).data["draft_revision"]
    assert second.get(transcript).data["draft_revision"] == revision

    write = {"pages": [{"id": page.pk, "narration_text": "Saved narration"}], "draft_only": True}
    assert first.patch(transcript, write, format="json").status_code == 428
    saved = first.patch(transcript, write, format="json", HTTP_X_DRAFT_REVISION=str(revision))
    assert saved.status_code == 200
    assert saved.data["draft_revision"] == revision + 1

    stale = second.patch(
        scene, {"background_fit": "cover", "draft_only": True}, format="json", HTTP_X_DRAFT_REVISION=str(revision),
    )
    assert stale.status_code == 409
    assert stale.data["code"] == "draft_revision_conflict"
    assert stale.data["draft_revision"] == revision + 1
    assert stale.data["pages"][0]["narration_text"] == "Saved narration"
    project.refresh_from_db()
    page.refresh_from_db()
    assert project.draft_revision == revision + 1
    assert page.narration_text == "Active"


@pytest.mark.django_db
def test_legacy_publication_review_refuses_a_changed_draft():
    user_model = get_user_model()
    owner = user_model.objects.create_user(username="publication-owner")
    UserProfile.objects.create(user=owner, role="publisher")
    staff = user_model.objects.create_user(username="publication-reviewer", is_staff=True)
    project = Project.objects.create(user=owner, title="Review revision check", moderation_status="needs_admin_review")
    page = TranscriptPage.objects.create(project=project, page_key="s1-p1", narration_text="Earlier")
    publisher, reviewer = APIClient(), APIClient()
    publisher.force_authenticate(owner)
    reviewer.force_authenticate(staff)
    project_url = f"/api/v1/projects/{project.pk}/"
    review = publisher.post(f"{project_url}moderation/request-admin-review/", {}, format="json")
    assert review.status_code == 201
    revision = publisher.get(f"{project_url}transcript/").data["draft_revision"]
    saved = publisher.patch(
        f"{project_url}transcript/", {"pages": [{"id": page.pk, "narration_text": "Later"}], "draft_only": True},
        format="json", HTTP_X_DRAFT_REVISION=str(revision),
    )
    assert saved.status_code == 200
    decision = reviewer.post(
        f"/api/v1/admin/moderation/review-requests/{review.data['id']}/approve/",
        {"admin_response": "Approve earlier revision."}, format="json",
    )
    assert decision.status_code == 409
    assert decision.data["code"] == "stale_publication_review"
    project.refresh_from_db()
    assert project.moderation_status == "needs_admin_review"
    assert project.admin_review_requests.get(pk=review.data["id"]).status == "open"

    direct_approval = f"/api/v1/moderation/projects/{project.pk}/approve/"
    stale_direct = reviewer.post(
        direct_approval, {"reason": "Old editor revision."}, format="json", HTTP_X_DRAFT_REVISION=str(revision),
    )
    assert stale_direct.status_code == 409
    assert stale_direct.data["code"] == "stale_publication_review"
    current_direct = reviewer.post(
        direct_approval, {"reason": "Current editor revision."}, format="json", HTTP_X_DRAFT_REVISION=str(revision + 1),
    )
    assert current_direct.status_code == 200
    project.refresh_from_db()
    assert project.moderation_summary["publication_review_revision"] == revision + 1
    assert project.admin_review_requests.get(pk=review.data["id"]).status == "open"
