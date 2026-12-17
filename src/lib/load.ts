// Resolves an image reference to what the image page shows: picks a platform
// from multi-arch indexes and reads the config.
import { getImageConfig, getManifest } from './api';
import { buildSteps, pickPlatforms, platformName } from './image';
import type { Descriptor, ImageConfig, PlatformEntry, Step } from './image';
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

export async function loadImage(image: ImageRef, wantedPlatform: string | null): Promise<LoadedImage> {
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
