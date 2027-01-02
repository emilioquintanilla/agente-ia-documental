"""Tests for email password recovery and AuthServices session hardening."""

import re
from urllib.parse import parse_qs, urlsplit

from django.contrib.auth.models import User
from django.core import mail
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .registration import RegisterRequestSerializer


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    EMAIL_HOST="smtp.example.test",
    PASSWORD_RESET_ORIGIN="https://app.example.test",
    CORS_ALLOWED_ORIGINS=["https://app.example.test"],
    DEFAULT_FROM_EMAIL="no-reply@example.test",
)
class PasswordResetAndHardeningTests(APITestCase):
    def setUp(self):
        cache.clear()
        mail.outbox.clear()
        self.user = User.objects.create_user(
            username="ana_synth",
            email="ana@example.test",
            password="InitialPassword123!",
            is_active=True,
        )

    @override_settings(EMAIL_HOST="")
    def test_without_smtp_returns_503_and_setup_status_reports_false_with_no_store(self):
        status_resp = self.client.get("/api/users/setup-status/")
        self.assertEqual(status_resp.status_code, 200)
        self.assertFalse(status_resp.json()["smtp_configured"])
        self.assertIn("no-store", status_resp.headers.get("Cache-Control", ""))

        req_resp = self.client.post(
            "/api/users/password-reset/request/",
            {"email": "ana@example.test"},
            format="json",
        )
        self.assertEqual(req_resp.status_code, 503)
        self.assertEqual(req_resp.json()["code"], "SMTP_NOT_CONFIGURED")
        self.assertIn("no-store", req_resp.headers.get("Cache-Control", ""))
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(PASSWORD_RESET_ORIGIN="https://evil.example.test")
    def test_origin_outside_cors_is_rejected_with_503(self):
        resp = self.client.post(
            "/api/users/password-reset/request/",
            {"email": "ana@example.test"},
            format="json",
        )
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "RESET_UNAVAILABLE")

    @override_settings(ALLOWED_HOSTS=["testserver", "attacker.example.test"])
    def test_recovery_link_uses_fragment_and_configured_origin_and_token_is_single_use(self):
        # Request with spoofed Host header must still build link strictly from PASSWORD_RESET_ORIGIN.
        req_resp = self.client.post(
            "/api/users/password-reset/request/",
            {"email": "ANA@example.test"},
            format="json",
            HTTP_HOST="attacker.example.test",
        )
        self.assertEqual(req_resp.status_code, 202)
        self.assertIn("no-store", req_resp.headers.get("Cache-Control", ""))
        self.assertEqual(len(mail.outbox), 1)

        body = mail.outbox[0].body
        match = re.search(r"https://[^\s]+", body)
        self.assertIsNotNone(match)
        parsed = urlsplit(match.group(0))
        self.assertEqual(f"{parsed.scheme}://{parsed.netloc}", "https://app.example.test")
        self.assertEqual(parsed.path, "/login")
        self.assertEqual(parsed.query, "")
        fragment_params = parse_qs(parsed.fragment)
        uid = int(fragment_params["uid"][0])
        token = fragment_params["token"][0]
        self.assertEqual(uid, self.user.pk)

        # Weak password rejected by Django validate_password
        weak = self.client.post(
            "/api/users/password-reset/confirm/",
            {"uid": uid, "token": token, "new_password": "password"},
            format="json",
        )
        self.assertEqual(weak.status_code, 400)

        # Valid confirmation updates password
        ok = self.client.post(
            "/api/users/password-reset/confirm/",
            {"uid": uid, "token": token, "new_password": "StrongNewPassword#2027"},
            format="json",
        )
        self.assertEqual(ok.status_code, 200)
        self.assertIn("no-store", ok.headers.get("Cache-Control", ""))
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("StrongNewPassword#2027"))

        # Reusing the same token must fail with INVALID_LINK
        reused = self.client.post(
            "/api/users/password-reset/confirm/",
            {"uid": uid, "token": token, "new_password": "AnotherStrongPass#2027"},
            format="json",
        )
        self.assertEqual(reused.status_code, 400)
        self.assertEqual(reused.json()["code"], "INVALID_LINK")

    def test_unknown_email_returns_identical_202_without_sending_mail(self):
        resp = self.client.post(
            "/api/users/password-reset/request/",
            {"email": "missing@example.test"},
            format="json",
        )
        self.assertEqual(resp.status_code, 202)
        self.assertEqual(len(mail.outbox), 0)

    def test_rate_limit_blocks_fourth_request_for_same_email(self):
        for _ in range(3):
            resp = self.client.post(
                "/api/users/password-reset/request/",
                {"email": "ana@example.test"},
                format="json",
            )
            self.assertEqual(resp.status_code, 202)
        throttled = self.client.post(
            "/api/users/password-reset/request/",
            {"email": "ana@example.test"},
            format="json",
        )
        self.assertEqual(throttled.status_code, 429)

    def test_length_limits_enforced_for_registration_and_recovery(self):
        long_email = f"{'a' * 245}@example.test"
        long_password = "P" * 129
        reg = RegisterRequestSerializer(
            data={"email": long_email, "password": long_password}
        )
        self.assertFalse(reg.is_valid())
        self.assertIn("email", reg.errors)
        self.assertIn("password", reg.errors)

        req_long = self.client.post(
            "/api/users/password-reset/request/",
            {"email": long_email},
            format="json",
        )
        self.assertEqual(req_long.status_code, 400)

        confirm_long = self.client.post(
            "/api/users/password-reset/confirm/",
            {"uid": self.user.pk, "token": "tok", "new_password": long_password},
            format="json",
        )
        self.assertEqual(confirm_long.status_code, 400)

    def test_logout_rejects_refresh_token_belonging_to_another_user(self):
        other = User.objects.create_user(
            username="carlos_synth",
            email="carlos@example.test",
            password="OtherPassword123!",
            is_active=True,
        )
        other_refresh = str(RefreshToken.for_user(other))
        self.client.force_authenticate(user=self.user)
        resp = self.client.post(
            "/api/users/logout/",
            {"refresh": other_refresh},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)
