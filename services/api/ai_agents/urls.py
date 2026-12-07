from django.urls import path

from .visual_outage_views import ProjectVisualOutageReviewView, StaffVisualOutageReviewView
from .views import (
    AdminModerationReviewRequestApproveView,
    AdminModerationReviewRequestDetailView,
    AdminModerationReviewRequestListView,
    AdminModerationReviewRequestRejectView,
    AdminModerationReviewRequestResponseView,
    AdminModerationReportActionView,
    AdminModerationReportListView,
    AdminProjectModerationActionView,
    AdminProjectModerationApproveView,
    AdminProjectModerationBlockView,
    AdminProjectModerationRequestChangesView,
    ProjectModerationAdminReviewRequestView,
    ProjectModerationPreviewView,
    ProjectModerationReportView,
    ProjectModerationRescanView,
    ProjectModerationSummaryView,
)

urlpatterns = [
    path("projects/<int:project_id>/visual-outage-review/", ProjectVisualOutageReviewView.as_view()),
    path("admin/projects/<int:project_id>/visual-outage-reviews/<int:review_id>/", StaffVisualOutageReviewView.as_view()),
    path(
        "admin/projects/<int:project_id>/visual-outage-reviews/<int:review_id>/assets/<int:asset_index>/",
        StaffVisualOutageReviewView.as_view(http_method_names=["get", "options"]),
    ),
    path(
        "admin/projects/<int:project_id>/visual-outage-reviews/<int:review_id>/source/",
        StaffVisualOutageReviewView.as_view(http_method_names=["get", "options"]), {"evidence": "source"},
    ),
    path(
        "admin/projects/<int:project_id>/visual-outage-reviews/<int:review_id>/evidence/",
        StaffVisualOutageReviewView.as_view(http_method_names=["get", "options"]), {"evidence": "notes"},
    ),
    path(
        "admin/moderation/review-requests/",
        AdminModerationReviewRequestListView.as_view(),
        name="admin-moderation-review-request-list",
    ),
    path(
        "admin/moderation/review-requests/<int:review_id>/",
        AdminModerationReviewRequestDetailView.as_view(),
        name="admin-moderation-review-request-detail",
    ),
    path(
        "admin/moderation/review-requests/<int:review_id>/approve/",
        AdminModerationReviewRequestApproveView.as_view(),
        name="admin-moderation-review-request-approve",
    ),
    path(
        "admin/moderation/review-requests/<int:review_id>/reject/",
        AdminModerationReviewRequestRejectView.as_view(),
        name="admin-moderation-review-request-reject",
    ),
    path(
        "admin/moderation/review-requests/<int:review_id>/response/",
        AdminModerationReviewRequestResponseView.as_view(),
        name="admin-moderation-review-request-response",
    ),
    path(
        "admin/moderation/projects/<int:project_id>/action/",
        AdminProjectModerationActionView.as_view(),
        name="admin-project-moderation-action",
    ),
    path(
        "moderation/reports/",
        AdminModerationReportListView.as_view(),
        name="moderation-report-list",
    ),
    path(
        "admin/moderation/reports/<int:report_id>/action/",
        AdminModerationReportActionView.as_view(),
        name="admin-moderation-report-action",
    ),
    path(
        "moderation/projects/<int:project_id>/block/",
        AdminProjectModerationBlockView.as_view(),
        name="moderation-project-block",
    ),
    path(
        "moderation/projects/<int:project_id>/approve/",
        AdminProjectModerationApproveView.as_view(),
        name="moderation-project-approve",
    ),
    path(
        "moderation/projects/<int:project_id>/request-changes/",
        AdminProjectModerationRequestChangesView.as_view(),
        name="moderation-project-request-changes",
    ),
    path(
        "projects/<int:project_id>/moderation/",
        ProjectModerationSummaryView.as_view(),
        name="project-moderation-summary",
    ),
    path(
        "projects/<int:project_id>/moderation-preview/<int:finding_id>/",
        ProjectModerationPreviewView.as_view(),
        name="project-moderation-preview",
    ),
    path(
        "projects/<int:project_id>/report/",
        ProjectModerationReportView.as_view(),
        name="project-moderation-report",
    ),
    path(
        "projects/<int:project_id>/moderation/rescan/",
        ProjectModerationRescanView.as_view(),
        name="project-moderation-rescan",
    ),
    path(
        "projects/<int:project_id>/moderation/request-admin-review/",
        ProjectModerationAdminReviewRequestView.as_view(),
        name="project-moderation-request-admin-review",
    ),
]
