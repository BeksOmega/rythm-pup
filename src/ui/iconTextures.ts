import { Assets, type Texture } from 'pixi.js';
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

function loadSvgTexture(url: string): Promise<Texture> {
  return Assets.load<Texture>({
    src: url,
    data: { width: ICON_RASTER_SIZE, height: ICON_RASTER_SIZE },
  });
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
