// Resolves an image reference to what the image page shows: picks a platform
// from multi-arch indexes and reads the config.
import { getImageConfig, getManifest } from './api';
import { buildSteps, pickPlatforms, platformName } from './image';
import { onSignOut } from './login';
import type { Descriptor, ImageConfig, PlatformEntry, Step } from './image';
import { formatRef } from './ref';
import type { ImageRef } from './ref';

export interface LoadedImage {
  digest: string | null;
  layers: Descriptor[];
  platforms: PlatformEntry[];
  platform: PlatformEntry | null;
  config: ImageConfig;
  steps: Step[];
  // The registry is one of the server's private hosts.
  private: boolean;
}

// What was read a moment ago is not asked again: Back from the comparison, or a tab
// the user comes back to, shows the image at once and spends none of a registry's
// anonymous requests (Docker Hub allows 100 an hour). Memory only, so a reload reads
// the registry again; a tag that moves is seen again after a few minutes at most.
const KEEP_MS = 5 * 60_000;
const KEEP_MAX = 16;
const recent = new Map<string, { at: number; image: Promise<LoadedImage> }>();

// For tests, which serve other registries under the same name.
export const forgetImages = (): void => recent.clear();
// What an account could read is not kept after the account is forgotten.
onSignOut(forgetImages);

export function loadImage(image: ImageRef, wantedPlatform: string | null): Promise<LoadedImage> {
  const key = `${formatRef(image)}|${wantedPlatform ?? ''}`;
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.image;
  const loading = readImage(image, wantedPlatform);
  recent.delete(key);
  recent.set(key, { at: Date.now(), image: loading });
  // An error is not kept: the next try asks again. The oldest entry goes first.
  loading.catch(() => { if (recent.get(key)?.image === loading) recent.delete(key); });
  if (recent.size > KEEP_MAX) recent.delete(recent.keys().next().value!);
  return loading;
}

async function readImage(image: ImageRef, wantedPlatform: string | null): Promise<LoadedImage> {
  let { body: manifest, digest, private: internal } = await getManifest(image, (image.digest || image.tag)!);
  let platforms: PlatformEntry[] = [];
  let platform: PlatformEntry | null = null;
  if (manifest.manifests) {
    platforms = pickPlatforms(manifest);
    platform = platforms.find((m) => platformName(m.platform) === wantedPlatform)
      || platforms.find((m) => platformName(m.platform) === 'linux/amd64') || platforms[0] || null;
    if (!platform) throw new Error('No runnable platform in this image');
    ({ body: manifest, digest, private: internal } = await getManifest(image, platform.digest));
  }
  if (!manifest.config || !manifest.layers) throw new Error('Unsupported manifest format');
  const config = await getImageConfig(image, manifest.config.digest);
  return { digest, layers: manifest.layers, platforms, platform, config, steps: buildSteps(manifest, config), private: internal };
}
