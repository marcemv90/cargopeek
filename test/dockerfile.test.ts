import { expect, test } from 'vitest';
import { toDockerfile } from '../src/lib/dockerfile';
import { buildSteps } from '../src/lib/image';
import type { ImageConfig, Manifest } from '../src/lib/image';

const layer = (n: number) => ({ mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', digest: `sha256:${String(n).repeat(64)}`, size: 100 });

test('writes the build history as a Dockerfile, step for step', () => {
  const config: ImageConfig = {
    history: [
      { created_by: '/bin/sh -c #(nop) ADD file:abc in / ' },
      { created_by: '/bin/sh -c #(nop)  CMD ["bash"]', empty_layer: true },
      { created_by: 'RUN /bin/sh -c apt-get update && apt-get install -y curl # buildkit' },
      { created_by: 'ENV PATH=/usr/local/bin:/usr/bin', empty_layer: true },
      { created_by: 'WORKDIR /app', empty_layer: true },
      { created_by: 'COPY . /app # buildkit' },
    ],
  };
  const manifest = { layers: [layer(1), layer(2), layer(3)] } as unknown as Manifest;
  const text = toDockerfile(buildSteps(manifest, config), 'ghcr.io/org/app:1.0');
  const lines = text.split('\n');
  expect(lines[0]).toBe('# Reconstructed from the build history of ghcr.io/org/app:1.0.');
  expect(lines.slice(5, 11)).toEqual([
    'ADD file:abc in /',
    'CMD ["bash"]',
    'RUN apt-get update && apt-get install -y curl',
    'ENV PATH=/usr/local/bin:/usr/bin',
    'WORKDIR /app',
    'COPY . /app',
  ]);
  expect(text.endsWith('\n')).toBe(true);
});

test('masks the credentials the scan reports, and leaves the other lines alone', () => {
  const token = ['gh', 'p_', 'aB3xK9mQ2zL7pR5tW8vC1nD4fG6hJ0sYaB3x'].join('');
  const config: ImageConfig = {
    history: [
      { created_by: `ENV GH_TOKEN=${token} MODE=prod`, empty_layer: true },
      { created_by: `RUN /bin/sh -c curl -u admin:${['Sup3r', 'S3cret'].join('')} https://repo.internal/app.jar -o /app.jar`, empty_layer: true },
      { created_by: 'RUN /bin/sh -c apt-get install -y curl', empty_layer: true },
    ],
  };
  const text = toDockerfile(buildSteps({ layers: [] } as unknown as Manifest, config), 'x:1');
  expect(text).not.toContain(token);
  expect(text).not.toContain('Sup3rS3cret');
  expect(text).toContain('MODE=prod');
  expect(text).toContain('RUN apt-get install -y curl');
  expect(text).toContain('curl -u admin:');
});

test('says so when the image has no history', () => {
  const steps = buildSteps({ layers: [layer(1)] } as unknown as Manifest, {});
  expect(toDockerfile(steps, 'x:1')).toContain('# This image has no build history.');
  expect(toDockerfile([], 'x:1')).toContain('# This image has no build history.');
});
