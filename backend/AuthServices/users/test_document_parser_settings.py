import os
from unittest.mock import patch

from django.contrib.auth.models import User
from django.db import connection
from rest_framework.test import APITestCase

from users.models import (
    AuditLog,
    Tenant,
    TenantArea,
    TenantGroup,
    TenantGroupPermission,
    TenantIntegration,
    TenantMembership,
    TenantUserGroup,
)


class DocumentParserSettingsApiTests(APITestCase):
    unmanaged_models = (
        Tenant,
        TenantArea,
        TenantMembership,
        TenantGroup,
        TenantGroupPermission,
        TenantUserGroup,
        TenantIntegration,
        AuditLog,
    )

    @classmethod
    def setUpClass(cls):
        with connection.schema_editor() as schema:
            for model in cls.unmanaged_models:
                schema.create_model(model)
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        with connection.schema_editor() as schema:
            for model in reversed(cls.unmanaged_models):
                schema.delete_model(model)

    def setUp(self):
        self.tenant = Tenant.objects.create(name="Synthetic Org")
        self.admin = User.objects.create_user("parser_admin", "pa@synthetic.local", "StrongPass!23456")
        self.user = User.objects.create_user("parser_user", "pu@synthetic.local", "StrongPass!23456")
        TenantMembership.objects.create(tenant=self.tenant, user_id=str(self.admin.id), role="TENANT_ADMIN")
        TenantMembership.objects.create(tenant=self.tenant, user_id=str(self.user.id), role="USER")

    def test_regular_user_cannot_read_or_update_document_parser_settings(self):
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/integrations/document-parser/").status_code, 403)
        self.assertEqual(
            self.client.patch("/api/integrations/document-parser/", {"tier": "basic"}, format="json").status_code,
            403,
        )

    @patch.dict(os.environ, {"DOCUMENT_PARSER_DEFAULT_TIER": "flash", "DOCUMENT_PARSER_MAX_TIER": "basic"}, clear=False)
    def test_admin_reads_defaults_updates_allowed_tier_and_respects_hardware_lock(self):
        self.client.force_authenticate(self.admin)

        res = self.client.get("/api/integrations/document-parser/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["tier"], "flash")
        self.assertEqual(res.data["max_tier"], "basic")
        self.assertEqual(res.data["office_tier"], "flash")
        options_by_id = {opt["id"]: opt for opt in res.data["options"]}
        self.assertTrue(options_by_id["flash"]["available"])
        self.assertTrue(options_by_id["basic"]["available"])
        self.assertFalse(options_by_id["standard"]["available"])
        self.assertTrue(options_by_id["standard"]["locked_reason"])

        # Switch to basic (allowed under max_tier=basic)
        ok = self.client.patch("/api/integrations/document-parser/", {"tier": "basic"}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.data["tier"], "basic")

        stored = TenantIntegration.objects.get(tenant=self.tenant, provider="document_parser")
        self.assertEqual(stored.config.get("tier"), "basic")
        self.assertIsNone(stored.secrets_encrypted)

        # Reject standard when max_tier=basic
        locked = self.client.patch("/api/integrations/document-parser/", {"tier": "standard"}, format="json")
        self.assertEqual(locked.status_code, 400)
        self.assertEqual(locked.data["code"], "TIER_LOCKED_BY_HARDWARE")
        self.assertEqual(locked.data["max_tier"], "basic")

        # Reject unsupported tier 'advanced'
        invalid = self.client.patch("/api/integrations/document-parser/", {"tier": "advanced"}, format="json")
        self.assertEqual(invalid.status_code, 400)

    @patch.dict(os.environ, {"DOCUMENT_PARSER_MAX_TIER": "standard"}, clear=False)
    def test_standard_tier_unlocked_when_server_hardware_permits(self):
        self.client.force_authenticate(self.admin)
        ok = self.client.patch("/api/integrations/document-parser/", {"tier": "standard"}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.data["tier"], "standard")
        options_by_id = {opt["id"]: opt for opt in ok.data["options"]}
        self.assertTrue(options_by_id["standard"]["available"])
