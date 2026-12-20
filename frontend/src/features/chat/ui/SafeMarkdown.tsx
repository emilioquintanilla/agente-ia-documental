import type { Source } from "@/entities/conversation/model/types.ts";
import type { ReactNode } from "react";

interface InlineOptions {
  onCitationClick?: (sourceIndex: number) => void;
  sourceCount?: number;
  sources?: Source[];
}

const MAX_EXPANDED_CITATION_RANGE = 12;

const DAGGER_PREFIX_PATTERN = String.raw`(?:\d+(?::\d+)?\s*†\s*)?`;
const SOURCE_WORD_PATTERN = String.raw`${DAGGER_PREFIX_PATTERN}Fuentes?:?\s*#?`;
const RANGE_SEP_PATTERN = String.raw`(?:[-‑‒–—−]|\b(?:a|al)\b)`;
const CITATION_ITEM_PATTERN = String.raw`\d+(?:\s*${RANGE_SEP_PATTERN}\s*(?:${SOURCE_WORD_PATTERN})?\d+)?`;
const CITATION_SPEC_PATTERN = String.raw`${CITATION_ITEM_PATTERN}(?:\s*(?:[,;]|\by\b)\s*(?:${SOURCE_WORD_PATTERN})?${CITATION_ITEM_PATTERN})*`;
const CITATION_TOKEN_PATTERN = String.raw`(?:\[|【)\s*${SOURCE_WORD_PATTERN}(${CITATION_SPEC_PATTERN})\s*(?:\]|】)`;

const CITATION_ONLY_LINE_RE = new RegExp(
  String.raw`^(?:(?:\[|【)\s*${SOURCE_WORD_PATTERN}${CITATION_SPEC_PATTERN}\s*(?:\]|】)\s*)+$`,
  "i",
);

const INLINE_TOKEN_PATTERN =
  String.raw`(${CITATION_TOKEN_PATTERN}|<br\s*\/?>|` +
  "`([^`\\n]+)`" +
  String.raw`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*)`;

const SOURCE_PREFIX_RE = new RegExp(String.raw`^${SOURCE_WORD_PATTERN}`, "i");
const RANGE_PART_RE = new RegExp(
  String.raw`^(\d+)\s*${RANGE_SEP_PATTERN}\s*(?:${SOURCE_WORD_PATTERN})?(\d+)$`,
  "i",
);

const HR_LINE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const ORDERED_ITEM_RE = /^(\s*)(\d+)\.\s+(.*)$/;
const UNORDERED_ITEM_RE = /^(\s*)[-*•]\s+(.*)$/;

function expandCitationNumbers(spec: string): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  const parts = spec.split(/\s*(?:[,;]|\by\b)\s*/i);

  for (const rawPart of parts) {
    const cleaned = rawPart.replace(SOURCE_PREFIX_RE, "").trim();
    if (!cleaned) continue;
    const rangeMatch = RANGE_PART_RE.exec(cleaned);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start >= 1 && end >= start) {
        const cappedEnd = Math.min(
          end,
          start + MAX_EXPANDED_CITATION_RANGE - 1,
        );
        for (let n = start; n <= cappedEnd; n += 1) {
          if (!seen.has(n)) {
            seen.add(n);
            result.push(n);
          }
        }
      }
      continue;
    }
    const single = Number(cleaned);
    if (Number.isInteger(single) && single >= 1 && !seen.has(single)) {
      seen.add(single);
      result.push(single);
    }
  }
  return result;
}

function buildCitationTooltip(num: number, source?: Source): string {
  const parts = [`Fuente ${num}`];
  if (source?.filename) parts.push(source.filename);
  if (source?.section) {
    parts.push(source.section);
  } else if (source?.page != null) {
    parts.push(`Pág. ${source.page}`);
  }
  return parts.join(" · ");
}

