import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { PosterizePreset } from '../presets.ts';
import {
  posterizeBuffer,
  posterizeDirectory,
  posterizeFile,
} from '../processor.ts';

function makeBasePreset(
  overrides: Partial<PosterizePreset> = {},
): PosterizePreset {
  return {
    name: 'test',
    description: 'Synthetic test preset',
    levels: 4,
    smooth: 0,
    contrast: 1.0,
    saturation: 1.0,
    brightness: 1.0,
    sharpen: { sigma: 1.0, strength: 0 },
    outline: {
      enabled: false,
      threshold: 40,
      strength: 0.9,
      thickness: 1,
      color: '#000000',
      alphaEdge: false,
      alphaThreshold: 128,
    },
    preserveAlpha: true,
    ...overrides,
  };
}

async function createGradientPng(): Promise<Buffer> {
  const width = 64;
  const height = 8;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = Math.round((x / (width - 1)) * 255);
      raw[i] = v;
      raw[i + 1] = 255 - v;
      raw[i + 2] = Math.round((v + 64) % 256);
      raw[i + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

async function createTransparentSpritePng(): Promise<Buffer> {
  const width = 16;
  const height = 16;
  const raw = Buffer.alloc(width * height * 4, 0);

  for (let y = 4; y < 12; y++) {
    for (let x = 4; x < 12; x++) {
      const i = (y * width + x) * 4;
      // Split interior into bright yellow (left) and bright blue (right) for internal edge testing.
      const isLeft = x < 8;
      raw[i] = isLeft ? 240 : 20;
      raw[i + 1] = isLeft ? 210 : 80;
      raw[i + 2] = isLeft ? 60 : 240;
      // Give one corner pixel semi-transparency to verify alpha preservation.
      raw[i + 3] = x === 4 && y === 4 ? 120 : 255;
    }
  }

  return sharp(raw, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

describe('posterize image processor', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rythm-pup-proc-'));
    tempDirs.push(dir);
    return dir;
  }

  it('reduces per-channel colors to at most preset.levels on a smooth gradient', async () => {
    const input = await createGradientPng();
    const preset = makeBasePreset({ levels: 4 });

    const result = await posterizeBuffer(input, preset);
    const reds = new Set<number>();
    const greens = new Set<number>();
    const blues = new Set<number>();

    for (let i = 0; i < result.data.length; i += 4) {
      reds.add(result.data[i]);
      greens.add(result.data[i + 1]);
      blues.add(result.data[i + 2]);
    }

    expect(reds.size).toBeLessThanOrEqual(4);
    expect(greens.size).toBeLessThanOrEqual(4);
    expect(blues.size).toBeLessThanOrEqual(4);
    expect(reds.has(0)).toBe(true);
    expect(reds.has(255)).toBe(true);
  });

  it('preserves transparent, semi-transparent, and opaque alpha values when preserveAlpha is true', async () => {
    const input = await createTransparentSpritePng();
    const preset = makeBasePreset({
      levels: 4,
      smooth: 3,
      outline: {
        enabled: true,
        threshold: 30,
        strength: 1.0,
        thickness: 1,
        color: '#000000',
        alphaEdge: true,
        alphaThreshold: 128,
      },
      preserveAlpha: true,
    });

    const result = await posterizeBuffer(input, preset);
    const alphaAt = (x: number, y: number) =>
      result.data[(y * result.width + x) * 4 + 3];

    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(3, 8)).toBe(0);
    expect(alphaAt(4, 4)).toBe(120);
    expect(alphaAt(8, 8)).toBe(255);

    // Transparent pixels must remain clean (no RGB bleed from outline).
    const transparentPixelIdx = (8 * result.width + 3) * 4;
    expect(result.data[transparentPixelIdx]).toBe(0);
    expect(result.data[transparentPixelIdx + 1]).toBe(0);
    expect(result.data[transparentPixelIdx + 2]).toBe(0);
  });

  it('flattens alpha to fully opaque when preserveAlpha is false', async () => {
    const input = await createTransparentSpritePng();
    const preset = makeBasePreset({ preserveAlpha: false });

    const result = await posterizeBuffer(input, preset);
    for (let i = 3; i < result.data.length; i += 4) {
      expect(result.data[i]).toBe(255);
    }
  });

  it('applies crisp dark outlines on both alpha silhouette edges and internal color boundaries', async () => {
    const input = await createTransparentSpritePng();
    const outlined = await posterizeBuffer(
      input,
      makeBasePreset({
        levels: 4,
        outline: {
          enabled: true,
          threshold: 30,
          strength: 1.0,
          thickness: 1,
          color: '#101010',
          alphaEdge: true,
          alphaThreshold: 128,
        },
      }),
    );

    const pixelAt = (x: number, y: number) => {
      const idx = (y * outlined.width + x) * 4;
      return [
        outlined.data[idx],
        outlined.data[idx + 1],
        outlined.data[idx + 2],
      ];
    };

    // Opaque pixel bordering transparent space (x=4, y=6) gets silhouette outline.
    expect(pixelAt(4, 6)).toEqual([16, 16, 16]);
    // Internal high-contrast boundary between yellow and blue (x=7, y=8) gets internal outline.
    expect(pixelAt(7, 8)).toEqual([16, 16, 16]);
    // Interior flat region (x=6, y=8) stays bright yellow rather than outlined.
    expect(pixelAt(6, 8)[0]).toBeGreaterThan(150);
  });

  it('ignores isolated high-contrast speckles during internal edge detection while preserving structural contours', async () => {
    const width = 24;
    const height = 24;
    const raw = Buffer.alloc(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        // Left half (x < 18) is warm tan; right strip (x >= 18) is dark brown (real contour).
        const isRight = x >= 18;
        raw[i] = isRight ? 30 : 220;
        raw[i + 1] = isRight ? 20 : 180;
        raw[i + 2] = isRight ? 15 : 110;
        raw[i + 3] = 255;
      }
    }

    // Plant an isolated 1px black speckle in the middle of the flat tan region.
    const speckleIdx = (12 * width + 8) * 4;
    raw[speckleIdx] = 0;
    raw[speckleIdx + 1] = 0;
    raw[speckleIdx + 2] = 0;

    const input = await sharp(raw, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();

    const result = await posterizeBuffer(
      input,
      makeBasePreset({
        levels: 5,
        smooth: 0,
        sharpen: { sigma: 1.0, strength: 1.5 },
        outline: {
          enabled: true,
          threshold: 40,
          strength: 1.0,
          thickness: 2,
          color: '#050505',
          alphaEdge: false,
          alphaThreshold: 128,
        },
      }),
    );

    const isOutlineColor = (x: number, y: number) => {
      const idx = (y * result.width + x) * 4;
      return (
        result.data[idx] === 5 &&
        result.data[idx + 1] === 5 &&
        result.data[idx + 2] === 5
      );
    };

    // Real structural contour at x=17..18 is outlined.
    expect(isOutlineColor(18, 12)).toBe(true);
    // Pixels around the isolated 1px speckle at (8, 12) must not be turned into an outline spot.
    expect(isOutlineColor(7, 12)).toBe(false);
    expect(isOutlineColor(9, 12)).toBe(false);
    expect(isOutlineColor(8, 11)).toBe(false);
    expect(isOutlineColor(8, 13)).toBe(false);
  });

  it('dilates both internal and alpha-silhouette outlines when outline.thickness > 1 without bleeding into transparency', async () => {
    const input = await createTransparentSpritePng();
    const baseOutline = {
      enabled: true,
      threshold: 30,
      strength: 1.0,
      color: '#101010',
      alphaEdge: true,
      alphaThreshold: 128,
    };

    const thin = await posterizeBuffer(
      input,
      makeBasePreset({
        levels: 4,
        outline: { ...baseOutline, thickness: 1 },
      }),
    );
    const thick = await posterizeBuffer(
      input,
      makeBasePreset({
        levels: 4,
        outline: { ...baseOutline, thickness: 3 },
      }),
    );

    const isOutlineColor = (
      data: Buffer,
      width: number,
      x: number,
      y: number,
    ) => {
      const idx = (y * width + x) * 4;
      return data[idx] === 16 && data[idx + 1] === 16 && data[idx + 2] === 16;
    };

    // At thickness 1, x=5,y=8 (1px inside left alpha silhouette) is not outlined; at thickness 3 it is.
    expect(isOutlineColor(thin.data, thin.width, 5, 8)).toBe(false);
    expect(isOutlineColor(thick.data, thick.width, 5, 8)).toBe(true);

    // At thickness 3, adjacent transparent pixels remain untouched (zero RGB + zero alpha).
    const transparentIdx = (8 * thick.width + 3) * 4;
    expect([
      thick.data[transparentIdx],
      thick.data[transparentIdx + 1],
      thick.data[transparentIdx + 2],
      thick.data[transparentIdx + 3],
    ]).toEqual([0, 0, 0, 0]);

    // Count total outlined pixels: thickness 3 should strictly exceed thickness 1.
    let thinCount = 0;
    let thickCount = 0;
    for (let y = 0; y < thin.height; y++) {
      for (let x = 0; x < thin.width; x++) {
        if (isOutlineColor(thin.data, thin.width, x, y)) thinCount++;
        if (isOutlineColor(thick.data, thick.width, x, y)) thickCount++;
      }
    }
    expect(thickCount).toBeGreaterThan(thinCount);
  });

  it('writes PNG and WebP files and batch-processes nested directories safely', async () => {
    const root = await makeTempDir();
    const inputDir = path.join(root, 'input');
    const nestedDir = path.join(inputDir, 'nested');
    const outputDir = path.join(inputDir, 'out'); // Intentionally nested inside inputDir.

    const spritePng = await createTransparentSpritePng();
    const gradientPng = await createGradientPng();
    const preset = makeBasePreset({ levels: 5 });

    const singleOutWebp = path.join(root, 'single', 'sprite.webp');
    const singleInPng = path.join(root, 'single-in.png');
    await writeFile(singleInPng, spritePng);

    const singleRes = await posterizeFile(singleInPng, singleOutWebp, preset);
    expect(singleRes.width).toBe(16);
    expect(singleRes.height).toBe(16);
    const webpMeta = await sharp(singleOutWebp).metadata();
    expect(webpMeta.format).toBe('webp');
    expect(webpMeta.hasAlpha).toBe(true);

    // Prepare nested directory with 2 images and 1 non-image file.
    await posterizeFile(singleInPng, path.join(inputDir, 'a.png'), preset);
    await mkdir(nestedDir, { recursive: true });
    await writeFile(path.join(nestedDir, 'b.png'), gradientPng);
    await writeFile(path.join(inputDir, 'notes.txt'), 'ignore me');

    const batchResults = await posterizeDirectory(inputDir, outputDir, preset);
    expect(batchResults).toHaveLength(2);
    expect(
      batchResults.map((r) => path.relative(outputDir, r.outputPath)),
    ).toEqual(['a.png', path.join('nested', 'b.png')]);
  });

  it('applies EXIF orientation so rotated JPEGs are processed upright', async () => {
    const width = 8;
    const height = 4;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        // Left half red, right half blue before 90-degree CW EXIF rotation.
        const isLeft = x < 4;
        raw[i] = isLeft ? 255 : 0;
        raw[i + 1] = 0;
        raw[i + 2] = isLeft ? 0 : 255;
        raw[i + 3] = 255;
      }
    }

    const rotatedJpeg = await sharp(raw, {
      raw: { width, height, channels: 4 },
    })
      .jpeg({ quality: 100 })
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const result = await posterizeBuffer(
      rotatedJpeg,
      makeBasePreset({ levels: 4 }),
    );
    expect(result.width).toBe(4);
    expect(result.height).toBe(8);
    // After 90-degree CW rotation, the left red half becomes the top half and right blue half becomes the bottom half.
    const topIdx = (1 * result.width + 2) * 4;
    const bottomIdx = (6 * result.width + 2) * 4;
    expect(result.data[topIdx]).toBeGreaterThan(200);
    expect(result.data[topIdx + 2]).toBeLessThan(50);
    expect(result.data[bottomIdx + 2]).toBeGreaterThan(200);
    expect(result.data[bottomIdx]).toBeLessThan(50);
  });

  it('preserves preset.smooth > 3 for edge detection instead of overriding it with a 3x3 median', async () => {
    const width = 24;
    const height = 24;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        // A 2px-wide vertical dark stripe survives a 3x3 median but is smoothed out by a 7x7 median.
        const isStripe = x === 11 || x === 12;
        raw[i] = isStripe ? 10 : 230;
        raw[i + 1] = isStripe ? 10 : 230;
        raw[i + 2] = isStripe ? 10 : 230;
        raw[i + 3] = 255;
      }
    }

    const input = await sharp(raw, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();

    const result = await posterizeBuffer(
      input,
      makeBasePreset({
        levels: 4,
        smooth: 7,
        outline: {
          enabled: true,
          threshold: 40,
          strength: 1.0,
          thickness: 1,
          color: '#050505',
          alphaEdge: false,
          alphaThreshold: 128,
        },
      }),
    );

    // Because smooth=7 removes the 2px stripe before edge detection, no outline pixels should appear.
    let outlinePixels = 0;
    for (let i = 0; i < result.data.length; i += 4) {
      if (
        result.data[i] === 5 &&
        result.data[i + 1] === 5 &&
        result.data[i + 2] === 5
      ) {
        outlinePixels++;
      }
    }
    expect(outlinePixels).toBe(0);
  });

  it('rejects animated multi-frame GIF and WebP inputs with a clear error', async () => {
    const frame1 = await sharp(Buffer.alloc(4 * 4 * 4, 60), {
      raw: { width: 4, height: 4, channels: 4 },
    })
      .png()
      .toBuffer();
    const frame2 = await sharp(Buffer.alloc(4 * 4 * 4, 220), {
      raw: { width: 4, height: 4, channels: 4 },
    })
      .png()
      .toBuffer();

    const animatedGif = await sharp([frame1, frame2], {
      join: { animated: true },
    })
      .gif()
      .toBuffer();
    const animatedWebp = await sharp([frame1, frame2], {
      join: { animated: true },
    })
      .webp()
      .toBuffer();

    const preset = makeBasePreset();
    await expect(posterizeBuffer(animatedGif, preset)).rejects.toThrow(
      /Animated or multi-page images \(2 frames\/pages\) are not supported/,
    );
    await expect(posterizeBuffer(animatedWebp, preset)).rejects.toThrow(
      /Animated or multi-page images \(2 frames\/pages\) are not supported/,
    );
  });
});
