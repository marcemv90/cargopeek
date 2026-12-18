import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const getManifest = vi.fn();
const getImageConfig = vi.fn();
vi.mock('../src/lib/api', () => ({ getManifest, getImageConfig }));

const { loadImage } = await import('../src/lib/load');
const { parseRef } = await import('../src/lib/ref');

const image = (ref: string) => parseRef(ref)!;
const manifest = { config: { digest: 'sha256:c' }, layers: [{ digest: 'sha256:l', size: 1, mediaType: 'x' }] };

beforeEach(() => {
  vi.useFakeTimers();
  getManifest.mockReset().mockResolvedValue({ body: manifest, digest: 'sha256:m', private: false });
  getImageConfig.mockReset().mockResolvedValue({ architecture: 'amd64', os: 'linux', history: [{ created_by: 'RUN x' }] });
});
afterEach(() => vi.useRealTimers());

test('an image read a moment ago is not read again, for the same platform', async () => {
  const first = await loadImage(image('cache/same:1'), null);
  const again = await loadImage(image('cache/same:1'), null);
  expect(again).toBe(first);
  expect(getManifest).toHaveBeenCalledTimes(1);
  // Another tag, or another platform, is another image.
  await loadImage(image('cache/same:2'), null);
  await loadImage(image('cache/same:1'), 'linux/arm64');
  expect(getManifest).toHaveBeenCalledTimes(3);
});

test('two views asking at once share one read', async () => {
  const [a, b] = await Promise.all([loadImage(image('cache/both:1'), null), loadImage(image('cache/both:1'), null)]);
  expect(a).toBe(b);
  expect(getManifest).toHaveBeenCalledTimes(1);
});

test('it is read again after a few minutes, so a tag that moved shows up', async () => {
  await loadImage(image('cache/old:1'), null);
  vi.advanceTimersByTime(5 * 60_000 + 1);
  await loadImage(image('cache/old:1'), null);
  expect(getManifest).toHaveBeenCalledTimes(2);
});

test('a failure is not kept', async () => {
  getManifest.mockRejectedValueOnce(new Error('rate limit reached'));
  await expect(loadImage(image('cache/fails:1'), null)).rejects.toThrow('rate limit reached');
  await expect(loadImage(image('cache/fails:1'), null)).resolves.toMatchObject({ digest: 'sha256:m' });
  expect(getManifest).toHaveBeenCalledTimes(2);
});

test('it keeps a few images, the oldest first out', async () => {
  for (let i = 0; i < 17; i++) await loadImage(image(`cache/many${i}:1`), null);
  getManifest.mockClear();
  await loadImage(image('cache/many16:1'), null);
  expect(getManifest).not.toHaveBeenCalled();
  await loadImage(image('cache/many0:1'), null);
  expect(getManifest).toHaveBeenCalledTimes(1);
});

test('what an account could read is not kept once the account is forgotten', async () => {
  const { signIn, signOut } = await import('../src/lib/login');
  signIn('cache.example', { kind: 'token', token: ['tok', '-', 'A1b2'].join('') });
  await loadImage(image('cache.example/team/private:1'), null);
  await loadImage(image('cache.example/team/private:1'), null);
  expect(getManifest).toHaveBeenCalledTimes(1);
  signOut('cache.example');
  await loadImage(image('cache.example/team/private:1'), null);
  expect(getManifest).toHaveBeenCalledTimes(2);
});
