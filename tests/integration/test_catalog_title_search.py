import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from core.models import Category, Job, LessonProgress, Project


TURKISH_TITLE = "ÖRNEK: ÇIĞ, İŞ VE ÜÇ ÖLÇÜM"


@pytest.fixture
def catalog():
    owner = get_user_model().objects.create_user(username="catalog-owner")
    other_owner = get_user_model().objects.create_user(username="catalog-other")
    category = Category.objects.create(name="Experiments")
    other_category = Category.objects.create(name="Other experiments")

    def lesson(title, *, completed=True, **overrides):
        fields = {
            "user": owner,
            "category": category,
            "status": "ready",
            "moderation_status": "approved",
            "is_published": True,
            **overrides,
        }
        project = Project.objects.create(title=title, **fields)
        if completed:
            Job.objects.create(project=project, job_type="video_export", status="done")
        return project

    turkish = lesson(TURKISH_TITLE)
    lesson("قياس الظل")
    lesson(r"Indoor Shadows 100%_C\D")
    lesson("Eksik İş")
    lesson("Eksik ış")
    lesson("Mixed Çiçek Işığı")
    lesson(r"Indoor Shadows 100AXC\D")
    return lesson, turkish, other_owner, other_category


def _feed_ids(client, **filters):
    response = client.get("/api/v1/catalog/feed/", filters)
    assert response.status_code == 200
    return {item["id"] for section in response.data["sections"] for item in section["items"]}


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("query", "expected"),
    [
        (TURKISH_TITLE, TURKISH_TITLE),
        ("  örnek: çığ, iş ve üç ölçüm  ", TURKISH_TITLE),
        ("Çığ, iş ve ÜÇ", TURKISH_TITLE),
        ("ölçüm", TURKISH_TITLE),
        ("قياس الظل", "قياس الظل"),
        ("الظل", "قياس الظل"),
        (r"indoor shadows 100%_c\d", r"Indoor Shadows 100%_C\D"),
        (r"%_C\D", r"Indoor Shadows 100%_C\D"),
    ],
)
def test_catalog_feed_matches_complete_and_partial_titles(catalog, query, expected):
    assert _feed_ids(APIClient(), q=query) == {Project.objects.get(title=expected).id}


@pytest.mark.django_db
def test_catalog_feed_retains_dotted_and_dotless_lowercase_distinction(catalog):
    dotted = Project.objects.get(title="Eksik İş")
    dotless = Project.objects.get(title="Eksik ış")
    assert _feed_ids(APIClient(), q="eksik iş") == {dotted.id}
    assert _feed_ids(APIClient(), q="eksik ış") == {dotless.id}
    assert _feed_ids(APIClient(), q="Mixed ÇİÇEK IŞIĞI") == {
        Project.objects.get(title="Mixed Çiçek Işığı").id,
    }


@pytest.mark.django_db
def test_catalog_feed_applies_visibility_category_teacher_and_watch_filters(catalog):
    lesson, turkish, other_owner, other_category = catalog
    lesson(TURKISH_TITLE, is_published=False)
    lesson(TURKISH_TITLE, moderation_status="rejected")
    lesson(TURKISH_TITLE, status="pending")
    lesson(TURKISH_TITLE, completed=False)
    lesson(TURKISH_TITLE, category=other_category)
    lesson(TURKISH_TITLE, user=other_owner)

    client = APIClient()
    filters = {"q": "çığ", "category": turkish.category.slug, "teacher": turkish.user_id}
    assert _feed_ids(client, **filters) == {turkish.id}
    assert _feed_ids(client, **filters, watched=1) == set()

    learner = get_user_model().objects.create_user(username="catalog-learner")
    LessonProgress.objects.create(user=learner, project=turkish, progress_pct=12)
    client.force_authenticate(learner)
    assert _feed_ids(client, **filters, watched=1) == {turkish.id}
