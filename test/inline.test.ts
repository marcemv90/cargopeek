import { describe, expect, it } from 'vitest';
import { inlineDiff } from '../src/lib/diff';
import type { Segment } from '../src/lib/diff';

const text = (side: Segment[]) => side.map((s) => s.text).join('');
const marked = (side: Segment[]) => side.filter((s) => s.changed).map((s) => s.text);

describe('inlineDiff', () => {
  it('marks the number of a version that changed', () => {
    const d = inlineDiff('5.2.1-JEE10', '5.2.2-JEE10')!;
    expect(marked(d.before)).toEqual(['1']);
    expect(marked(d.after)).toEqual(['2']);
    expect(d.before.map((s) => s.text)).toEqual(['5.2.', '1', '-JEE10']);
  });

  it('marks only what was added at the end of a list of options', () => {
    const before = '-Ddomibus.config.location=/data/tomcat/conf/domibus';
    const d = inlineDiff(before, `${before} -XX:-UseBASE64Intrinsics`)!;
    expect(marked(d.before)).toEqual([]);
    expect(marked(d.after)).toEqual([' -XX:-UseBASE64Intrinsics']);
  });

  it('marks an entry added to or removed from a path list', () => {
    const d = inlineDiff('/usr/bin:/bin', '/opt/bin:/usr/bin:/bin')!;
    expect(marked(d.before)).toEqual([]);
    expect(marked(d.after)).toEqual(['/opt/bin:']);
    const gone = inlineDiff('/usr/bin:/sbin:/bin', '/usr/bin:/bin')!;
    expect(marked(gone.before)).toEqual(['/sbin:']);
    expect(marked(gone.after)).toEqual([]);
  });

  it('joins pieces split only by punctuation, so a.b against x.y is one mark', () => {
    const d = inlineDiff('a.b.keep', 'x.y.keep')!;
    expect(marked(d.before)).toEqual(['a.b']);
    expect(marked(d.after)).toEqual(['x.y']);
  });

  it('gives each side its own text back, whatever changed', () => {
    for (const [a, b] of [
      ['a b  c', 'a  b c d'],
      ['  lead', 'lead  '],
      ['-Xmx1g -Dfoo=bar', '-Dfoo=baz -Xmx2g'],
      ['x', 'x y'],
      ['<img src=x onerror=alert(1)>', '<img src=y onerror=alert(2)>'],
    ]) {
      const d = inlineDiff(a, b)!;
      expect(text(d.before)).toBe(a);
      expect(text(d.after)).toBe(b);
    }
  });

  it('has nothing to mark when the values are the same, or share no word', () => {
    expect(inlineDiff('same', 'same')).toBeNull();
    expect(inlineDiff('changeit', 'secret-activemq')).toBeNull();
    expect(inlineDiff('1', '2')).toBeNull();
  });

  it('gives up on values too different to compare, instead of taking long', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join(' ');
    const b = Array.from({ length: 3000 }, (_, i) => `a${i % 2 ? i : -i} b`).join(' ');
    const start = performance.now();
    expect(inlineDiff(`common ${a}`, `common ${b}`, 50)).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });
});
