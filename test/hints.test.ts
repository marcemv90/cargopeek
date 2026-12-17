import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Hints } from '../src/components/TagSections';
import { buildHints, diffConfig, diffEnv } from '../src/lib/tagdiff';
import type { Hint } from '../src/lib/tagdiff';

const draw = (hints: Hint[], onOpenFile?: (path: string) => void) => renderToStaticMarkup(createElement(Hints, { hints, pending: false, onOpenFile }));

describe('the hints of the tag comparison', () => {
  const hints = buildHints(
    diffConfig({ Entrypoint: ['/e.sh', 'mysqld'], User: 'root' }, { Entrypoint: ['/e.sh', 'mariadbd'], User: 'app' }),
    diffEnv(['MYSQL_PASSWORD=x'], ['MYSQL_PASSWORD_FILE=/run/secrets/p']),
  );

  it('draws the lines that changed under the message, in the same style as a file diff', () => {
    const html = draw(hints);
    expect(html).toContain('The entrypoint changed');
    expect(html).toContain('Kubernetes');
    expect(html).toContain('<tr class="diff-line is-del">');
    expect(html).toContain('<tr class="diff-line is-add">');
    expect(html).toContain('MYSQL_PASSWORD_FILE=/run/secrets/p');
    // Short texts: no line numbers and no hunk headers.
    expect(html).toContain('is-compact');
    expect(html).not.toContain('@@');
  });

  it('keeps registry text as text', () => {
    const evil = buildHints(diffConfig({ User: 'root' }, { User: '<img src=x onerror=alert(1)>' }), diffEnv([], []));
    const html = draw(evil);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x');
  });

  it('draws no diff for a hint that has none', () => {
    const html = draw([{ severity: 'info', section: 'files', title: '2 scripts differ', detail: '/a, /b' }]);
    expect(html).not.toContain('class="diff');
    expect(html).not.toContain('View changes');
  });

  it('offers to open the file a hint is about, when the page can', () => {
    const hint: Hint = { severity: 'warning', section: 'files', title: '/entrypoint.sh changed', path: 'entrypoint.sh' };
    expect(draw([hint], () => {})).toContain('View changes');
    expect(draw([hint])).not.toContain('View changes');
  });
});
