import { sha256Bytes } from "../provenance/hash.js";
import { readLocalSource } from "../source.js";

/**
 * Index the whole requirements document without parsing it into criteria.
 *
 * @param bytes Original UTF-8 input, including any byte order mark and line endings.
 * @returns Frozen text, its digest and one-based lines. Each byte range excludes
 *   the line ending. CRLF still contributes two bytes to the next line's offset.
 * @throws If the input is malformed, blank or larger than 64 KiB.
 */
export function indexSource(bytes: Uint8Array) {
  if (bytes.byteLength > 64 * 1024) throw new Error("Whole source exceeds 64 KiB");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!text.trim()) throw new Error("Empty source");
  let offset = 0;
  const lines = text.split("\n").map((raw, i) => {
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const startByte = offset;
    offset += Buffer.byteLength(raw) + 1;
    return Object.freeze({ line: i + 1, text: content, startByte, endByte: startByte + Buffer.byteLength(content) });
  });
  return Object.freeze({ text, sha256: sha256Bytes(bytes), lines: Object.freeze(lines) });
}

/**
 * Frozen snapshot from {@link indexSource} containing the original decoded
 * text, the SHA-256 digest of the input bytes and a one-based line index.
 *
 * Each line's [startByte, endByte) range excludes the line ending and uses
 * zero-based UTF-8 byte offsets. {@link resolveQuote} uses these ranges to
 * tie citations to the exact document revision, even with multibyte text.
 */
export type Source = ReturnType<typeof indexSource>;

/**
 * Read local requirements and index their original bytes with {@link indexSource}.
 *
 * @param path File path, or a Spec Kit directory when `spec` is true.
 * @param spec Enable directory lookup for `spec.md`.
 * @returns The complete source even when the legacy parser would find no criteria.
 */
export async function loadSource(path: string, spec = false) {
  return indexSource((await readLocalSource(path, spec)).bytes);
}

/**
 * Locate a quotation in the original file using offsets computed by the runner.
 *
 * @param source Document returned by {@link indexSource}.
 * @param line One-based line number that disambiguates repeated lines.
 * @param quote Exact, nonblank text that occurs once on that line.
 * @returns Source and quote hashes plus a zero-based, end-exclusive byte range.
 *   In "é yes", "yes" starts at byte 3 because "é" uses two bytes.
 * @throws If the line is invalid or the quote is malformed, absent or ambiguous.
 */
export function resolveQuote(source: Source, line: number, quote: string) {
  const row = source.lines[line - 1];
  if (!Number.isSafeInteger(line) || !row || typeof quote !== "string" || !quote.trim()
      || Buffer.from(quote).toString() !== quote) throw new Error("Invalid citation");
  const at = row.text.indexOf(quote);
  if (at < 0 || row.text.indexOf(quote, at + 1) !== -1) throw new Error("Missing or ambiguous citation");
  const startByte = row.startByte + Buffer.byteLength(row.text.slice(0, at));
  return { sourceSha256: source.sha256, line, startByte, endByte: startByte + Buffer.byteLength(quote),
    quoteSha256: sha256Bytes(quote) };
}
