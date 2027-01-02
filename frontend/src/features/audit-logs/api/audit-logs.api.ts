import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";

export interface AuditLogEntry {
  audit_id: string;
  tenant_id: string | null;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  target_user_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AuditLogPage {
  total: number;
  limit: number;
  offset: number;
  items: AuditLogEntry[];
}

export async function fetchAuditLogs(
  authClient: MaybeClient,
  {
    action,
    resourceType,
    userId,
    limit = 25,
    offset = 0,
    signal,
  }: {
    action?: string;
    resourceType?: string;
    userId?: string;
    limit?: number;
    offset?: number;
    signal?: AbortSignal;
  } = {},
): Promise<AuditLogPage> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  if (action) params.set("action", action);
  if (resourceType) params.set("resource_type", resourceType);
  if (userId) params.set("user_id", userId);
  const raw = await requireClient(authClient)<AuditLogPage>(
    `/api/audit-logs/?${params.toString()}`,
    { method: "GET", ...(signal ? { signal } : {}) },
  );
  return {
    total: typeof raw?.total === "number" ? raw.total : 0,
    limit: typeof raw?.limit === "number" ? raw.limit : limit,
    offset: typeof raw?.offset === "number" ? raw.offset : offset,
    items: Array.isArray(raw?.items) ? raw.items : [],
  };
}
