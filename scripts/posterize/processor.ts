import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import type { PosterizePreset } from './presets.ts';

export const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.webp',
  '.jpg',
  '.jpeg',
  '.tif',
  '.tiff',
  '.avif',
  '.gif',
]);

export interface PosterizedRawImage {
  data: Buffer;
  width: number;
  height: number;
}

export interface ProcessedFileResult {
  inputPath: string;
  outputPath: string;
  width: number;
  height: number;
}

function parseHexColor(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function quantizeChannel(value: number, levels: number): number {
  const maxIndex = levels - 1;
  const bucket = Math.round((value / 255) * maxIndex);
  return Math.round((bucket * 255) / maxIndex);
}

function computeSobelMagnitude(
  rgb: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  let maxMag = 0;

  for (let channel = 0; channel < 3; channel++) {
    let gx = 0;
    let gy = 0;

    for (let ky = -1; ky <= 1; ky++) {
      const sy = Math.min(height - 1, Math.max(0, y + ky));
      for (let kx = -1; kx <= 1; kx++) {
        const sx = Math.min(width - 1, Math.max(0, x + kx));
        const sample = rgb[(sy * width + sx) * 4 + channel];

        const wx = kx === 0 ? 0 : kx * (ky === 0 ? 2 : 1);
        const wy = ky === 0 ? 0 : ky * (kx === 0 ? 2 : 1);
        gx += sample * wx;
        gy += sample * wy;
      }
    }

    const mag = Math.hypot(gx, gy) / 4;
    if (mag > maxMag) {
      maxMag = mag;
    }
  }

  return maxMag;
}

function hasTransparentNeighbor(
  alpha: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  alphaThreshold: number,
): boolean {
  const offsets: readonly (readonly [number, number])[] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  for (const [dx, dy] of offsets) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
      continue;
    }
    if (alpha[ny * width + nx] < alphaThreshold) {
      return true;
    }
  }

  return false;
}

const EDGE_MEDIAN_SIZE = 3;
const MIN_INTERNAL_EDGE_PIXELS = 6;

function filterSpeckles(
  mask: Uint8Array,
  width: number,
  height: number,
  minComponentPixels: number,
): Uint8Array {
  const cleaned = new Uint8Array(mask.length);
  const visited = new Uint8Array(mask.length);
  const stack: number[] = [];
  const component: number[] = [];

  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || visited[start] === 1) {
      continue;
    }

    stack.length = 0;
    component.length = 0;
    stack.push(start);
    visited[start] = 1;

    while (stack.length > 0) {
      const idx = stack.pop();
      if (idx === undefined) {
        break;
      }
      component.push(idx);
      const x = idx % width;
      const y = (idx - x) / width;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) {
          continue;
        }
        const rowOffset = ny * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) {
            continue;
          }
          const nx = x + dx;
          if (nx < 0 || nx >= width) {
            continue;
          }
          const neighbor = rowOffset + nx;
          if (mask[neighbor] === 1 && visited[neighbor] === 0) {
            visited[neighbor] = 1;
            stack.push(neighbor);
          }
        }
      }
    }

    if (component.length >= minComponentPixels) {
      for (const idx of component) {
        cleaned[idx] = 1;
      }
    }
  }

  return cleaned;
}

function dilateMask(
  mask: Uint8Array,
  width: number,
  height: number,
  thickness: number,
): Uint8Array {
  if (thickness <= 1) {
    return mask;
  }

  const radius = thickness - 1;
  const radiusSq = radius * radius;
  const offsets: Array<readonly [number, number]> = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= radiusSq) {
        offsets.push([dx, dy]);
      }
    }
  }

  const dilated = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[rowOffset + x] === 0) {
        continue;
      }
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          dilated[ny * width + nx] = 1;
        }
      }
    }
  }

  return dilated;
}

