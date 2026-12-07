"""Validate an explicit storage selection before the local API starts."""
import boto3
import botocore.session
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from core.storage_adapter import S3StorageAdapter, StorageConfigurationError, StoragePathTraversalError, get_storage_adapter


class Command(BaseCommand):
    help = "Check storage selection and, for S3, verify access to the configured bucket."
    requires_system_checks = []

    def handle(self, *args, **options):
        try:
            if settings.STORAGE_BACKEND != "s3":
                get_storage_adapter()
                return

            session = botocore.session.Session()
            session.set_default_client_config(
                Config(connect_timeout=3, read_timeout=3, retries={"total_max_attempts": 1})
            )
            adapter = S3StorageAdapter(session=boto3.Session(botocore_session=session))
            adapter.client.head_bucket(Bucket=adapter.bucket_name)
        except StorageConfigurationError as exc:
            raise CommandError(str(exc)) from None
        except (BotoCoreError, ClientError, StoragePathTraversalError, ValueError):
            raise CommandError(
                "S3 storage check failed. Verify the endpoint, TLS settings, credentials and bucket access."
            ) from None
