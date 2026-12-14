export interface UserNameLike {
  firstName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
  username?: string | null;
}

export interface ProfileNameLike {
  additional_info?: Record<string, unknown> | null;
}

export interface ResolvedUserDisplayIdentity {
  shortName: string;
  fullName: string;
  initials: string;
}

const SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "la",
  "las",
  "los",
  "da",
  "do",
  "dos",
  "das",
  "y",
  "e",
]);

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function isParticle(word: string): boolean {
  return SURNAME_PARTICLES.has(word.toLocaleLowerCase("es"));
}

/**
 * Groups consecutive Spanish/Romance particles with the following word into name units.
 * Example: "Ana María de la Cruz Gómez" -> ["Ana", "María", "de la Cruz", "Gómez"].
 */
function groupNameUnits(words: string[]): string[] {
  const units: string[] = [];
  let index = 0;

  while (index < words.length) {
    const current = words[index];
    if (isParticle(current) && index + 1 < words.length) {
      const grouped = [current];
      let next = index + 1;
      while (next < words.length - 1 && isParticle(words[next])) {
        grouped.push(words[next]);
        next += 1;
      }
      grouped.push(words[next]);
      units.push(grouped.join(" "));
      index = next + 1;
    } else {
      units.push(current);
      index += 1;
    }
  }

  return units;
}

function extractFirstSurname(lastName: string): string {
  const words = normalizeWhitespace(lastName).split(" ").filter(Boolean);
  if (words.length === 0) return "";
  const units = groupNameUnits(words);
  return units[0] || words[0];
}

export function shortenFullName(rawFullName: string): string {
  const cleaned = normalizeWhitespace(rawFullName);
  if (!cleaned) return "";

  const words = cleaned.split(" ").filter(Boolean);
  if (words.length <= 2) return words.join(" ");

  const units = groupNameUnits(words);
  if (units.length <= 2) {
    return units.join(" ");
  }
  if (units.length === 3) {
    return `${units[0]} ${units[1]}`;
  }
  // 4 or more units (e.g. "Ana María Pérez Gómez" or "Ana María de la Cruz Gómez"):
  // first name + first surname (unit index 2).
  return `${units[0]} ${units[2]}`;
}

export function formatShortUserName(
  user?: UserNameLike | null,
  profile?: ProfileNameLike | null,
): string {
  const profileFullName =
    typeof profile?.additional_info?.full_name === "string"
      ? normalizeWhitespace(profile.additional_info.full_name)
      : "";
  const authFirst = normalizeWhitespace(user?.firstName || "");
  const authLast = normalizeWhitespace(user?.lastName || "");
  const authCombined = normalizeWhitespace(
    [authFirst, authLast].filter(Boolean).join(" "),
  );

  // Precedence rule: if profile.additional_info.full_name was edited by the user
  // and differs from auth firstName+lastName, honor the updated profile full_name.
  if (profileFullName) {
    const matchesAuthParts =
      Boolean(authFirst && authLast) &&
      profileFullName.toLocaleLowerCase("es") ===
        authCombined.toLocaleLowerCase("es");

    if (matchesAuthParts) {
      const firstGiven = authFirst.split(" ")[0] || "";
      const firstSurname = extractFirstSurname(authLast);
      return [firstGiven, firstSurname].filter(Boolean).join(" ") || "Usuario";
    }
    return shortenFullName(profileFullName);
  }

  if (authFirst && authLast) {
    const firstGiven = authFirst.split(" ")[0] || "";
    const firstSurname = extractFirstSurname(authLast);
    return [firstGiven, firstSurname].filter(Boolean).join(" ") || "Usuario";
  }

  const displayName = normalizeWhitespace(user?.displayName || "");
  if (displayName) {
    return shortenFullName(displayName);
  }

  if (authFirst) {
    return shortenFullName(authFirst);
  }

  const username = normalizeWhitespace(user?.username || "");
  if (username) return username;

  return "Usuario";
}

export function getUserInitials(displayName: string): string {
  const cleaned = normalizeWhitespace(displayName);
  if (!cleaned) return "U";

  const words = cleaned.split(" ").filter(Boolean);
  const meaningful = words.filter((word) => !isParticle(word));
  const source = meaningful.length > 0 ? meaningful : words;

  if (source.length === 1) {
    return source[0][0].toLocaleUpperCase("es");
  }

  return `${source[0][0]}${source[1][0]}`.toLocaleUpperCase("es");
}

export function resolveUserDisplayIdentity(
  user?: UserNameLike | null,
  profile?: ProfileNameLike | null,
): ResolvedUserDisplayIdentity {
  const profileFullName =
    typeof profile?.additional_info?.full_name === "string"
      ? normalizeWhitespace(profile.additional_info.full_name)
      : "";
  const authCombined = normalizeWhitespace(
    [user?.firstName || "", user?.lastName || ""].filter(Boolean).join(" "),
  );
  const fullName =
    profileFullName ||
    authCombined ||
    normalizeWhitespace(user?.displayName || "") ||
    normalizeWhitespace(user?.username || "") ||
    "Usuario";

  const shortName = formatShortUserName(user, profile);
  const initials = getUserInitials(shortName);

  return { shortName, fullName, initials };
}
