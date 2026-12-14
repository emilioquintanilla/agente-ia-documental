import type { AuthUser } from "@/entities/auth/model/types.ts";
import type { Profile } from "@/features/profile/model/types.ts";

function isLikelyRigidUsername(candidate: string, username?: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return true;
  if (
    username &&
    trimmed.toLowerCase() === username.trim().toLowerCase() &&
    (trimmed === trimmed.toUpperCase() ||
      /[_\d.]/.test(trimmed) ||
      !trimmed.includes(" "))
  ) {
    return true;
  }
  // Reject rigid ALL-CAPS handles (e.g. "USERHANDLE") or system handles with digits/underscores
  if (/^[A-Z0-9_.-]{4,}$/.test(trimmed)) return true;
  if (/[_\d]/.test(trimmed)) return true;
  return false;
}

function toNaturalNameCase(word: string): string {
  const clean = word.trim();
  if (!clean) return "";
  return (
    clean[0].toLocaleUpperCase("es") + clean.slice(1).toLocaleLowerCase("es")
  );
}

export function extractGreetingFirstName(
  user?: AuthUser | null,
  profile?: Profile | null,
): string {
  const username = user?.username || "";

  const explicitFirst = (user?.firstName || "").trim();
  if (explicitFirst && !isLikelyRigidUsername(explicitFirst, username)) {
    return toNaturalNameCase(explicitFirst.split(/\s+/)[0]);
  }

  const profileFullName =
    typeof profile?.additional_info?.full_name === "string"
      ? profile.additional_info.full_name.trim()
      : "";
  if (profileFullName && !isLikelyRigidUsername(profileFullName, username)) {
    const firstWord = profileFullName.split(/\s+/)[0];
    if (firstWord && !isLikelyRigidUsername(firstWord, username)) {
      return toNaturalNameCase(firstWord);
    }
  }

  const displayName = (user?.displayName || "").trim();
  if (displayName && !isLikelyRigidUsername(displayName, username)) {
    const firstWord = displayName.split(/\s+/)[0];
    if (firstWord && !isLikelyRigidUsername(firstWord, username)) {
      return toNaturalNameCase(firstWord);
    }
  }

  return "";
}

export function buildPersonalizedGreeting(
  user?: AuthUser | null,
  profile?: Profile | null,
  now: Date = new Date(),
): string {
  const hour = now.getHours();
  const salutation =
    hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
  const firstName = extractGreetingFirstName(user, profile);
  return firstName ? `${salutation}, ${firstName}` : salutation;
}
