/**
 * Preprocesses markdown strings before rendering with react-markdown.
 * 
 * Handles edge cases such as:
 * - Literal escaped \n characters (e.g. from JSON payloads or raw outputs)
 * - CRLF to LF normalization
 * - Ensuring GFM tables have preceding blank lines so remark-gfm parses them properly
 */
export function preprocessMarkdown(content: string): string {
  if (!content) return "";
  let normalized = content.replace(/\r\n/g, "\n");

  // Normalize literal escaped "\n" if present (e.g. from JSON payloads or raw outputs)
  if (normalized.includes("\\n") && !normalized.includes("\n\n")) {
    normalized = normalized.replace(/\\n/g, "\n");
  }

  // Ensure GFM tables have a blank line before them when preceded by non-empty text
  normalized = normalized.replace(
    /([^\n])\n(\|[^\n]+\|\n\|[\s-:]+\|)/g,
    "$1\n\n$2",
  );

  return normalized;
}
