import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_PRESETS_DIR, listPresets, loadPreset } from './presets.ts';
import {
  posterizeDirectory,
  posterizeFile,
  SUPPORTED_IMAGE_EXTENSIONS,
} from './processor.ts';

export interface CliIO {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

const DEFAULT_IO: CliIO = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
};

const USAGE_TEXT = `Usage:
  npm run posterize -- --input <file-or-dir> --output <file-or-dir> --preset <name-or-path>
  npm run posterize -- --list-presets
  npm run posterize -- --help

Options:
  -i, --input <path>        Input image file or directory of images (or pass as first positional arg)
  -o, --output <path>       Output image file or output directory
  -p, --preset <name|path>  Preset name from presets/posterize/ (e.g. sprite, background) or JSON file path
      --list-presets        List all available committed presets
  -h, --help                Show this help message

Supported image formats:
  ${[...SUPPORTED_IMAGE_EXTENSIONS].join(', ')}

Examples:
  npm run posterize -- -i raw/doge.png -o out/doge.png -p sprite
  npm run posterize -- -i raw/backgrounds -o out/backgrounds -p background
  npm run posterize -- -i raw/prop.webp -o out/prop.webp -p ./custom-preset.json`;

async function safeStat(targetPath: string) {
  try {
    return await stat(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function runCli(
  argv: string[],
  io: CliIO = DEFAULT_IO,
  presetsDir: string = DEFAULT_PRESETS_DIR,
): Promise<number> {
  let values: {
    input?: string;
    output?: string;
    preset?: string;
    'list-presets': boolean;
    help: boolean;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        input: { type: 'string', short: 'i' },
        output: { type: 'string', short: 'o' },
        preset: { type: 'string', short: 'p' },
        'list-presets': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    io.stderr(`Error: ${(error as Error).message}`);
    io.stderr('Run with --help to see usage.');
    return 1;
  }

  if (values.help) {
    io.stdout(USAGE_TEXT);
    return 0;
  }

  if (values['list-presets']) {
    try {
      const presets = await listPresets(presetsDir);
      if (presets.length === 0) {
        io.stdout(`No presets found in ${presetsDir}.`);
        return 0;
      }
      io.stdout('Available posterize presets:');
      for (const item of presets) {
        io.stdout(`  ${item.id} — ${item.preset.description}`);
      }
      return 0;
    } catch (error) {
      io.stderr(`Error: ${(error as Error).message}`);
      return 1;
    }
  }

  const inputArg = values.input ?? positionals[0];
  const extraArgs = positionals.slice(values.input === undefined ? 1 : 0);
  if (extraArgs.length > 0) {
    io.stderr(`Error: Unexpected argument(s): ${extraArgs.join(' ')}`);
    return 1;
  }
  const outputArg = values.output;
  const presetArg = values.preset;

  if (!inputArg) {
    io.stderr('Error: Missing required option --input <file-or-dir>.');
    io.stderr('Run with --help to see usage.');
    return 1;
  }
  if (!outputArg) {
    io.stderr('Error: Missing required option --output <file-or-dir>.');
    io.stderr('Run with --help to see usage.');
    return 1;
  }
  if (!presetArg) {
    io.stderr('Error: Missing required option --preset <name-or-path>.');
    io.stderr('Run with --list-presets to view available presets.');
    return 1;
  }

  try {
    const loadedPreset = await loadPreset(presetArg, presetsDir);
    const inputStat = await safeStat(inputArg);
    if (!inputStat) {
      io.stderr(`Error: Input path does not exist: ${inputArg}`);
      return 1;
    }

    if (inputStat.isDirectory()) {
      const outputStat = await safeStat(outputArg);
      if (outputStat?.isFile()) {
        io.stderr(
          `Error: Output path "${outputArg}" is an existing file, but input "${inputArg}" is a directory.`,
        );
        return 1;
      }

      const results = await posterizeDirectory(
        inputArg,
        outputArg,
        loadedPreset.preset,
      );
      io.stdout(
        `Posterized ${results.length} image(s) using preset "${loadedPreset.preset.name}" -> ${outputArg}`,
      );
      return 0;
    }

    if (!inputStat.isFile()) {
      io.stderr(
        `Error: Input path is neither a file nor a directory: ${inputArg}`,
      );
      return 1;
    }

    const outputStat = await safeStat(outputArg);
    const treatOutputAsDir =
      outputStat?.isDirectory() ||
      outputArg.endsWith('/') ||
      outputArg.endsWith(path.sep);
    const finalOutputPath = treatOutputAsDir
      ? path.join(outputArg, path.basename(inputArg))
      : outputArg;

    const result = await posterizeFile(
      inputArg,
      finalOutputPath,
      loadedPreset.preset,
    );
    io.stdout(
      `Posterized ${result.inputPath} (${result.width}x${result.height}) using preset "${loadedPreset.preset.name}" -> ${result.outputPath}`,
    );
    return 0;
  } catch (error) {
    io.stderr(`Error: ${(error as Error).message}`);
    return 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
