"""Fail-open reader for tenant-scoped document parser tier configuration."""

from __future__ import annotations

import logging

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

DOCUMENT_PARSER_PROVIDER = "document_parser"


class ParserSettingsReaderPg:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_tenant_tier(self, tenant_id: str | None) -> str | None:
        clean_tenant = (tenant_id or "").strip()
        if not clean_tenant:
            return None
        try:
            with self._session.begin_nested():
                row = self._session.execute(
                    text(
                        """
                        SELECT config
                        FROM public.tenant_integrations
                        WHERE tenant_id = :tenant_id
                          AND provider = :provider
                          AND status = 'ENABLED'
                        LIMIT 1
                        """
                    ),
                    {"tenant_id": clean_tenant, "provider": DOCUMENT_PARSER_PROVIDER},
                ).mappings().first()
        except SQLAlchemyError:
            logger.warning(
                "Could not read document_parser tier for tenant '%s'; using server default tier (fail-open).",
                clean_tenant,
            )
            return None

        if row is None:
            return None
        config = row.get("config")
        if not isinstance(config, dict):
            return None
        raw_tier = config.get("tier")
        return str(raw_tier).strip().lower() if isinstance(raw_tier, str) and raw_tier.strip() else None
