"""Organization-level workspace branding (Tenant.metadata) and admin SMTP status/test views."""

from __future__ import annotations

from django.conf import settings as django_settings
from django.core.mail import send_mail
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .audit_logs import record_audit_log
from .models import Tenant, TenantMembership
from .password_reset import is_smtp_configured


def _resolve_active_tenant(user) -> Tenant | None:
    membership = (
        TenantMembership.objects.select_related("tenant")
        .filter(user_id=str(user.pk), status="ACTIVE", tenant__status="ACTIVE")
        .order_by("role", "tenant__name")
        .first()
    )
    if membership is not None:
        return membership.tenant
    if user.is_superuser:
        return Tenant.objects.filter(status="ACTIVE").order_by("created_at").first()
    return None


def _is_tenant_admin_for(user, tenant: Tenant | None) -> bool:
    if user.is_superuser:
        return True
    if tenant is None:
        return False
    return TenantMembership.objects.filter(
        user_id=str(user.pk),
        tenant=tenant,
        role="TENANT_ADMIN",
        status="ACTIVE",
    ).exists()


class WorkspaceBrandingSerializer(serializers.Serializer):
    workspaceName = serializers.CharField(required=False, allow_blank=True, max_length=80)
    workspaceSubtitle = serializers.CharField(required=False, allow_blank=True, max_length=140)
    chatDisclaimer = serializers.CharField(required=False, allow_blank=True, max_length=240)
    quickPrompts = serializers.ListField(child=serializers.DictField(), required=False, max_length=8)


class SmtpStatusSerializer(serializers.Serializer):
    configured = serializers.BooleanField()
    host_hint = serializers.CharField(allow_null=True)
    port = serializers.IntegerField()
    from_email = serializers.CharField()
    origin_configured = serializers.BooleanField()


class SmtpTestResponseSerializer(serializers.Serializer):
    sent = serializers.BooleanField()
    recipient = serializers.CharField()
    detail = serializers.CharField()


@method_decorator(never_cache, name="dispatch")
class WorkspaceBrandingView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(tags=["Organización"], responses={200: WorkspaceBrandingSerializer})
    def get(self, request):
        tenant = _resolve_active_tenant(request.user)
        if tenant is None:
            return Response({}, status=status.HTTP_200_OK)
        meta = tenant.metadata if isinstance(tenant.metadata, dict) else {}
        branding = meta.get("branding") if isinstance(meta.get("branding"), dict) else {}
        return Response({"branding": branding, **branding}, status=status.HTTP_200_OK)

    @extend_schema(
        tags=["Organización"],
        request=WorkspaceBrandingSerializer,
        responses={200: WorkspaceBrandingSerializer},
    )
    def patch(self, request):
        tenant = _resolve_active_tenant(request.user)
        if tenant is None or not _is_tenant_admin_for(request.user, tenant):
            raise PermissionDenied("Solo administradores de la organización pueden actualizar la personalización.")
        raw_payload = request.data.get("branding") if isinstance(request.data, dict) and "branding" in request.data else request.data
        serializer = WorkspaceBrandingSerializer(data=raw_payload if isinstance(raw_payload, dict) else {}, partial=True)
        serializer.is_valid(raise_exception=True)
        meta = dict(tenant.metadata) if isinstance(tenant.metadata, dict) else {}
        if isinstance(raw_payload, dict) and len(raw_payload) == 0:
            current_branding = {}
        else:
            current_branding = dict(meta.get("branding")) if isinstance(meta.get("branding"), dict) else {}
            current_branding.update(serializer.validated_data)
        meta["branding"] = current_branding
        tenant.metadata = meta
        tenant.save(update_fields=["metadata", "updated_at"])
        record_audit_log(
            action="tenant_updated",
            resource_type="tenant",
            resource_id=tenant.tenant_id,
            actor_user_id=request.user.pk,
            tenant_id=tenant.tenant_id,
            metadata={"changed_fields": sorted(serializer.validated_data.keys())},
        )
        return Response({"branding": current_branding, **current_branding}, status=status.HTTP_200_OK)


