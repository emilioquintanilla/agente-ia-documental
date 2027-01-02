from django.contrib.auth.models import User
from django.db import connection
from rest_framework.test import APITestCase

from .models import (
    AuditLog,
    Tenant,
    TenantArea,
    TenantGroup,
    TenantGroupPermission,
    TenantMembership,
    TenantUserGroup,
)


SHARED_MODELS = (
    Tenant,
    TenantArea,
    TenantMembership,
    TenantGroup,
    TenantGroupPermission,
    TenantUserGroup,
    AuditLog,
)


class UserManagementDirectoryTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        existing = set(connection.introspection.table_names())
        cls._created_models = []
        with connection.schema_editor() as editor:
            for model in SHARED_MODELS:
                if model._meta.db_table not in existing:
                    editor.create_model(model)
                    cls._created_models.append(model)

    @classmethod
    def tearDownClass(cls):
        with connection.schema_editor() as editor:
            for model in reversed(getattr(cls, "_created_models", [])):
                editor.delete_model(model)
        super().tearDownClass()

    def setUp(self):
        self.tenant = Tenant.objects.create(name="Organizacion Alfa", status="ACTIVE")
        self.other_tenant = Tenant.objects.create(name="Organizacion Beta", status="ACTIVE")

        self.area = TenantArea.objects.create(tenant=self.tenant, name="Operaciones")
        self.other_area = TenantArea.objects.create(tenant=self.other_tenant, name="Finanzas Beta")

        self.group_a = TenantGroup.objects.create(tenant=self.tenant, name="Editores")
        self.group_b = TenantGroup.objects.create(tenant=self.tenant, name="Auditores")
        self.other_group = TenantGroup.objects.create(tenant=self.other_tenant, name="Grupo Beta")

        self.superadmin = User.objects.create_superuser(
            username="super.admin",
            email="super@example.test",
            password="SuperPassword!2027",
        )
        self.super_membership = TenantMembership.objects.create(
            tenant=self.tenant, user_id=str(self.superadmin.pk), role="TENANT_ADMIN", status="ACTIVE"
        )

        self.admin = User.objects.create_user(
            username="admin.alfa",
            email="admin@example.test",
            first_name="Admin",
            last_name="Alfa",
            password="AdminPassword!2027",
        )
        self.admin_membership = TenantMembership.objects.create(
            tenant=self.tenant, user_id=str(self.admin.pk), role="TENANT_ADMIN", status="ACTIVE"
        )

        self.member = User.objects.create_user(
            username="sofia.gomez",
            email="sofia@example.test",
            first_name="Sofia",
            last_name="Gomez",
            password="MemberPassword!2027",
        )
        self.member_membership = TenantMembership.objects.create(
            tenant=self.tenant, user_id=str(self.member.pk), role="USER", status="ACTIVE"
        )

        self.other_member = User.objects.create_user(
            username="carlos.beta",
            email="carlos@example.test",
            password="OtherPassword!2027",
        )
        self.other_membership = TenantMembership.objects.create(
            tenant=self.other_tenant, user_id=str(self.other_member.pk), role="USER", status="ACTIVE"
        )

    def test_login_updates_last_login_and_crud_exposes_dates(self):
        self.assertIsNone(self.member.last_login)
        login_resp = self.client.post(
            "/api/users/login/",
            {"username": "sofia.gomez", "password": "MemberPassword!2027"},
            format="json",
        )
        self.assertEqual(login_resp.status_code, 200)
        self.member.refresh_from_db()
        self.assertIsNotNone(self.member.last_login)

        self.client.force_authenticate(user=self.admin)
        list_resp = self.client.get("/api/users/crud/")
        self.assertEqual(list_resp.status_code, 200)
        items = list_resp.json() if isinstance(list_resp.json(), list) else list_resp.json()["results"]
        sofia_row = next(item for item in items if item["username"] == "sofia.gomez")
        self.assertIsNotNone(sofia_row["last_login"])
        self.assertIsNotNone(sofia_row["date_joined"])

    def test_provision_accepts_initial_groups_and_normalizes_email(self):
        self.client.force_authenticate(user=self.admin)
        resp = self.client.post(
            "/api/users/tenant-memberships/provision/",
            {
                "tenant": self.tenant.pk,
                "username": "nuevo.miembro",
                "email": "  Nuevo@Example.TEST ",
                "first_name": "Nuevo",
                "last_name": "Miembro",
                "password": "StrongPassword#2027",
                "role": "LEADER",
                "area": self.area.pk,
                "group_ids": [self.group_a.pk],
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        created_user = User.objects.get(username="nuevo.miembro")
        self.assertEqual(created_user.email, "nuevo@example.test")
        self.assertTrue(
            TenantUserGroup.objects.filter(
                tenant=self.tenant, user_id=str(created_user.pk), group=self.group_a
            ).exists()
        )

        # Duplicate email rejected cleanly with 400
        dup = self.client.post(
            "/api/users/tenant-memberships/provision/",
            {
                "tenant": self.tenant.pk,
                "username": "otro.miembro",
                "email": "NUEVO@example.test",
                "password": "StrongPassword#2027",
                "role": "USER",
            },
            format="json",
        )
        self.assertEqual(dup.status_code, 400)

    def test_manage_updates_profile_role_area_groups_and_writes_audit(self):
        self.client.force_authenticate(user=self.admin)
        resp = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {
                "first_name": "Sofia Elena",
                "last_name": "Gomez Ruiz",
                "email": "  Sofia.Nueva@Example.TEST  ",
                "role": "LEADER",
                "area": self.area.pk,
                "group_ids": [self.group_a.pk, self.group_b.pk],
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertIn("no-store", resp.headers.get("Cache-Control", ""))
        self.member.refresh_from_db()
        self.member_membership.refresh_from_db()
        self.assertEqual(self.member.first_name, "Sofia Elena")
        self.assertEqual(self.member.email, "sofia.nueva@example.test")
        self.assertEqual(self.member_membership.role, "LEADER")
        self.assertEqual(self.member_membership.area_id, self.area.pk)
        self.assertEqual(
            set(
                TenantUserGroup.objects.filter(
                    tenant=self.tenant, user_id=str(self.member.pk)
                ).values_list("group_id", flat=True)
            ),
            {self.group_a.pk, self.group_b.pk},
        )
        self.assertTrue(
            AuditLog.objects.filter(
                action="tenant_user_updated", target_user_id=str(self.member.pk)
            ).exists()
        )
        self.assertTrue(
            AuditLog.objects.filter(
                action="tenant_user_groups_updated", target_user_id=str(self.member.pk)
            ).exists()
        )

        # Audit log endpoint supports user_id filter
        audit_resp = self.client.get(f"/api/audit-logs/?user_id={self.member.pk}")
        self.assertEqual(audit_resp.status_code, 200)
        self.assertGreaterEqual(audit_resp.json()["total"], 2)

    def test_manage_rejects_foreign_area_foreign_groups_and_foreign_membership(self):
        self.client.force_authenticate(user=self.admin)

        bad_area = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"area": self.other_area.pk},
            format="json",
        )
        self.assertEqual(bad_area.status_code, 400)

        bad_group = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"group_ids": [self.other_group.pk]},
            format="json",
        )
        self.assertEqual(bad_group.status_code, 400)

        foreign_membership = self.client.patch(
            f"/api/users/tenant-memberships/{self.other_membership.pk}/manage/",
            {"role": "LEADER"},
            format="json",
        )
        self.assertEqual(foreign_membership.status_code, 404)

    def test_anti_escalation_and_last_admin_lockout_protection(self):
        # Regular USER cannot access manage or reset-password
        self.client.force_authenticate(user=self.member)
        denied = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"role": "TENANT_ADMIN"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)

        # TENANT_ADMIN cannot modify or reset a superuser
        self.client.force_authenticate(user=self.admin)
        super_mod = self.client.patch(
            f"/api/users/tenant-memberships/{self.super_membership.pk}/manage/",
            {"is_active": False},
            format="json",
        )
        self.assertEqual(super_mod.status_code, 403)

        super_reset = self.client.post(
            f"/api/users/tenant-memberships/{self.super_membership.pk}/reset-password/",
            {"new_password": "AnotherStrongPass!2027"},
            format="json",
        )
        self.assertEqual(super_reset.status_code, 403)

        # Self-deactivation blocked
        self_deactivate = self.client.patch(
            f"/api/users/tenant-memberships/{self.admin_membership.pk}/manage/",
            {"is_active": False},
            format="json",
        )
        self.assertEqual(self_deactivate.status_code, 400)

        # Last active TENANT_ADMIN demotion blocked when superadmin membership is removed
        self.super_membership.delete()
        last_admin_demote = self.client.patch(
            f"/api/users/tenant-memberships/{self.admin_membership.pk}/manage/",
            {"role": "USER"},
            format="json",
        )
        self.assertEqual(last_admin_demote.status_code, 400)

    def test_deactivation_blocks_login_and_refresh_and_reactivation_restores_both(self):
        # First login to get a valid refresh token
        login_resp = self.client.post(
            "/api/users/login/",
            {"username": "sofia.gomez", "password": "MemberPassword!2027"},
            format="json",
        )
        self.assertEqual(login_resp.status_code, 200)
        refresh_token = login_resp.json()["refresh"]

        # Deactivate single-tenant user -> both membership.status and auth_user.is_active disabled
        self.client.force_authenticate(user=self.admin)
        deact = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"is_active": False},
            format="json",
        )
        self.assertEqual(deact.status_code, 200)
        self.member.refresh_from_db()
        self.member_membership.refresh_from_db()
        self.assertFalse(self.member.is_active)
        self.assertEqual(self.member_membership.status, "INACTIVE")

        # Login and refresh both fail for inactive user
        self.client.force_authenticate(user=None)
        failed_login = self.client.post(
            "/api/users/login/",
            {"username": "sofia.gomez", "password": "MemberPassword!2027"},
            format="json",
        )
        self.assertEqual(failed_login.status_code, 400)
        failed_refresh = self.client.post(
            "/api/users/token/refresh/",
            {"refresh": refresh_token},
            format="json",
        )
        self.assertEqual(failed_refresh.status_code, 401)

        # Reactivate -> restores both membership.status and auth_user.is_active
        self.client.force_authenticate(user=self.admin)
        react = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"is_active": True},
            format="json",
        )
        self.assertEqual(react.status_code, 200)
        self.member.refresh_from_db()
        self.member_membership.refresh_from_db()
        self.assertTrue(self.member.is_active)
        self.assertEqual(self.member_membership.status, "ACTIVE")

        # Multi-tenant deactivation preserves auth_user.is_active when another active membership exists
        TenantMembership.objects.create(
            tenant=self.other_tenant, user_id=str(self.member.pk), role="USER", status="ACTIVE"
        )
        deact_multi = self.client.patch(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/manage/",
            {"is_active": False},
            format="json",
        )
        self.assertEqual(deact_multi.status_code, 200)
        self.member.refresh_from_db()
        self.member_membership.refresh_from_db()
        self.assertEqual(self.member_membership.status, "INACTIVE")
        self.assertTrue(self.member.is_active)

    def test_assisted_password_reset_validates_policy_revokes_refresh_and_audits(self):
        login_resp = self.client.post(
            "/api/users/login/",
            {"username": "sofia.gomez", "password": "MemberPassword!2027"},
            format="json",
        )
        old_refresh = login_resp.json()["refresh"]

        self.client.force_authenticate(user=self.admin)
        weak = self.client.post(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/reset-password/",
            {"new_password": "password"},
            format="json",
        )
        self.assertEqual(weak.status_code, 400)

        ok = self.client.post(
            f"/api/users/tenant-memberships/{self.member_membership.pk}/reset-password/",
            {"new_password": "ResetStrongPass#2027"},
            format="json",
        )
        self.assertEqual(ok.status_code, 200)
        self.assertIn("no-store", ok.headers.get("Cache-Control", ""))

        # Previous refresh token is revoked
        self.client.force_authenticate(user=None)
        stale_refresh = self.client.post(
            "/api/users/token/refresh/",
            {"refresh": old_refresh},
            format="json",
        )
        self.assertEqual(stale_refresh.status_code, 401)

        # New password works
        new_login = self.client.post(
            "/api/users/login/",
            {"username": "sofia.gomez", "password": "ResetStrongPass#2027"},
            format="json",
        )
        self.assertEqual(new_login.status_code, 200)

        audit = AuditLog.objects.filter(
            action="tenant_user_password_reset", target_user_id=str(self.member.pk)
        ).first()
        self.assertIsNotNone(audit)
        self.assertNotIn("ResetStrongPass#2027", str(audit.metadata))
