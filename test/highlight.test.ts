import { describe, expect, test } from 'vitest';
import { canHighlight, highlightText, MAX_HIGHLIGHT_CHARS, parseHighlighted, tokenText } from '../src/lib/highlight';
import type { Token } from '../src/lib/highlight';
import type { LanguageId } from '../src/lib/language';

const classes = (tokens: readonly Token[]): string[] => tokens.flatMap((t) => (typeof t === 'string' ? [] : [t.cls, ...classes(t.kids)]));

describe('reading highlight.js output', () => {
  test('builds a tree of the spans and decodes the text', () => {
    const tokens = parseHighlighted('<span class="hljs-keyword">if</span> a &lt; b &amp;&amp; c &gt; &quot;d&quot; &#x27;e&#x27;');
    expect(tokens).toEqual([{ cls: 'hljs-keyword', kids: ['if'] }, ' a < b && c > "d" \'e\'']);
  });

  test('nests spans, and keeps a class with two words', () => {
    const tokens = parseHighlighted('<span class="hljs-meta">&lt;!DOCTYPE <span class="hljs-keyword">html</span>&gt;</span>');
    expect(tokens).toEqual([{ cls: 'hljs-meta', kids: ['<!DOCTYPE ', { cls: 'hljs-keyword', kids: ['html'] }, '>'] }]);
    expect(classes(parseHighlighted('<span class="hljs-title function_">f</span>'))).toEqual(['hljs-title function_']);
  });

  test('a decoded entity is not decoded twice', () => {
    expect(tokenText(parseHighlighted('&amp;lt; &amp;amp;'))).toBe('&lt; &amp;');
  });

  test('anything that is not one of its spans stays text', () => {
    // highlight.js escapes the file, so this cannot come out of it, but if it did it is text.
    expect(tokenText(parseHighlighted('<img src=x onerror=alert(1)> <span onclick="x">a</span>'))).toBe('<img src=x onerror=alert(1)> <span onclick="x">a</span>');
    expect(classes(parseHighlighted('<span class="a&quot;b">x</span>'))).toEqual([]);
  });

  test('closes what the output left open and ignores a stray close', () => {
    expect(tokenText(parseHighlighted('a<span class="hljs-string">b'))).toBe('ab');
    expect(tokenText(parseHighlighted('</span>a'))).toBe('</span>a');
  });
});

const SAMPLES: [LanguageId, string][] = [
  ['python', 'import os\n\ndef f(a, b=1):\n    """Docstring\n    over lines."""\n    return "<x>" + str(a) # note\n'],
  ['bash', '#!/bin/sh\nset -eu\nname="$1" # who\ncat <<EOF\nhello $name\nEOF\nif [ -n "$x" ]; then echo "a & b" > /dev/null; fi\n'],
  ['json', '{\n  "a": [1, 2.5, true, null],\n  "b": {"c": "d\\n"}\n}\n'],
  ['yaml', 'a: 1\nb:\n  - x\n  - "y: z"\n# comment\nc: |\n  text\n'],
  ['xml', '<?xml version="1.0"?>\n<a b="c &amp; d"><!-- note --><e>text &lt; more</e><script>var a = "<b>";</script><style>p { color: red }</style></a>\n'],
  ['javascript', 'const a = `x ${b} y`; /* multi\nline */ function f() { return /re+/g.test("s"); }\n'],
  ['dockerfile', 'FROM alpine:3.20 AS base\nRUN apk add --no-cache curl \\\n && echo "ok"\nENV A=1\n'],
  ['ini', '[section]\nkey = value ; note\n# comment\nother="x"\n'],
  ['nginx', 'server {\n  listen 80;\n  location / { return 200 "ok"; }\n}\n'],
  ['sql', "SELECT a, 'b' FROM t WHERE c > 1; -- note\n"],
  ['c', '#include <stdio.h>\nint main(void) { /* x */ printf("%d\\n", 1); return 0; }\n'],
  ['makefile', 'all: build\n\tgo build ./...\n# comment\nX := $(shell echo 1)\n'],
  ['markdown', '# Title\n\nSome *text* and `code` and [a link](http://x).\n\n```sh\nls\n```\n'],
  ['diff', '--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n same\n'],
  ['powershell', '$a = "x"\nWrite-Host $a # note\n'],
];

describe('highlighting', () => {
  test.each(SAMPLES)('%s: the tokens give back the file, with some colour in it', async (language, text) => {
    const tokens = await highlightText(text, language);
    expect(tokens).not.toBeNull();
    expect(tokenText(tokens!)).toBe(text);
    expect(classes(tokens!).some((c) => c.startsWith('hljs-'))).toBe(true);
  });

  test('every language we name loads', async () => {
    const all: LanguageId[] = ['bash', 'c', 'cmake', 'cpp', 'csharp', 'css', 'diff', 'dockerfile', 'go', 'groovy', 'ini', 'java', 'javascript', 'json', 'kotlin', 'less', 'lua', 'makefile', 'markdown', 'nginx', 'perl', 'php', 'powershell', 'properties', 'protobuf', 'python', 'ruby', 'rust', 'scss', 'sql', 'swift', 'typescript', 'xml', 'yaml'];
    for (const language of all) expect(await highlightText('x = 1\n', language), language).not.toBeNull();
  });

  test('the code in an HTML file is coloured too', async () => {
    const tokens = await highlightText('<script>const a = 1;</script>\n<style>p { color: red; }</style>\n', 'xml');
    const found = classes(tokens!);
    expect(found).toContain('hljs-keyword');
    expect(found).toContain('hljs-selector-tag');
  });

  test('html in the file stays text', async () => {
    const text = '<img src=x onerror=alert(1)>\n"<script>alert(1)</script>"\n';
    const tokens = await highlightText(text, 'javascript');
    expect(tokenText(tokens!)).toBe(text);
    // No token class is anything but a highlight.js scope.
    expect(classes(tokens!).every((c) => /^[\w -]+$/.test(c))).toBe(true);
  });

  test('an empty file and a file of line breaks', async () => {
    expect(tokenText((await highlightText('', 'python'))!)).toBe('');
    expect(tokenText((await highlightText('\n\n\n', 'python'))!)).toBe('\n\n\n');
  });

  test('windows line endings are kept', async () => {
    const text = 'a = 1\r\nb = "x"\r\n';
    expect(tokenText((await highlightText(text, 'python'))!)).toBe(text);
  });

  test('a file too big, or with a line too long, is left plain', async () => {
    expect(canHighlight('a\n'.repeat(MAX_HIGHLIGHT_CHARS / 2))).toBe(true);
    expect(canHighlight('a\n'.repeat(MAX_HIGHLIGHT_CHARS / 2 + 1))).toBe(false);
    expect(canHighlight(`ok\n${'x'.repeat(3_001)}\nok`)).toBe(false);
    expect(canHighlight(`ok\n${'x'.repeat(3_000)}\nok`)).toBe(true);
    expect(await highlightText('x\n'.repeat(MAX_HIGHLIGHT_CHARS / 2 + 1), 'javascript')).toBeNull();
  });
});
