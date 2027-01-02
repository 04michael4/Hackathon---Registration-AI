export const MIN_QUERY = 2;
export const SUGGEST_DELAY_MS = 200;

/** One spelling per search, so "cse  109" and "CSE 109" share a stored answer. */
export const normalizeQuery = (q: string) => q.trim().replace(/\s+/g, " ").toLowerCase();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits `text` into pieces, marking the parts the student typed. A code may be typed without its space, hyphen or leading zeros ("cse17" marks "CSE 017"). */
export function highlight(text: string, q: string): { text: string; match: boolean }[] {
  const query = normalizeQuery(q), code = /^([a-z]+)[ -]*(\d[\d-]*)$/.exec(query);
  const words = query.split(" ").filter(Boolean);
  // At the start of a word when possible: "a" should not light up every a in the title.
  const patterns = [...(code ? [`^${code[1]}[ -]*0*${code[2]}`] : []), ...words.map(w => new RegExp(`\\b0*${escape(w)}`, "i").test(text) ? `\\b0*${escape(w)}` : escape(w))];
  const marked = new Array<boolean>(text.length).fill(false);
  for (const pattern of patterns) for (const found of text.matchAll(new RegExp(pattern, "gi"))) marked.fill(true, found.index, found.index + found[0].length);
  const parts: { text: string; match: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1);
    if (last && last.match === marked[i]) last.text += text[i]; else parts.push({ text: text[i], match: marked[i] });
  }
  return parts;
}
