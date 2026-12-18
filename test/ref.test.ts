import { describe, expect, test } from 'vitest';
import { typedRef } from '../src/components/TagPicker';
import { formatRef, parseRef, referenceIn, refProblem, shortRef } from '../src/lib/ref';

const name = (input: string) => {
  const ref = parseRef(input);
  return ref ? formatRef(ref) : null;
};

test('a plain reference is left as it is', () => {
  expect(referenceIn('nginx:1.27')).toBe('nginx:1.27');
  expect(name('ghcr.io/org/app:1.0')).toBe('ghcr.io/org/app:1.0');
  // An image that happens to be called "image" or "from" is not a keyword.
  expect(name('image:latest')).toBe('image:latest');
  expect(name('from')).toBe('from:latest');
});

test('reads the image out of a docker pull line', () => {
  expect(name('docker pull nginx:1.27')).toBe('nginx:1.27');
  expect(name('  docker image pull ghcr.io/org/app:1.0  ')).toBe('ghcr.io/org/app:1.0');
  expect(name('sudo podman pull --platform linux/arm64 quay.io/org/app:2')).toBe('quay.io/org/app:2');
  expect(name('docker pull --quiet --platform=linux/amd64 alpine')).toBe('alpine:latest');
  expect(name('nerdctl pull gcr.io/distroless/static-debian12')).toBe('gcr.io/distroless/static-debian12:latest');
});

test('reads the image out of a Dockerfile', () => {
  expect(name('FROM node:22-alpine AS build')).toBe('node:22-alpine');
  expect(name('from --platform=$BUILDPLATFORM golang:1.23 as builder')).toBe('golang:1.23');
  expect(name('FROM --platform $BUILDPLATFORM golang:1.23')).toBe('golang:1.23');
  // The first FROM of a pasted file, after comments and arguments.
  expect(name('# syntax=docker/dockerfile:1\nARG V=1\nFROM python:3.12-slim AS base\nFROM base AS test\n')).toBe('python:3.12-slim');
});

test('reads the image out of a compose or manifest line', () => {
  expect(name('image: redis:7')).toBe('redis:7');
  expect(name('  - image: "ghcr.io/org/app:v1" # pinned')).toBe('ghcr.io/org/app:v1');
  expect(name("services:\n  db:\n    image: 'postgres:16'\n    ports: []")).toBe('postgres:16');
});

test('reads the image out of a Docker Hub address', () => {
  expect(name('https://hub.docker.com/_/nginx')).toBe('nginx:latest');
  expect(name('hub.docker.com/_/nginx?tab=tags')).toBe('nginx:latest');
  expect(name('https://hub.docker.com/r/bitnami/redis/tags')).toBe('bitnami/redis:latest');
});

test('takes quotes and a trailing comma off a name', () => {
  expect(name('"nginx:1.27"')).toBe('nginx:1.27');
  expect(name('`alpine:3.20`,')).toBe('alpine:3.20');
  expect(name('docker://alpine:3.20')).toBe('alpine:3.20');
});

test('says why a text is not a reference', () => {
  expect(parseRef('nginx latest')).toBeNull();
  expect(refProblem('nginx latest')).toMatch(/no spaces/);
  expect(parseRef(':latest')).toBeNull();
  expect(refProblem(':latest')).toMatch(/not an image reference/);
  expect(parseRef('ghcr.io/')).toBeNull();
  expect(refProblem('')).toBeNull();
  expect(refProblem('   ')).toBeNull();
});

test('explains what a load error may mean', async () => {
  const { explainLoadError } = await import('../src/lib/loaderror');
  const hub = 'registry-1.docker.io';
  expect(explainLoadError('Image, tag or blob not found', hub)).toMatch(/Check the name and the tag/);
  expect(explainLoadError('x/y:1: Image, tag or blob not found', 'ghcr.io')).toMatch(/Check the name and the tag/);
  expect(explainLoadError('This image does not allow anonymous access', hub)).toMatch(/CARGOPEEK_REGISTRY_AUTH/);
  expect(explainLoadError('The registry rate limit was reached, try again later', hub)).toMatch(/Docker Hub/);
  expect(explainLoadError('The registry rate limit was reached, try again later', 'quay.io')).not.toMatch(/Docker Hub/);
  expect(explainLoadError('Host not allowed', 'registry.corp')).toMatch(/CARGOPEEK_PRIVATE_HOSTS/);
  expect(explainLoadError('Failed to fetch', hub)).toMatch(/connection/);
  expect(explainLoadError('Registry answered 503', hub)).toMatch(/problem of its own/);
  expect(explainLoadError('Something nobody foresaw', hub)).toBeNull();
});

describe('what is typed in the box to compare with', () => {
  const image = parseRef('nginx:latest')!;
  const id = `sha256:${'ab'.repeat(32)}`;

  test('a digest alone names another build of the same repository', () => {
    expect(typedRef(image, id)).toBe(`nginx:latest@${id}`);
    expect(typedRef(image, `@${id}`)).toBe(`nginx:latest@${id}`);
    expect(typedRef(image, `  ${id.toUpperCase().replace('SHA256', 'sha256')} `)).toBe(`nginx:latest@${id}`);
    expect(typedRef(parseRef('ghcr.io/org/app:2.0')!, id)).toBe(`ghcr.io/org/app:2.0@${id}`);
  });

  test('a tag, a whole reference with a digest, and what is not one', () => {
    expect(typedRef(image, '1.27')).toBe('nginx:1.27');
    expect(typedRef(image, 'other/repo:1')).toBe('other/repo:1');
    expect(typedRef(image, `nginx:latest@${id}`)).toBe(`nginx:latest@${id}`);
    expect(typedRef(image, '')).toBeNull();
    expect(typedRef(image, 'sha256:short')).toBeNull();
    expect(typedRef(image, 'two words')).toBeNull();
  });
});

test('shows a digest as the start of its hash, for titles and labels', () => {
  const id = `sha256:${'0123456789ab'.repeat(5)}1234`;
  expect(shortRef(parseRef(`nginx:latest@${id}`)!)).toBe('nginx:latest@sha256:0123456789ab');
  expect(shortRef(parseRef(`ghcr.io/org/app@${id}`)!)).toBe('ghcr.io/org/app@sha256:0123456789ab');
  expect(shortRef(parseRef('nginx:1.27')!)).toBe('nginx:1.27');
  // The whole reference is still what links and the Markdown use.
  expect(formatRef(parseRef(`nginx:latest@${id}`)!)).toBe(`nginx:latest@${id}`);
});
