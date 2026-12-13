"""Tenant-scoped document conversion tier settings (MinerU local tiers + hardware lock)."""

from __future__ import annotations

import os
from datetime import datetime, timezone

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .ai_integrations import _resolve_target_tenant
from .audit_logs import record_audit_log
from .login_protection import audit_auth_event
from .models import TenantIntegration

DOCUMENT_PARSER_PROVIDER = "document_parser"
PARSER_TIER_ORDER = ("flash", "basic", "standard")
PARSER_TIER_RANK = {tier: idx for idx, tier in enumerate(PARSER_TIER_ORDER)}
DEFAULT_PARSER_TIER = "flash"
DEFAULT_MAX_PARSER_TIER = "basic"


def get_server_max_parser_tier() -> str:
    raw = (os.environ.get("DOCUMENT_PARSER_MAX_TIER") or DEFAULT_MAX_PARSER_TIER).strip().lower()
    return raw if raw in PARSER_TIER_RANK else DEFAULT_MAX_PARSER_TIER


def get_server_default_parser_tier(max_tier: str | None = None) -> str:
    effective_max = max_tier or get_server_max_parser_tier()
    raw = (os.environ.get("DOCUMENT_PARSER_DEFAULT_TIER") or DEFAULT_PARSER_TIER).strip().lower()
    if raw not in PARSER_TIER_RANK:
        raw = DEFAULT_PARSER_TIER
    if PARSER_TIER_RANK[raw] > PARSER_TIER_RANK[effective_max]:
        return effective_max
    return raw


def _build_tier_options(max_tier: str) -> list[dict]:
    max_rank = PARSER_TIER_RANK[max_tier]
    return [
        {
            "id": "flash",
            "label": "Rápido (flash)",
            "description": (
                "Ideal para archivos Office (.docx, .xlsx, .pptx) y PDFs digitales limpios con consumo mínimo de RAM."
            ),
            "available": True,
            "locked_reason": None,
        },
        {
            "id": "basic",
            "label": "Equilibrado con OCR y tablas (basic)",
            "description": (
                "Motor ONNX 100 % local para PDFs complejos, tablas estructuradas y páginas escaneadas."
            ),
            "available": max_rank >= PARSER_TIER_RANK["basic"],
            "locked_reason": (
                None
                if max_rank >= PARSER_TIER_RANK["basic"]
                else f"Bloqueado por la política de hardware del servidor (DOCUMENT_PARSER_MAX_TIER={max_tier})."
            ),
        },
        {
            "id": "standard",
            "label": "Máxima precisión (standard)",
            "description": (
                "Modelo local de alta precisión para servidores institucionales (8–16 GB de RAM o GPU dedicada)."
            ),
            "available": max_rank >= PARSER_TIER_RANK["standard"],
            "locked_reason": (
                None
                if max_rank >= PARSER_TIER_RANK["standard"]
                else (
                    "Deshabilitado en este servidor: requiere hardware institucional (8–16 GB RAM o GPU) "
                    f"y DOCUMENT_PARSER_MAX_TIER=standard (actual: {max_tier})."
                )
            ),
        },
    ]


def _serialize_document_parser_settings(integration: TenantIntegration | None) -> dict:
    max_tier = get_server_max_parser_tier()
    default_tier = get_server_default_parser_tier(max_tier)
    config = dict((integration.config if integration else None) or {})
    raw_stored = str(config.get("tier") or "").strip().lower()
    configured_tier = raw_stored if raw_stored in PARSER_TIER_RANK else default_tier
    effective_tier = (
        configured_tier
        if PARSER_TIER_RANK[configured_tier] <= PARSER_TIER_RANK[max_tier]
        else max_tier
    )
    return {
        "provider": DOCUMENT_PARSER_PROVIDER,
        "engine": "mineru",
        "tier": effective_tier,
        "configured_tier": configured_tier,
        "default_tier": default_tier,
        "max_tier": max_tier,
        "office_tier": "flash",
        "options": _build_tier_options(max_tier),
        "updated_at": integration.updated_at.isoformat() if integration and integration.updated_at else None,
    }


