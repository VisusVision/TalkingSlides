"""Integration test client for sequential Studio workflows."""

import re

from django.test import TestCase
from rest_framework.test import APIClient, APIRequestFactory

_PROJECT_PATH = re.compile(r"/api/v1/projects/(\d+)/(?:$|transcript|cover/|background/|draft/|rerender/)")


class StudioContractClient(APIClient):
    """Read the current draft as an editor would before a sequential edit.

    Race and stale-snapshot tests use independent clients and explicit revisions.
    """

    def generic(self, method, path, *args, **kwargs):
        match = _PROJECT_PATH.match(path)
        if match and method in {"PATCH", "POST", "DELETE"} and "HTTP_X_DRAFT_REVISION" not in kwargs:
            snapshot = self.get(f"/api/v1/projects/{match[1]}/transcript/")
            if snapshot.status_code == 200:
                kwargs["HTTP_X_DRAFT_REVISION"] = str(snapshot.data["draft_revision"])
            # Django's integration test transaction rolls back after each test.
            # In production the outer mutation commits before dispatch.
            with TestCase.captureOnCommitCallbacks(execute=True):
                return super().generic(method, path, *args, **kwargs)
        return super().generic(method, path, *args, **kwargs)

class StudioContractRequestFactory(APIRequestFactory):
    """Supply the fixture's version for direct view tests."""

    def generic(self, method, path, *args, **kwargs):
        from core.models import Project

        match = _PROJECT_PATH.match(path)
        if match and method in {"PATCH", "POST", "DELETE"} and "HTTP_X_DRAFT_REVISION" not in kwargs:
            revision = Project.objects.filter(pk=match[1]).values_list("draft_revision", flat=True).first()
            if revision is not None:
                kwargs["HTTP_X_DRAFT_REVISION"] = str(revision)
        return super().generic(method, path, *args, **kwargs)
