import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface SharpenConfig {
  sigma: number;
  strength: number;
}

interface OutlineConfig {
  enabled: boolean;
  threshold: number;
  strength: number;
  thickness: number;
  color: string;
  alphaEdge: boolean;
  alphaThreshold: number;
}

export interface PosterizePreset {
  name: string;
  description: string;
  levels: number;
  smooth: number;
  contrast: number;
  saturation: number;
  brightness: number;
  sharpen: SharpenConfig;
  outline: OutlineConfig;
  preserveAlpha: boolean;
}

export interface LoadedPreset {
  id: string;
  filePath: string;
  preset: PosterizePreset;
}

export class PresetValidationError extends Error {
  readonly issues: readonly string[];

  constructor(sourceLabel: string, issues: readonly string[]) {
    super(
      `Invalid posterize preset (${sourceLabel}):\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
    );
    this.name = 'PresetValidationError';
    this.issues = issues;
  }
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PRESETS_DIR = path.resolve(
  MODULE_DIR,
  '../../presets/posterize',
);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const TOP_LEVEL_KEYS = new Set([
  'name',
  'description',
  'levels',
  'smooth',
  'contrast',
  'saturation',
  'brightness',
  'sharpen',
  'outline',
  'preserveAlpha',
]);

const SHARPEN_KEYS = new Set(['sigma', 'strength']);

const OUTLINE_KEYS = new Set([
  'enabled',
  'threshold',
  'strength',
  'thickness',
  'color',
  'alphaEdge',
  'alphaThreshold',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
  issues: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      issues.push(`Unknown field "${prefix}${key}"`);
    }
  }
}

function readNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  issues: string[],
): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push(`"${key}" must be a non-empty string`);
    return '';
  }
  return value.trim();
}

function readBoolean(
  obj: Record<string, unknown>,
  key: string,
  fieldPath: string,
  issues: string[],
): boolean {
  const value = obj[key];
  if (typeof value !== 'boolean') {
    issues.push(`"${fieldPath}" must be a boolean`);
    return false;
  }
  return value;
}

function readNumberInRange(
  obj: Record<string, unknown>,
  key: string,
  fieldPath: string,
  min: number,
  max: number,
  issues: string[],
  integer = false,
): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push(`"${fieldPath}" must be a finite number`);
    return min;
  }
  if (integer && !Number.isInteger(value)) {
    issues.push(`"${fieldPath}" must be an integer`);
    return min;
  }
  if (value < min || value > max) {
    issues.push(`"${fieldPath}" must be between ${min} and ${max}`);
    return min;
  }
  return value;
}

export function validatePreset(
  raw: unknown,
  sourceLabel: string,
): PosterizePreset {
  if (!isPlainObject(raw)) {
    throw new PresetValidationError(sourceLabel, [
      'Preset root must be a JSON object',
    ]);
  }

  const issues: string[] = [];
  checkUnknownKeys(raw, TOP_LEVEL_KEYS, '', issues);

  const name = readNonEmptyString(raw, 'name', issues);
  const description = readNonEmptyString(raw, 'description', issues);
  const levels = readNumberInRange(
    raw,
    'levels',
    'levels',
    2,
    32,
    issues,
    true,
  );

  const smooth = readNumberInRange(raw, 'smooth', 'smooth', 0, 9, issues, true);
  if (smooth !== 0 && (smooth < 3 || smooth % 2 === 0)) {
    issues.push(
      '"smooth" must be 0 (disabled) or an odd integer between 3 and 9',
    );
  }

  const contrast = readNumberInRange(
    raw,
    'contrast',
    'contrast',
    0.5,
    3.0,
    issues,
  );
  const saturation = readNumberInRange(
    raw,
    'saturation',
    'saturation',
    0.0,
    3.0,
    issues,
  );
  const brightness = readNumberInRange(
    raw,
    'brightness',
    'brightness',
    0.5,
    2.0,
    issues,
  );
  const preserveAlpha = readBoolean(
    raw,
    'preserveAlpha',
    'preserveAlpha',
    issues,
  );

  let sharpen: SharpenConfig = { sigma: 1, strength: 0 };
  if (!isPlainObject(raw.sharpen)) {
    issues.push('"sharpen" must be an object with "sigma" and "strength"');
  } else {
    checkUnknownKeys(raw.sharpen, SHARPEN_KEYS, 'sharpen.', issues);
    sharpen = {
      sigma: readNumberInRange(
        raw.sharpen,
        'sigma',
        'sharpen.sigma',
        0.3,
        10.0,
        issues,
      ),
      strength: readNumberInRange(
        raw.sharpen,
        'strength',
        'sharpen.strength',
        0.0,
        5.0,
        issues,
      ),
    };
  }

  let outline: OutlineConfig = {
    enabled: false,
    threshold: 40,
    strength: 0,
    thickness: 1,
    color: '#000000',
    alphaEdge: false,
    alphaThreshold: 128,
  };
  if (!isPlainObject(raw.outline)) {
    issues.push(
      '"outline" must be an object with "enabled", "threshold", "strength", "thickness", "color", "alphaEdge", and "alphaThreshold"',
    );
  } else {
    checkUnknownKeys(raw.outline, OUTLINE_KEYS, 'outline.', issues);
    const enabled = readBoolean(
      raw.outline,
      'enabled',
      'outline.enabled',
      issues,
    );
    const threshold = readNumberInRange(
      raw.outline,
      'threshold',
      'outline.threshold',
      1,
      255,
      issues,
    );
    const strength = readNumberInRange(
      raw.outline,
      'strength',
      'outline.strength',
      0,
      1,
      issues,
    );
    const thickness = readNumberInRange(
      raw.outline,
      'thickness',
      'outline.thickness',
      1,
      5,
      issues,
      true,
    );
    const colorValue = raw.outline.color;
    let color = '#000000';
    if (typeof colorValue !== 'string' || !HEX_COLOR_RE.test(colorValue)) {
      issues.push(
        '"outline.color" must be a 6-digit hex color (e.g. "#1a1412")',
      );
    } else {
      color = colorValue.toLowerCase();
    }
    const alphaEdge = readBoolean(
      raw.outline,
      'alphaEdge',
      'outline.alphaEdge',
      issues,
    );
    const alphaThreshold = readNumberInRange(
      raw.outline,
      'alphaThreshold',
      'outline.alphaThreshold',
      1,
      255,
      issues,
      true,
    );
    outline = {
      enabled,
      threshold,
      strength,
      thickness,
      color,
      alphaEdge,
      alphaThreshold,
    };
  }

  if (issues.length > 0) {
    throw new PresetValidationError(sourceLabel, issues);
  }

  return {
    name,
    description,
    levels,
    smooth,
    contrast,
    saturation,
    brightness,
    sharpen,
    outline,
    preserveAlpha,
  };
}

async function loadPresetFile(filePath: string): Promise<LoadedPreset> {
  let content: string;
  try {
    content = await readFile(filePath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(`Preset file not found: ${filePath}`, { cause: error });
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(
      `Failed to parse preset JSON (${filePath}): ${(error as Error).message}`,
    );
  }

  const preset = validatePreset(parsed, filePath);
  return {
    id: path.basename(filePath, '.json'),
    filePath,
    preset,
  };
}

export async function listPresets(
  presetsDir: string = DEFAULT_PRESETS_DIR,
): Promise<LoadedPreset[]> {
  let entries: string[];
  try {
    entries = await readdir(presetsDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(`Presets directory not found: ${presetsDir}`);
    }
    throw error;
  }

  const jsonFiles = entries
    .filter((entry) => entry.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b));

  const presets: LoadedPreset[] = [];
  for (const fileName of jsonFiles) {
    presets.push(await loadPresetFile(path.join(presetsDir, fileName)));
  }
  return presets;
}

export async function loadPreset(
  presetRef: string,
  presetsDir: string = DEFAULT_PRESETS_DIR,
): Promise<LoadedPreset> {
  const trimmed = presetRef.trim();
  if (trimmed.length === 0) {
    throw new Error('Preset name or path cannot be empty.');
  }

  const looksLikePath =
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.endsWith('.json');

  if (looksLikePath) {
    return loadPresetFile(path.resolve(trimmed));
  }

  const presetPath = path.join(presetsDir, `${trimmed}.json`);
  try {
    return await loadPresetFile(presetPath);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
    ) {
      const available = await listPresets(presetsDir).catch(() => []);
      const names = available.map((item) => item.id).join(', ');
      const suffix = names
        ? ` Available presets: ${names}.`
        : ' No presets found in presets directory.';
      throw new Error(`Unknown preset "${trimmed}".${suffix}`);
    }
    throw error;
  }
}