class DocumentParserOptionSerializer(serializers.Serializer):
    id = serializers.CharField()
    label = serializers.CharField()
    description = serializers.CharField()
    available = serializers.BooleanField()
    locked_reason = serializers.CharField(allow_null=True)


class DocumentParserSettingsResponseSerializer(serializers.Serializer):
    provider = serializers.CharField()
    engine = serializers.CharField()
    tier = serializers.CharField()
    configured_tier = serializers.CharField()
    default_tier = serializers.CharField()
    max_tier = serializers.CharField()
    office_tier = serializers.CharField()
    options = DocumentParserOptionSerializer(many=True)
    updated_at = serializers.CharField(allow_null=True)


class DocumentParserSettingsPatchSerializer(serializers.Serializer):
    tier = serializers.ChoiceField(choices=list(PARSER_TIER_ORDER))


class DocumentParserSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        tags=["Integraciones IA"],
        responses={200: DocumentParserSettingsResponseSerializer},
    )
    def get(self, request):
        tenant = _resolve_target_tenant(request.user)
        integration = TenantIntegration.objects.filter(
            tenant=tenant,
            provider=DOCUMENT_PARSER_PROVIDER,
        ).first()
        return Response(_serialize_document_parser_settings(integration), status=status.HTTP_200_OK)

    @extend_schema(
        tags=["Integraciones IA"],
        request=DocumentParserSettingsPatchSerializer,
        responses={
            200: DocumentParserSettingsResponseSerializer,
            400: OpenApiResponse(description="Nivel inválido o bloqueado por DOCUMENT_PARSER_MAX_TIER."),
        },
    )
    def patch(self, request):
        tenant = _resolve_target_tenant(request.user)
        serializer = DocumentParserSettingsPatchSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        requested_tier = serializer.validated_data["tier"]

        max_tier = get_server_max_parser_tier()
        if PARSER_TIER_RANK[requested_tier] > PARSER_TIER_RANK[max_tier]:
            return Response(
                {
                    "detail": (
                        f"El nivel '{requested_tier}' no está habilitado en este servidor "
                        f"(límite máximo de hardware: '{max_tier}')."
                    ),
                    "code": "TIER_LOCKED_BY_HARDWARE",
                    "max_tier": max_tier,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        now = datetime.now(timezone.utc)
        integration, _ = TenantIntegration.objects.get_or_create(
            tenant=tenant,
            provider=DOCUMENT_PARSER_PROVIDER,
            defaults={"status": "ENABLED", "config": {"tier": requested_tier}},
        )
        config = dict(integration.config or {})
        config["tier"] = requested_tier
        integration.status = "ENABLED"
        integration.config = config
        integration.secrets_encrypted = None
        integration.updated_by_user_id = str(request.user.id)
        integration.updated_at = now
        integration.save(
            update_fields=["status", "config", "secrets_encrypted", "updated_by_user_id", "updated_at"]
        )

        audit_auth_event(
            "ai_settings_write",
            actor_id=request.user.pk,
            tenant_id=tenant.tenant_id,
            provider=DOCUMENT_PARSER_PROVIDER,
            action="patch_document_parser_tier",
            tier=requested_tier,
            result="ok",
        )
        try:
            record_audit_log(
                action="ai_settings_write",
                resource_type="tenant_integration",
                resource_id=integration.integration_id,
                actor_user_id=request.user.pk,
                tenant_id=tenant.tenant_id,
                metadata={
                    "provider": DOCUMENT_PARSER_PROVIDER,
                    "sub_action": "patch_document_parser_tier",
                    "tier": requested_tier,
                },
            )
        except Exception:
            pass
        return Response(_serialize_document_parser_settings(integration), status=status.HTTP_200_OK)
