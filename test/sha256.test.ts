import { createHash, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contentHash } from '../src/lib/indexer';
import { sha256 } from '../src/lib/sha256';

const reference = (bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest());
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('sha256', () => {
  it('matches the known digests', () => {
    expect(hex(sha256(new Uint8Array(0)))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches the native digest at every length around the padding boundaries', () => {
    for (let length = 0; length <= 200; length++) {
      const bytes = new Uint8Array(randomBytes(length));
      expect(hex(sha256(bytes)), `length ${length}`).toBe(hex(reference(bytes)));
    }
  });

  it('matches the native digest on larger inputs and on a view into a bigger buffer', () => {
    const big = new Uint8Array(randomBytes(300_000));
    expect(hex(sha256(big))).toBe(hex(reference(big)));
    const view = big.subarray(1234, 100_001);
    expect(hex(sha256(view))).toBe(hex(reference(view)));
  });
});

describe('contentHash', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the same 96 bits with and without crypto.subtle', async () => {
    const bytes = new TextEncoder().encode('#!/bin/sh\nexec "$@"\n');
    const native = await contentHash(bytes);
    expect(native).toBe(hex(reference(bytes)).slice(0, 24));
    // A page served over plain HTTP from another host has no crypto.subtle.
    vi.stubGlobal('crypto', {});
    expect(await contentHash(bytes)).toBe(native);
    vi.stubGlobal('crypto', undefined);
    expect(await contentHash(bytes)).toBe(native);
  });
});
