import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EnvSection, Hints } from '../src/components/TagSections';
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

describe('the environment table of the tag comparison', () => {
  const token = ['gh', 'p_', 'aB3xK9mQ2zL7pR5tW8vC1nD4fG6hJ0sYaB3x'].join('');
  const table = (before: string[], after: string[]) => renderToStaticMarkup(createElement(EnvSection, { env: diffEnv(before, after), same: 0 }));

  it('hides the value of a variable whose name says it is a secret until asked', () => {
    const html = table([`API_TOKEN=${token}`, 'MODE=dev'], [`API_TOKEN=${token}x`, 'MODE=prod']);
    expect(html).not.toContain(token);
    expect(html).toContain('********');
    expect(html).toContain('Show the value of API_TOKEN');
    // A value that is not a secret is shown, and has no button.
    expect(html).toContain('prod');
    expect(html).not.toContain('Show the value of MODE');
  });
});