export function renderInlineMarkdown(
  text: string,
  options: InlineOptions = {},
): ReactNode[] {
  const { onCitationClick, sources } = options;
  const effectiveSourceCount =
    options.sourceCount ?? (Array.isArray(sources) ? sources.length : 0);
  const nodes: ReactNode[] = [];
  const tokenRe = new RegExp(INLINE_TOKEN_PATTERN, "gi");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const [full, , citationSpec, codeText, boldText, italicText] = match;
    if (citationSpec) {
      const nums = expandCitationNumbers(citationSpec);
      if (nums.length === 0) {
        nodes.push(
          <span key={`cit-${keyCounter++}`} className="citation-chip static">
            {full}
          </span>,
        );
      } else {
        nums.forEach((num) => {
          const idx = num - 1;
          const source = sources?.[idx];
          const tooltip = buildCitationTooltip(num, source);
          if (onCitationClick && idx >= 0 && idx < effectiveSourceCount) {
            nodes.push(
              <button
                key={`cit-${keyCounter++}`}
                type="button"
                className="citation-chip"
                onClick={() => onCitationClick(idx)}
                title={tooltip}
                aria-label={tooltip}
              >
                {num}
              </button>,
            );
          } else {
            nodes.push(
              <span
                key={`cit-${keyCounter++}`}
                className="citation-chip static"
                title={tooltip}
              >
                {num}
              </span>,
            );
          }
        });
      }
    } else if (/^<br\s*\/?>$/i.test(full)) {
      nodes.push(<br key={`br-${keyCounter++}`} />);
    } else if (codeText !== undefined) {
      nodes.push(<code key={`code-${keyCounter++}`}>{codeText}</code>);
    } else if (boldText !== undefined) {
      nodes.push(
        <strong key={`b-${keyCounter++}`}>
          {renderInlineMarkdown(boldText, options)}
        </strong>,
      );
    } else if (italicText !== undefined) {
      nodes.push(
        <em key={`i-${keyCounter++}`}>
          {renderInlineMarkdown(italicText, options)}
        </em>,
      );
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = parseTableCells(trimmed);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isBlockBoundary(lines: string[], idx: number): boolean {
  const raw = lines[idx];
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("```")) return true;
  if (HR_LINE_RE.test(trimmed)) return true;
  if (/^(#{1,4})\s+/.test(trimmed)) return true;
  if (
    raw.includes("|") &&
    idx + 1 < lines.length &&
    isTableSeparator(lines[idx + 1])
  ) {
    return true;
  }
  if (UNORDERED_ITEM_RE.test(raw) || ORDERED_ITEM_RE.test(raw)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  return false;
}

function hasFollowingOrderedItem(lines: string[], startIdx: number): boolean {
  let j = startIdx;
  while (j < lines.length) {
    const trimmed = lines[j].trim();
    if (!trimmed) {
      j += 1;
      continue;
    }
    if (ORDERED_ITEM_RE.test(lines[j])) return true;
    if (
      UNORDERED_ITEM_RE.test(lines[j]) ||
      CITATION_ONLY_LINE_RE.test(trimmed)
    ) {
      j += 1;
      continue;
    }
    return false;
  }
  return false;
}

/**
 * Renders a safe subset of Markdown (headings, paragraphs, tables, ordered/nested lists, horizontal rules,
 * fenced code, inline bold/italic/code, safe <br/> breaks, and discrete clickable [Fuente N] micro-badges)
 * using pure React elements — never innerHTML — eliminating XSS.
 */
export function SafeMarkdown({
  content,
  onCitationClick,
  sourceCount,
  sources,
}: {
  content: string;
  onCitationClick?: (sourceIndex: number) => void;
  sourceCount?: number;
  sources?: Source[];
}) {
  const normalized = (content || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;
  const inlineOpts: InlineOptions = {
    onCitationClick,
    sourceCount: sourceCount ?? (Array.isArray(sources) ? sources.length : 0),
    sources,
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`pre-${blockKey++}`} className="md-code-block">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule (---, ***, ___)
    if (HR_LINE_RE.test(trimmed)) {
      blocks.push(<hr key={`hr-${blockKey++}`} className="md-divider" />);
      i += 1;
      continue;
    }

    // Callout / blockquote (> ...)
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote key={`bq-${blockKey++}`} className="md-callout">
          {renderInlineMarkdown(quoteLines.join(" "), inlineOpts)}
        </blockquote>,
      );
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const headingContent = renderInlineMarkdown(text, inlineOpts);
      if (level === 1) {
        blocks.push(
          <h3 key={`h-${blockKey++}`} className="md-heading">
            {headingContent}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={`h-${blockKey++}`} className="md-heading">
            {headingContent}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    // Markdown table (header | separator | body rows)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(parseTableCells(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${blockKey++}`} className="ui-table-scroll">
          <table className="ui-data-table md-table">
            <thead>
              <tr>
                {headers.map((header, hIdx) => (
                  <th key={`th-${hIdx}`}>
                    {renderInlineMarkdown(header, inlineOpts)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`}>
                  {headers.map((_, cIdx) => (
                    <td key={`td-${rIdx}-${cIdx}`}>
                      {renderInlineMarkdown(row[cIdx] ?? "", inlineOpts)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Ordered list (supports nested sub-bullets, blank lines between items, and inline citation continuation)
    const firstOrdered = ORDERED_ITEM_RE.exec(line);
    if (firstOrdered) {
      const startNumber = Math.max(1, Number(firstOrdered[2]));
      const parsedItems: Array<{
        lead: string;
        subBullets: string[];
      }> = [];

      while (i < lines.length) {
        const itemMatch = ORDERED_ITEM_RE.exec(lines[i]);
        if (!itemMatch) break;

        const baseIndent = itemMatch[1].length;
        const currentItem = {
          lead: itemMatch[3].trim(),
          subBullets: [] as string[],
        };
        i += 1;

        while (i < lines.length) {
          const nextLine = lines[i];
          const nextTrimmed = nextLine.trim();

          if (!nextTrimmed) {
            // Peek ahead past blank lines: stay in this <ol> if another item, sub-bullet, or citation follows.
            let look = i + 1;
            while (look < lines.length && !lines[look].trim()) look += 1;
            if (look >= lines.length) {
              i = look;
              break;
            }
            const afterBlank = lines[look];
            const afterBlankTrimmed = afterBlank.trim();
            if (ORDERED_ITEM_RE.test(afterBlank)) {
              i = look;
              break;
            }
            if (CITATION_ONLY_LINE_RE.test(afterBlankTrimmed)) {
              i = look;
              continue;
            }
            const bulletAfterBlank = UNORDERED_ITEM_RE.exec(afterBlank);
            if (
              bulletAfterBlank &&
              (bulletAfterBlank[1].length > baseIndent ||
                hasFollowingOrderedItem(lines, look))
            ) {
              i = look;
              continue;
            }
            break;
          }

          if (ORDERED_ITEM_RE.test(nextLine)) {
            break;
          }

          if (CITATION_ONLY_LINE_RE.test(nextTrimmed)) {
            if (currentItem.subBullets.length > 0) {
              currentItem.subBullets[currentItem.subBullets.length - 1] =
                `${currentItem.subBullets[currentItem.subBullets.length - 1]} ${nextTrimmed}`;
            } else {
              currentItem.lead = `${currentItem.lead} ${nextTrimmed}`;
            }
            i += 1;
            continue;
          }

          const bulletMatch = UNORDERED_ITEM_RE.exec(nextLine);
          if (
            bulletMatch &&
            (bulletMatch[1].length > baseIndent ||
              hasFollowingOrderedItem(lines, i))
          ) {
            currentItem.subBullets.push(bulletMatch[2].trim());
            i += 1;
            continue;
          }

          // Indented continuation line inside the current ordered item
          if (/^\s{2,}\S/.test(nextLine) && !isBlockBoundary(lines, i)) {
            if (currentItem.subBullets.length > 0) {
              currentItem.subBullets[currentItem.subBullets.length - 1] =
                `${currentItem.subBullets[currentItem.subBullets.length - 1]} ${nextTrimmed}`;
            } else {
              currentItem.lead = `${currentItem.lead} ${nextTrimmed}`;
            }
            i += 1;
            continue;
          }

          break;
        }

        parsedItems.push(currentItem);
      }

      blocks.push(
        <ol
          key={`ol-${blockKey++}`}
          className="md-list md-list--ordered"
          start={startNumber !== 1 ? startNumber : undefined}
        >
          {parsedItems.map((item, idx) => (
            <li key={`oli-${blockKey++}-${idx}`}>
              <span>{renderInlineMarkdown(item.lead, inlineOpts)}</span>
              {item.subBullets.length > 0 && (
                <ul className="md-sublist">
                  {item.subBullets.map((sub, sIdx) => (
                    <li key={`sub-${sIdx}`}>
                      {renderInlineMarkdown(sub, inlineOpts)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Unordered list (supports indented nested sub-bullets and trailing standalone citation lines)
    const firstUnordered = UNORDERED_ITEM_RE.exec(line);
    if (firstUnordered) {
      const baseIndent = firstUnordered[1].length;
      const parsedBullets: Array<{ lead: string; subBullets: string[] }> = [];
      while (i < lines.length) {
        const bulletMatch = UNORDERED_ITEM_RE.exec(lines[i]);
        if (bulletMatch) {
          const indent = bulletMatch[1].length;
          const text = bulletMatch[2].trim();
          if (parsedBullets.length > 0 && indent > baseIndent) {
            parsedBullets[parsedBullets.length - 1].subBullets.push(text);
          } else {
            parsedBullets.push({ lead: text, subBullets: [] });
          }
          i += 1;
          continue;
        }
        const currTrimmed = lines[i].trim();
        if (
          parsedBullets.length > 0 &&
          CITATION_ONLY_LINE_RE.test(currTrimmed)
        ) {
          const last = parsedBullets[parsedBullets.length - 1];
          if (last.subBullets.length > 0) {
            last.subBullets[last.subBullets.length - 1] =
              `${last.subBullets[last.subBullets.length - 1]} ${currTrimmed}`;
          } else {
            last.lead = `${last.lead} ${currTrimmed}`;
          }
          i += 1;
          continue;
        }
        break;
      }
      blocks.push(
        <ul key={`ul-${blockKey++}`} className="md-list md-list--unordered">
          {parsedBullets.map((item, idx) => (
            <li key={`li-${blockKey++}-${idx}`}>
              <span>{renderInlineMarkdown(item.lead, inlineOpts)}</span>
              {item.subBullets.length > 0 && (
                <ul className="md-sublist">
                  {item.subBullets.map((sub, sIdx) => (
                    <li key={`usub-${sIdx}`}>
                      {renderInlineMarkdown(sub, inlineOpts)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockBoundary(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${blockKey++}`} className="md-paragraph">
        {renderInlineMarkdown(paraLines.join(" "), inlineOpts)}
      </p>,
    );
  }

  return <div className="safe-markdown">{blocks}</div>;
}
