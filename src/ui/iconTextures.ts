import { Texture } from 'pixi.js';
import barkIconUrl from '../assets/icons/bark.svg';
import otherDogIconUrl from '../assets/icons/other_dog.svg';
import peeIconUrl from '../assets/icons/pee.svg';
import personIconUrl from '../assets/icons/person.svg';
import sniffIconUrl from '../assets/icons/sniff.svg';
import squirrelIconUrl from '../assets/icons/squirrel.svg';
import treeIconUrl from '../assets/icons/tree.svg';
import wagIconUrl from '../assets/icons/wag.svg';
import zoomiesIconUrl from '../assets/icons/zoomies.svg';
import type { BehaviorType, TriggerType } from '../rhythm/behaviors';

const ICON_RASTER_SIZE = 144;

export interface StageIconTextures {
  readonly triggers: Record<TriggerType, Texture>;
  readonly behaviors: Record<BehaviorType, Texture>;
}

const TRIGGER_ICON_URLS: Record<TriggerType, string> = {
  tree: treeIconUrl,
  other_dog: otherDogIconUrl,
  person: personIconUrl,
  squirrel: squirrelIconUrl,
};

const BEHAVIOR_ICON_URLS: Record<BehaviorType, string> = {
  wag: wagIconUrl,
  sniff: sniffIconUrl,
  bark: barkIconUrl,
  pee: peeIconUrl,
  zoomies: zoomiesIconUrl,
};

async function loadSvgTexture(url: string): Promise<Texture> {
  const image = new Image();
  image.decoding = 'async';

  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`Failed to load icon SVG: ${url}`));
  });
  image.src = url;
  await loaded;

  const canvas = document.createElement('canvas');
  canvas.width = ICON_RASTER_SIZE;
  canvas.height = ICON_RASTER_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for SVG icon rasterization');
  }
  ctx.clearRect(0, 0, ICON_RASTER_SIZE, ICON_RASTER_SIZE);
  ctx.drawImage(image, 0, 0, ICON_RASTER_SIZE, ICON_RASTER_SIZE);

  return Texture.from(canvas);
}

async function loadTextureMap<K extends string>(
  urls: Record<K, string>,
): Promise<Record<K, Texture>> {
  const entries = await Promise.all(
    (Object.entries(urls) as [K, string][]).map(
      async ([key, url]) => [key, await loadSvgTexture(url)] as const,
    ),
  );
  return Object.fromEntries(entries) as Record<K, Texture>;
}

export async function loadStageIconTextures(): Promise<StageIconTextures> {
  const [triggers, behaviors] = await Promise.all([
    loadTextureMap(TRIGGER_ICON_URLS),
    loadTextureMap(BEHAVIOR_ICON_URLS),
  ]);
  return { triggers, behaviors };
}
