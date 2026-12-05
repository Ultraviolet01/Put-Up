/** Turn fetched bytes into text a model can read. Deterministic, so anyone can redo it from the hashed bytes. */
export const MAX_TEXT_CHARS = 24_000;

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function pageText(bytes) {
  let s = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (/<\s*(html|body|head|!doctype)/i.test(s.slice(0, 2000))) {
    s = s.replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)\s*>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]);
  }
  s = s.replace(/[ \t\f\v ]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
  return s.length > MAX_TEXT_CHARS ? s.slice(0, MAX_TEXT_CHARS) + '\n[page truncated]' : s;
}
