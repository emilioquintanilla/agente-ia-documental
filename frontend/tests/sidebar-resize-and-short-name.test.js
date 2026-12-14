import assert from "node:assert/strict";
import test from "node:test";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY,
  writeSidebarWidth,
} from "../src/shared/hooks/useSidebarWidth.ts";
import {
  formatShortUserName,
  getUserInitials,
  resolveUserDisplayIdentity,
  shortenFullName,
} from "../src/shared/utils/userDisplayName.ts";

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
  };
}

test("formatShortUserName formats first name + first surname from auth fields and handles particles", () => {
  assert.equal(
    formatShortUserName({
      firstName: "Ana María",
      lastName: "Pérez Gómez",
      username: "aperez",
    }),
    "Ana Pérez",
  );

  assert.equal(
    formatShortUserName({
      firstName: "Luis Fernando",
      lastName: "de la Cruz Soto",
      username: "lcruz",
    }),
    "Luis de la Cruz",
  );
});

test("formatShortUserName honors updated profile.additional_info.full_name over stale auth fields", () => {
  const identity = resolveUserDisplayIdentity(
    {
      firstName: "Carlos",
      lastName: "Ramírez",
      username: "cramirez",
    },
    {
      additional_info: {
        full_name: "Sofía Elena Navarro Díaz",
      },
    },
  );

  assert.equal(identity.fullName, "Sofía Elena Navarro Díaz");
  assert.equal(identity.shortName, "Sofía Navarro");
  assert.equal(identity.initials, "SN");
});

test("shortenFullName handles 1, 2, 3, and 4+ words plus Spanish surname particles", () => {
  assert.equal(shortenFullName("Lucía"), "Lucía");
  assert.equal(shortenFullName("Lucía Torres"), "Lucía Torres");
  assert.equal(shortenFullName("Carlos Pérez Gómez"), "Carlos Pérez");
  assert.equal(shortenFullName("Ana María Pérez Gómez"), "Ana Pérez");
  assert.equal(shortenFullName("Ana María de la Cruz Gómez"), "Ana de la Cruz");
  assert.equal(shortenFullName("Juan del Río"), "Juan del Río");
});

test("getUserInitials ignores Spanish particles when calculating the second initial", () => {
  assert.equal(getUserInitials("Ana Pérez"), "AP");
  assert.equal(getUserInitials("Ana de la Cruz"), "AC");
  assert.equal(getUserInitials("Juan del Río"), "JR");
  assert.equal(getUserInitials("Marta los Santos"), "MS");
  assert.equal(getUserInitials("Usuario"), "U");
  assert.equal(getUserInitials(""), "U");
});

test("clampSidebarWidth enforces [220, 420] bounds and storage helpers degrade safely", () => {
  assert.equal(clampSidebarWidth(100), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(220), 220);
  assert.equal(clampSidebarWidth(315.6), 316);
  assert.equal(clampSidebarWidth(900), SIDEBAR_MAX_WIDTH);
  assert.equal(clampSidebarWidth(Number.NaN), SIDEBAR_DEFAULT_WIDTH);

  const storage = makeMemoryStorage();
  assert.equal(readSidebarWidth(storage), SIDEBAR_DEFAULT_WIDTH);

  writeSidebarWidth(340, storage);
  assert.equal(readSidebarWidth(storage), 340);

  writeSidebarWidth(600, storage);
  assert.equal(readSidebarWidth(storage), SIDEBAR_MAX_WIDTH);

  storage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, "corrupted");
  assert.equal(readSidebarWidth(storage), SIDEBAR_DEFAULT_WIDTH);

  const brokenStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readSidebarWidth(brokenStorage), SIDEBAR_DEFAULT_WIDTH);
  assert.doesNotThrow(() => writeSidebarWidth(300, brokenStorage));
});
