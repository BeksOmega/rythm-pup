import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  listPresets,
  loadPreset,
  type PosterizePreset,
  PresetValidationError,
  validatePreset,
} from '../presets.ts';

function createValidPreset(
  overrides: Partial<PosterizePreset> = {},
): Record<string, unknown> {
  return {
    name: 'custom',
    description: 'Custom test preset',
    levels: 5,
    smooth: 3,
    contrast: 1.2,
    saturation: 1.2,
    brightness: 1.0,
    sharpen: {
      sigma: 1.0,
      strength: 1.2,
    },
    outline: {
      enabled: true,
      threshold: 40,
      strength: 0.8,
      thickness: 1,
      color: '#1A1412',
      alphaEdge: true,
      alphaThreshold: 128,
    },
    preserveAlpha: true,
    ...overrides,
  };
}

describe('posterize presets', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rythm-pup-presets-'));
    tempDirs.push(dir);
    return dir;
  }

  it('loads and validates all committed presets including background and sprite', async () => {
    const presets = await listPresets();
    const ids = presets.map((item) => item.id);

    expect(ids).toContain('background');
    expect(ids).toContain('sprite');

    const sprite = await loadPreset('sprite');
    const background = await loadPreset('background');
    expect(sprite.preset.outline.alphaEdge).toBe(true);
    expect(sprite.preset.preserveAlpha).toBe(true);
    expect(background.preset.outline.alphaEdge).toBe(false);
  });

  it('loads a custom preset JSON file by path', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'meme-pop.json');
    await writeFile(
      filePath,
      JSON.stringify(createValidPreset({ name: 'meme-pop', levels: 4 })),
    );

    const loaded = await loadPreset(filePath);
    expect(loaded.id).toBe('meme-pop');
    expect(loaded.preset.name).toBe('meme-pop');
    expect(loaded.preset.levels).toBe(4);
    expect(loaded.preset.outline.color).toBe('#1a1412');
  });

  it('throws descriptive PresetValidationError for invalid or missing fields', () => {
    expect(() => validatePreset(null, 'test.json')).toThrow(
      PresetValidationError,
    );

    const broken = createValidPreset();
    broken.levels = 1;
    broken.smooth = 4;
    broken.extraField = true;
    broken.outline = {
      enabled: true,
      threshold: 40,
      strength: 1.5,
      thickness: 6,
      color: 'black',
      alphaEdge: true,
      alphaThreshold: 128,
    };

    try {
      validatePreset(broken, 'broken.json');
      expect.unreachable('Expected validatePreset to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(PresetValidationError);
      const validationError = error as PresetValidationError;
      expect(validationError.message).toContain('broken.json');
      expect(validationError.issues).toEqual(
        expect.arrayContaining([
          expect.stringContaining('"levels"'),
          expect.stringContaining('"smooth"'),
          expect.stringContaining('Unknown field "extraField"'),
          expect.stringContaining('"outline.strength"'),
          expect.stringContaining('"outline.thickness"'),
          expect.stringContaining('"outline.color"'),
        ]),
      );
    }
  });

  it('fails clearly on unknown preset names and malformed JSON files', async () => {
    await expect(loadPreset('does-not-exist')).rejects.toThrow(
      /Unknown preset "does-not-exist".*Available presets:/,
    );

    const dir = await makeTempDir();
    const badJsonPath = path.join(dir, 'bad.json');
    await writeFile(badJsonPath, '{ invalid json');

    await expect(loadPreset(badJsonPath)).rejects.toThrow(
      /Failed to parse preset JSON/,
    );
  });
});
