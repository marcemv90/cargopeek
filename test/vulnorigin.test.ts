// The Vulnerabilities tab says where each finding comes from: a base image or this image.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImageHead, ImageNote, originSentence, VulnerabilitiesTab } from '../src/components/VulnerabilitiesTab';
import type { BasesState } from '../src/hooks/useBaseImages';
import type { OwnerStep } from '../src/hooks/useLayerStore';
import type { VulnScan } from '../src/hooks/useVulnScan';
import type { BaseGroup } from '../src/lib/bases';
import type { Finding } from '../src/lib/findings';
import { groupByImage } from '../src/lib/groups';
import type { Component } from '../src/lib/inventory';
import type { ImageRef } from '../src/lib/ref';

const image: ImageRef = { registry: 'registry.example.com', repo: 'team/app', tag: '1.0', digest: null };
const owner = (index: number, op: string, args: string): OwnerStep => ({
  number: index + 1, op, args, layer: { index, digest: `sha256:${String(index).repeat(64)}`, size: 1000, mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip' },
});
const owners = [owner(0, 'ADD', 'rootfs.tar /'), owner(1, 'RUN', 'apt-get install curl'), owner(2, 'RUN', 'pip install flask')];
const component = (name: string, layer: number): Component => ({ ecosystem: 'Debian:12', kind: 'deb', name, version: '1.0', packages: [], layer });
const finding = (id: string, c: Component, fixedIn: string | null = null): Finding =>
  ({ id, cve: id, ids: [id], title: `Title of ${id}`, component: c, fixedIn, rating: null, advisory: null, fix: null });

const debian: BaseGroup = { base: { registry: 'registry-1.docker.io', repo: 'library/debian', tag: null }, from: 0, to: 2 };
const mine: BaseGroup = { base: null, from: 2, to: 3 };

const ssl = component('openssl', 0);
const flask = component('flask', 2);
const findings = [finding('CVE-1', ssl, '1.1'), finding('CVE-2', ssl), finding('CVE-3', flask, '2.0')];
const scan: VulnScan = {
  status: 'done',
  inventory: { components: [ssl, flask], os: 'Debian 12', ecosystem: 'Debian:12', total: 2, skipped: [] },
  result: { findings, checked: 2, affected: 2, unreadable: 0, unavailable: [] },
};
const draw = (bases: BasesState) => renderToStaticMarkup(createElement(VulnerabilitiesTab, { owners, scan, bases, image, onScan: () => {}, onOpenLayer: () => {} }));

describe('where a vulnerability comes from', () => {
  it('labels each row with the image its step belongs to, and offers the image view', () => {
    const html = draw({ status: 'done', groups: [debian, mine] });
    expect(html).toContain('Where they come from: 2 from a base image, 1 from this image&#x27;s own steps.');
    expect(html).toContain('1 of the 2 base image ones has a fix');
    // The two labels, on the rows of the default view.
    expect(html.match(/>base image</g)).toHaveLength(2);
    expect(html.match(/>this image</g)).toHaveLength(1);
    expect(html).toContain('Comes with the base image debian');
  });

  it('shows nothing about images while they are being looked up, and says it is looking', () => {
    const html = draw({ status: 'working' });
    expect(html).toContain('Looking for base images...');
    expect(html).not.toContain('Where they come from');
    expect(html).not.toContain('>base image<');
  });

  it('shows nothing about images when none could be found', () => {
    const html = draw({ status: 'none' });
    expect(html).not.toContain('Where they come from');
    expect(html).not.toContain('Looking for base images');
    expect(html).not.toContain('>this image<');
  });
});

describe('the sentence', () => {
  it('names the numbers and what a rebuild may settle', () => {
    expect(originSentence({ base: 30, baseFixable: 21, own: 4 })).toBe('Where they come from: 30 from a base image, 4 from this image\'s own steps. 21 of the 30 base image ones have a fix, so a rebuild on a newer base image may settle them.');
    expect(originSentence({ base: 3, baseFixable: 3, own: 0 })).toBe('Where they come from: 3 from a base image. All the base image ones have a fix, so a rebuild on a newer base image may settle them.');
    expect(originSentence({ base: 1, baseFixable: 1, own: 2 })).toContain('The base image one has a fix, so a rebuild on a newer base image may settle it.');
    expect(originSentence({ base: 2, baseFixable: 0, own: 0 })).toContain('None of the base image ones has a known fix yet, so a rebuild will not settle them.');
    // Nothing to say about a rebuild when nothing comes from a base image.
    expect(originSentence({ base: 0, baseFixable: 0, own: 5 })).toBe('Where they come from: 5 from this image\'s own steps.');
    expect(originSentence({ base: 0, baseFixable: 0, own: 0 })).toBe('');
  });
});

describe('the image view', () => {
  const groups = groupByImage(findings, [debian, mine], [ssl, flask]);
  const head = (index: number, over: Partial<Parameters<typeof ImageHead>[0]> = {}) =>
    renderToStaticMarkup(createElement(ImageHead, { group: groups[index], image, rated: false, open: false, onToggle: () => {}, ...over }));

  it('heads a base image with its name, what it holds and whether a fix exists', () => {
    const html = head(0);
    expect(html).toContain('<code class="name" title="debian">debian</code>');
    expect(html).toContain('>base image<');
    expect(html).toContain('1 component checked');
    expect(html).toContain('2 vulnerabilities');
    expect(html).toContain('1 of 2 have a fix');
    expect(html).toContain('aria-expanded="false"');
  });

  it('heads this image by its own name without the tag', () => {
    const html = head(1);
    expect(html).toContain('registry.example.com/team/app');
    expect(html).not.toContain('team/app:1.0');
    expect(html).toContain('>this image<');
    expect(html).toContain('All have a fix');
  });

  it('says a clean image is clean and an empty one has nothing to check', () => {
    const clean = groupByImage([], [debian, mine], [ssl])[0];
    expect(renderToStaticMarkup(createElement(ImageHead, { group: clean, image, rated: false, open: false, onToggle: () => {} }))).toContain('No known vulnerabilities');
    const empty = groupByImage([], [debian, mine], [ssl])[1];
    const html = renderToStaticMarkup(createElement(ImageHead, { group: empty, image, rated: false, open: false, onToggle: () => {} }));
    expect(html).toContain('Nothing to check');
    expect(html).not.toContain('No known vulnerabilities');
    // No button to open what is not there.
    expect(html).not.toContain('<button');
  });

  it('tells what to do: rebuild for a base image, change the Dockerfile for this one', () => {
    expect(renderToStaticMarkup(createElement(ImageNote, { origin: debian }))).toContain('docker build --pull');
    const own = renderToStaticMarkup(createElement(ImageNote, { origin: mine }));
    expect(own).toContain('Change them in your Dockerfile');
    expect(own).toContain('does not know');
  });

  it('draws a name the registry chose as text', () => {
    const hostile: BaseGroup = { base: { registry: 'registry.example.com', repo: 'x/<img src=x onerror=alert(1)>', tag: null }, from: 0, to: 1 };
    const html = renderToStaticMarkup(createElement(ImageHead, { group: groupByImage(findings, [hostile], [ssl, flask])[0], image, rated: false, open: false, onToggle: () => {} }));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});
