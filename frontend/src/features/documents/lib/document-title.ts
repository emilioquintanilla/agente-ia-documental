export const MAX_DOCUMENT_TITLE_LENGTH = 180;
export const DOCUMENT_RENAMED_EVENT = "krondocs:document-renamed";

export interface DocumentRenamedDetail {
  documentId: string;
  filename: string;
}

const KNOWN_FILE_EXTENSIONS = new Set([
  ".pdf",
  ".docx",
  ".doc",
  ".xlsx",
  ".xls",
  ".pptx",
  ".ppt",
  ".md",
  ".markdown",
  ".txt",
  ".csv",
  ".tsv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".html",
  ".htm",
  ".rtf",
  ".odt",
  ".ods",
  ".odp",
  ".zip",
  ".tar",
  ".gz",
  ".exe",
  ".sh",
  ".bat",
  ".cmd",
  ".ps1",
  ".js",
  ".ts",
  ".py",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
]);

export function extractSafeExtension(filename: string): string {
  const trimmed = (filename || "").trim();
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === trimmed.length - 1) return "";
  const suffix = trimmed.slice(lastDot);
  if (suffix.length > 15) return "";
  const body = suffix.slice(1);
  if (!/^[a-zA-Z0-9]+$/.test(body)) return "";
  return suffix;
}

export function splitFilenameTitle(filename: string): {
  baseName: string;
  extension: string;
} {
  const trimmed = (filename || "").trim();
  const extension = extractSafeExtension(trimmed);
  if (!extension) {
    return { baseName: trimmed, extension: "" };
  }
  return {
    baseName: trimmed.slice(0, trimmed.length - extension.length),
    extension,
  };
}

export function validateDocumentTitleInput(
  rawTitle: string,
  currentFilename: string,
): { ok: true; normalized: string } | { ok: false; error: string } {
  const cleaned = (rawTitle || "").trim();
  if (!cleaned) {
    return {
      ok: false,
      error: "El título del documento no puede estar vacío.",
    };
  }
  if (
    cleaned.includes("/") ||
    cleaned.includes("\\") ||
    cleaned.includes("..")
  ) {
    return {
      ok: false,
      error: "El título contiene caracteres no permitidos (/, \\ o ..).",
    };
  }
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (code < 32 || code === 127) {
      return {
        ok: false,
        error: "El título contiene caracteres de control no permitidos.",
      };
    }
  }

  const origExt = extractSafeExtension(currentFilename);
  let candidate = cleaned;
  if (origExt) {
    if (cleaned.toLowerCase().endsWith(origExt.toLowerCase())) {
      const base = cleaned.slice(0, cleaned.length - origExt.length).trimEnd();
      if (!base || !base.replace(/\./g, "")) {
        return {
          ok: false,
          error: "El título del documento no puede estar vacío.",
        };
      }
      candidate = `${base}${origExt}`;
    } else {
      const typedExt = extractSafeExtension(cleaned).toLowerCase();
      if (
        typedExt &&
        KNOWN_FILE_EXTENSIONS.has(typedExt) &&
        typedExt !== origExt.toLowerCase()
      ) {
        return {
          ok: false,
          error: `No se puede cambiar la extensión original del archivo (${origExt}).`,
        };
      }
      if (!cleaned.replace(/\./g, "")) {
        return {
          ok: false,
          error: "El título del documento no puede estar vacío.",
        };
      }
      candidate = `${cleaned}${origExt}`;
    }
  } else if (!cleaned.replace(/\./g, "")) {
    return {
      ok: false,
      error: "El título del documento no puede estar vacío.",
    };
  }

  if (candidate.length > MAX_DOCUMENT_TITLE_LENGTH) {
    return {
      ok: false,
      error: `El título supera el máximo de ${MAX_DOCUMENT_TITLE_LENGTH} caracteres.`,
    };
  }

  return { ok: true, normalized: candidate };
}

export function emitDocumentRenamed(
  documentId: string,
  filename: string,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<DocumentRenamedDetail>(DOCUMENT_RENAMED_EVENT, {
      detail: { documentId, filename },
    }),
  );
}