@method_decorator(never_cache, name="dispatch")
class SmtpStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def _require_admin(self, user) -> Tenant | None:
        tenant = _resolve_active_tenant(user)
        if not _is_tenant_admin_for(user, tenant):
            raise PermissionDenied("Solo administradores pueden consultar el estado del correo SMTP.")
        return tenant

    @extend_schema(tags=["Administración"], responses={200: SmtpStatusSerializer})
    def get(self, request):
        self._require_admin(request.user)
        host = (getattr(django_settings, "EMAIL_HOST", "") or "").strip()
        origin = (getattr(django_settings, "PASSWORD_RESET_ORIGIN", "") or "").strip()
        cors_origins = getattr(django_settings, "CORS_ALLOWED_ORIGINS", []) or []
        return Response(
            {
                "configured": is_smtp_configured(),
                "host": host,
                "host_hint": host if host else None,
                "port": int(getattr(django_settings, "EMAIL_PORT", 587) or 587),
                "use_tls": bool(getattr(django_settings, "EMAIL_USE_TLS", True)),
                "from_email": getattr(django_settings, "DEFAULT_FROM_EMAIL", ""),
                "origin_configured": bool(origin and origin in cors_origins),
            },
            status=status.HTTP_200_OK,
        )

    @extend_schema(tags=["Administración"], responses={200: SmtpTestResponseSerializer})
    def post(self, request):
        self._require_admin(request.user)
        if not is_smtp_configured():
            return Response(
                {
                    "sent": False,
                    "recipient": request.user.email or "",
                    "detail": "El servidor SMTP aún no está configurado en las variables de entorno del servidor.",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        recipient = (request.user.email or "").strip()
        if not recipient:
            return Response(
                {
                    "sent": False,
                    "recipient": "",
                    "detail": "Tu cuenta administradora no tiene un correo electrónico registrado para recibir la prueba.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            send_mail(
                subject="KronDocs · Verificación de correo SMTP",
                message=(
                    "Este es un correo de verificación enviado desde la Consola de Administración de KronDocs. "
                    "La configuración SMTP está activa y operativa."
                ),
                from_email=django_settings.DEFAULT_FROM_EMAIL,
                recipient_list=[recipient],
                fail_silently=False,
            )
        except Exception:
            return Response(
                {
                    "sent": False,
                    "recipient": recipient,
                    "detail": "No se pudo completar el envío de prueba. Revisa las credenciales y el puerto SMTP en el servidor.",
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response(
            {
                "sent": True,
                "recipient": recipient,
                "detail": f"Correo de verificación enviado correctamente a {recipient}.",
            },
            status=status.HTTP_200_OK,
        )


class LogoutAllSessionsResponseSerializer(serializers.Serializer):
    revoked_sessions = serializers.IntegerField()
    detail = serializers.CharField()


@method_decorator(never_cache, name="dispatch")
class LogoutAllSessionsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(tags=["Autenticación"], responses={200: LogoutAllSessionsResponseSerializer})
    def post(self, request):
        from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

        revoked = 0
        for token in OutstandingToken.objects.filter(user=request.user):
            _, created = BlacklistedToken.objects.get_or_create(token=token)
            if created:
                revoked += 1
        tenant = _resolve_active_tenant(request.user)
        record_audit_log(
            action="auth.logout_all",
            resource_type="auth",
            resource_id=str(request.user.pk),
            actor_user_id=request.user.pk,
            tenant_id=tenant.tenant_id if tenant else None,
            metadata={"revoked_sessions": revoked},
        )
        return Response(
            {
                "revoked_sessions": revoked,
                "detail": "Se cerraron todas las sesiones activas de tu cuenta.",
            },
            status=status.HTTP_200_OK,
        )
