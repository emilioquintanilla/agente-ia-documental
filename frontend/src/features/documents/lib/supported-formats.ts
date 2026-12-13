export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".xlsx",
  ".pptx",
  ".md",
  ".markdown",
  ".txt",
] as const;

export const SUPPORTED_DOCUMENT_ACCEPT =
  SUPPORTED_DOCUMENT_EXTENSIONS.join(",");

export const SUPPORTED_DOCUMENT_FORMATS_LABEL =
  "PDF, DOCX, XLSX, PPTX, MD o TXT";

export function isSupportedDocumentFile(
  file: { name?: string } | null,
): boolean {
  if (!file?.name) return false;
  const lowered = file.name.trim().toLowerCase();
  return SUPPORTED_DOCUMENT_EXTENSIONS.some((ext) => lowered.endsWith(ext));
}

export function isConvertibleOfficeOrPdfFile(
  file: { name?: string } | null,
): boolean {
  if (!file?.name) return false;
  const lowered = file.name.trim().toLowerCase();
  return (
    lowered.endsWith(".pdf") ||
    lowered.endsWith(".docx") ||
    lowered.endsWith(".xlsx") ||
    lowered.endsWith(".pptx")
  );
}