export async function posterizeBuffer(
  inputBuffer: Buffer,
  preset: PosterizePreset,
): Promise<PosterizedRawImage> {
  const metadata = await sharp(inputBuffer).metadata();
  if ((metadata.pages ?? 1) > 1) {
    throw new Error(
      `Animated or multi-page images (${metadata.pages} frames/pages) are not supported; provide a single-frame image.`,
    );
  }

  const original = await sharp(inputBuffer)
    .autoOrient()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = original.info;
  const pixelCount = width * height;
  const originalAlpha = new Uint8Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    originalAlpha[i] = original.data[i * 4 + 3];
  }

  let basePipeline = sharp(inputBuffer).autoOrient().ensureAlpha();

  if (!preset.preserveAlpha) {
    basePipeline = basePipeline
      .flatten({ background: '#ffffff' })
      .ensureAlpha();
  }

  if (preset.smooth >= 3) {
    basePipeline = basePipeline.median(preset.smooth);
  }

  if (preset.brightness !== 1 || preset.saturation !== 1) {
    basePipeline = basePipeline.modulate({
      brightness: preset.brightness,
      saturation: preset.saturation,
    });
  }

  if (preset.contrast !== 1) {
    const offset = -(128 * preset.contrast) + 128;
    basePipeline = basePipeline.linear(preset.contrast, offset);
  }

  const colorPipeline =
    preset.sharpen.strength > 0
      ? basePipeline.clone().sharpen({
          sigma: preset.sharpen.sigma,
          m2: preset.sharpen.strength,
        })
      : basePipeline.clone();

  const styled = await colorPipeline.raw().toBuffer();
  const output = Buffer.allocUnsafe(pixelCount * 4);

  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4;
    const alpha = preset.preserveAlpha ? originalAlpha[i] : 255;

    if (alpha === 0) {
      output[base] = 0;
      output[base + 1] = 0;
      output[base + 2] = 0;
      output[base + 3] = 0;
      continue;
    }

    output[base] = quantizeChannel(styled[base], preset.levels);
    output[base + 1] = quantizeChannel(styled[base + 1], preset.levels);
    output[base + 2] = quantizeChannel(styled[base + 2], preset.levels);
    output[base + 3] = alpha;
  }

  if (preset.outline.enabled && preset.outline.strength > 0) {
    const [outlineR, outlineG, outlineB] = parseHexColor(preset.outline.color);
    const { threshold, strength, thickness, alphaEdge, alphaThreshold } =
      preset.outline;
    const keep = 1 - strength;
    const edgePipeline = basePipeline.clone();
    if (preset.smooth < EDGE_MEDIAN_SIZE) {
      edgePipeline.median(EDGE_MEDIAN_SIZE);
    }
    const edgeSource = await edgePipeline.raw().toBuffer();
    const silhouetteMask = new Uint8Array(pixelCount);
    const internalMask = new Uint8Array(pixelCount);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const alpha = preset.preserveAlpha ? originalAlpha[index] : 255;
        if (alpha < alphaThreshold) {
          continue;
        }

        const isAlphaSilhouette =
          preset.preserveAlpha &&
          alphaEdge &&
          hasTransparentNeighbor(
            originalAlpha,
            width,
            height,
            x,
            y,
            alphaThreshold,
          );

        if (isAlphaSilhouette) {
          silhouetteMask[index] = 1;
        } else if (
          computeSobelMagnitude(edgeSource, width, height, x, y) >= threshold
        ) {
          internalMask[index] = 1;
        }
      }
    }

    const cleanedInternal = filterSpeckles(
      internalMask,
      width,
      height,
      MIN_INTERNAL_EDGE_PIXELS,
    );
    const edgeMask = new Uint8Array(pixelCount);
    for (let index = 0; index < pixelCount; index++) {
      if (silhouetteMask[index] === 1 || cleanedInternal[index] === 1) {
        edgeMask[index] = 1;
      }
    }

    const finalMask = dilateMask(edgeMask, width, height, thickness);

    for (let index = 0; index < pixelCount; index++) {
      if (finalMask[index] === 0) {
        continue;
      }
      const alpha = preset.preserveAlpha ? originalAlpha[index] : 255;
      if (alpha < alphaThreshold) {
        continue;
      }
      const base = index * 4;
      output[base] = Math.round(output[base] * keep + outlineR * strength);
      output[base + 1] = Math.round(
        output[base + 1] * keep + outlineG * strength,
      );
      output[base + 2] = Math.round(
        output[base + 2] * keep + outlineB * strength,
      );
    }
  }

  return { data: output, width, height };
}

function encodeImage(raw: PosterizedRawImage, outputPath: string): Sharp {
  const ext = path.extname(outputPath).toLowerCase();
  const base = sharp(raw.data, {
    raw: {
      width: raw.width,
      height: raw.height,
      channels: 4,
    },
  });

  switch (ext) {
    case '.png':
      return base.png();
    case '.webp':
      return base.webp({ quality: 92, alphaQuality: 100 });
    case '.jpg':
    case '.jpeg':
      return base.flatten({ background: '#ffffff' }).jpeg({ quality: 92 });
    case '.tif':
    case '.tiff':
      return base.tiff();
    case '.avif':
      return base.avif({ quality: 80 });
    case '.gif':
      return base.gif();
    default:
      throw new Error(
        `Unsupported output image extension "${ext || '(none)'}" for "${outputPath}". Supported: ${[...SUPPORTED_IMAGE_EXTENSIONS].join(', ')}`,
      );
  }
}

export async function posterizeFile(
  inputPath: string,
  outputPath: string,
  preset: PosterizePreset,
): Promise<ProcessedFileResult> {
  const inputBuffer = await readFile(inputPath);
  const raw = await posterizeBuffer(inputBuffer, preset);
  const encoded = await encodeImage(raw, outputPath).toBuffer();

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, encoded);

  return {
    inputPath,
    outputPath,
    width: raw.width,
    height: raw.height,
  };
}

async function collectImageFiles(
  rootDir: string,
  excludedDir?: string,
): Promise<string[]> {
  const results: string[] = [];

  async function walk(currentDir: string): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (excludedDir && path.resolve(fullPath) === excludedDir) {
          continue;
        }
        await walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_IMAGE_EXTENSIONS.has(ext)) {
          results.push(fullPath);
        }
      }
    }
  }

  await walk(rootDir);
  return results;
}

export async function posterizeDirectory(
  inputDir: string,
  outputDir: string,
  preset: PosterizePreset,
): Promise<ProcessedFileResult[]> {
  const resolvedInput = path.resolve(inputDir);
  const resolvedOutput = path.resolve(outputDir);
  const excludedDir =
    resolvedOutput !== resolvedInput &&
    resolvedOutput.startsWith(`${resolvedInput}${path.sep}`)
      ? resolvedOutput
      : undefined;

  const files = await collectImageFiles(resolvedInput, excludedDir);
  if (files.length === 0) {
    throw new Error(`No supported image files found in "${inputDir}".`);
  }

  const results: ProcessedFileResult[] = [];
  for (const inputFile of files) {
    const relativePath = path.relative(resolvedInput, inputFile);
    const outputFile = path.join(resolvedOutput, relativePath);
    results.push(await posterizeFile(inputFile, outputFile, preset));
  }

  return results;
}
