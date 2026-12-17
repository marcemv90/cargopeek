// Syntax highlighting with highlight.js (BSD-3-Clause), loaded on demand: the
// core and each language are separate chunks, fetched the first time a file in
// that language is opened.
//
// The file comes from an untrusted image, so what highlight.js returns is never
// used as HTML. It escapes every character of the file and writes only
// `<span class="...">` and `</span>` around it; `parseHighlighted` reads exactly
// that into a tree of strings that React renders as text. Anything else is
// text. The tree must give back the original file, character for character:
// `highlightText` checks it, because the line numbers and the search offsets
// count on it.
import type { LanguageFn } from 'highlight.js';
import type { LanguageId } from './language';

export type Token = string | { cls: string; kids: Token[] };

const def = (module: { default: LanguageFn }): LanguageFn => module.default;

// Written out one by one so that each language is its own chunk.
const LOADERS: Record<LanguageId, () => Promise<LanguageFn>> = {
  bash: () => import('highlight.js/lib/languages/bash').then(def),
  c: () => import('highlight.js/lib/languages/c').then(def),
  cmake: () => import('highlight.js/lib/languages/cmake').then(def),
  cpp: () => import('highlight.js/lib/languages/cpp').then(def),
  csharp: () => import('highlight.js/lib/languages/csharp').then(def),
  css: () => import('highlight.js/lib/languages/css').then(def),
  diff: () => import('highlight.js/lib/languages/diff').then(def),
  dockerfile: () => import('highlight.js/lib/languages/dockerfile').then(def),
  go: () => import('highlight.js/lib/languages/go').then(def),
  groovy: () => import('highlight.js/lib/languages/groovy').then(def),
  ini: () => import('highlight.js/lib/languages/ini').then(def),
  java: () => import('highlight.js/lib/languages/java').then(def),
  javascript: () => import('highlight.js/lib/languages/javascript').then(def),
  json: () => import('highlight.js/lib/languages/json').then(def),
  kotlin: () => import('highlight.js/lib/languages/kotlin').then(def),
  less: () => import('highlight.js/lib/languages/less').then(def),
  lua: () => import('highlight.js/lib/languages/lua').then(def),
  makefile: () => import('highlight.js/lib/languages/makefile').then(def),
  markdown: () => import('highlight.js/lib/languages/markdown').then(def),
  nginx: () => import('highlight.js/lib/languages/nginx').then(def),
  perl: () => import('highlight.js/lib/languages/perl').then(def),
  php: () => import('highlight.js/lib/languages/php').then(def),
  powershell: () => import('highlight.js/lib/languages/powershell').then(def),
  properties: () => import('highlight.js/lib/languages/properties').then(def),
  protobuf: () => import('highlight.js/lib/languages/protobuf').then(def),
  python: () => import('highlight.js/lib/languages/python').then(def),
  ruby: () => import('highlight.js/lib/languages/ruby').then(def),
  rust: () => import('highlight.js/lib/languages/rust').then(def),
  scss: () => import('highlight.js/lib/languages/scss').then(def),
  sql: () => import('highlight.js/lib/languages/sql').then(def),
  swift: () => import('highlight.js/lib/languages/swift').then(def),
  typescript: () => import('highlight.js/lib/languages/typescript').then(def),
  xml: () => import('highlight.js/lib/languages/xml').then(def),
  yaml: () => import('highlight.js/lib/languages/yaml').then(def),
};

// Languages that highlight.js finds inside this one (an HTML file has `<script>`
// and `<style>`). Without them registered, that code stays plain.
const EMBEDS: Partial<Record<LanguageId, LanguageId[]>> = { xml: ['javascript', 'css'] };

// Highlighting is a regular expression engine over the whole file, on the main
// thread. Past these limits (a bundle, a minified file) the plain text is shown.
export const MAX_HIGHLIGHT_CHARS = 300_000;
export const MAX_HIGHLIGHT_LINE = 3_000;

export const canHighlight = (text: string): boolean =>
  text.length <= MAX_HIGHLIGHT_CHARS && !new RegExp(`[^\\n]{${MAX_HIGHLIGHT_LINE + 1}}`).test(text);

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
const decode = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]);

// Class names are `hljs-keyword`, `hljs-title function_`, `language-xml`.
const SPAN = /<span class="([\w -]{1,80})">|<\/span>/g;

// highlight.js output to a tree. A span that never closes is closed at the end,
// and a tag that is not one of its own is text.
export function parseHighlighted(html: string): Token[] {
  const root: Token[] = [];
  const stack: Token[][] = [root];
  let last = 0;
  for (const m of html.matchAll(SPAN)) {
    const top = stack[stack.length - 1];
    if (m.index > last) top.push(decode(html.slice(last, m.index)));
    last = m.index + m[0].length;
    if (m[1] !== undefined) {
      const kids: Token[] = [];
      top.push({ cls: m[1], kids });
      stack.push(kids);
    } else if (stack.length > 1) {
      stack.pop();
    } else {
      // A close with nothing open: not ours, so it is the file's text.
      top.push(m[0]);
    }
  }
  if (last < html.length) stack[stack.length - 1].push(decode(html.slice(last)));
  return root;
}

export function tokenText(tokens: readonly Token[]): string {
  let out = '';
  for (const token of tokens) out += typeof token === 'string' ? token : tokenText(token.kids);
  return out;
}

type Core = typeof import('highlight.js/lib/core').default;

let core: Promise<Core> | null = null;
const registered = new Map<LanguageId, Promise<void>>();

function registerLanguage(hljs: Core, id: LanguageId): Promise<void> {
  let known = registered.get(id);
  if (!known) {
    known = LOADERS[id]().then((language) => {
      hljs.registerLanguage(id, language);
    });
    // A failed download is tried again the next time.
    known.catch(() => registered.delete(id));
    registered.set(id, known);
  }
  return known;
}

// The highlighted tokens of `text` in `language`, or null when it is too big to
// highlight, the language does not load, or the result does not match the text.
export async function highlightText(text: string, language: LanguageId): Promise<Token[] | null> {
  if (!canHighlight(text)) return null;
  try {
    core ??= import('highlight.js/lib/core').then((m) => m.default);
    const hljs = await core;
    await Promise.all([language, ...(EMBEDS[language] ?? [])].map((id) => registerLanguage(hljs, id)));
    const tokens = parseHighlighted(hljs.highlight(text, { language, ignoreIllegals: true }).value);
    return tokenText(tokens) === text ? tokens : null;
  } catch {
    return null;
  }
}
