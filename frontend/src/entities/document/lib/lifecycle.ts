export type LifecycleStatusCode = "DRAFT" | "ACTIVE" | "SUPERSEDED";

export function normalizeLifecycleStatus(
  status?: string | null,
): LifecycleStatusCode {
  const normalized = (status || "ACTIVE").trim().toUpperCase();
  if (normalized === "DRAFT") return "DRAFT";
  if (normalized === "SUPERSEDED") return "SUPERSEDED";
  return "ACTIVE";
}

export function formatLifecycleLabel(status?: string | null): string {
  switch (normalizeLifecycleStatus(status)) {
    case "DRAFT":
      return "Borrador";
    case "SUPERSEDED":
      return "Obsoleto";
    default:
      return "Vigente";
  }
}

export function formatVersionBadge(
  versionNumber?: number | null,
  lifecycleStatus?: string | null,
): string {
  const version =
    typeof versionNumber === "number" && versionNumber >= 1 ? versionNumber : 1;
  return `v${version} · ${formatLifecycleLabel(lifecycleStatus)}`;
}

export function lifecycleBadgeClass(status?: string | null): string {
  switch (normalizeLifecycleStatus(status)) {
    case "DRAFT":
      return "lifecycle-badge lifecycle-draft";
    case "SUPERSEDED":
      return "lifecycle-badge lifecycle-superseded";
    default:
      return "lifecycle-badge lifecycle-active";
  }
}

export function isNonActiveLifecycle(status?: string | null): boolean {
  return normalizeLifecycleStatus(status) !== "ACTIVE";
}
