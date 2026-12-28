import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliIO, runCli } from '../cli.ts';

const execFileAsync = promisify(execFile);

function createMemoryIO(): {
  io: CliIO;
  stdout: string[];
  stderr: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    },
    stdout,
    stderr,
  };
}

async function createSamplePng(filePath: string): Promise<void> {
  const width = 12;
  const height = 12;
  const raw = Buffer.alloc(width * height * 4, 200);
  await mkdir(path.dirname(filePath), { recursive: true });
  await sharp(raw, { raw: { width, height, channels: 4 } })
    .png()
    .toFile(filePath);
}

describe('posterize CLI', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rythm-pup-cli-'));
    tempDirs.push(dir);
    return dir;
  }

  it('prints usage with --help and lists committed presets with --list-presets', async () => {
    const helpRun = createMemoryIO();
    expect(await runCli(['--help'], helpRun.io)).toBe(0);
    expect(helpRun.stdout.join('\n')).toContain('--list-presets');
    expect(helpRun.stderr).toHaveLength(0);

    const listRun = createMemoryIO();
    expect(await runCli(['--list-presets'], listRun.io)).toBe(0);
    const listOutput = listRun.stdout.join('\n');
    expect(listOutput).toContain('background');
    expect(listOutput).toContain('sprite');
  });

  it('processes a single file and a directory of images using named and path presets', async () => {
    const dir = await makeTempDir();
    const inputFile = path.join(dir, 'raw', 'pup.png');
    const outputFile = path.join(dir, 'out', 'pup.png');
    await createSamplePng(inputFile);

    const singleRun = createMemoryIO();
    const singleExit = await runCli(
      ['-i', inputFile, '-o', outputFile, '-p', 'sprite'],
      singleRun.io,
    );
    expect(singleExit).toBe(0);
    await expect(access(outputFile)).resolves.toBeUndefined();

    // Custom JSON preset by file path on a directory input.
    const batchIn = path.join(dir, 'batch-in');
    const batchOut = path.join(dir, 'batch-out');
    await createSamplePng(path.join(batchIn, 'bg-1.png'));
    await createSamplePng(path.join(batchIn, 'bg-2.png'));

    const customPresetPath = path.join(dir, 'custom.json');
    await writeFile(
      customPresetPath,
      JSON.stringify({
        name: 'custom-bg',
        description: 'Custom background preset',
        levels: 6,
        smooth: 3,
        contrast: 1.1,
        saturation: 1.1,
        brightness: 1.0,
        sharpen: { sigma: 0.8, strength: 0.8 },
        outline: {
          enabled: false,
          threshold: 50,
          strength: 0,
          thickness: 1,
          color: '#000000',
          alphaEdge: false,
          alphaThreshold: 128,
        },
        preserveAlpha: true,
      }),
    );

    const dirRun = createMemoryIO();
    const dirExit = await runCli(
      ['--input', batchIn, '--output', batchOut, '--preset', customPresetPath],
      dirRun.io,
    );
    expect(dirExit).toBe(0);
    expect(dirRun.stdout.join('\n')).toContain('Posterized 2 image(s)');
    await expect(
      access(path.join(batchOut, 'bg-1.png')),
    ).resolves.toBeUndefined();
    await expect(
      access(path.join(batchOut, 'bg-2.png')),
    ).resolves.toBeUndefined();
  });

  it('returns exit code 1 with clear errors on missing or invalid arguments', async () => {
    const missingInput = createMemoryIO();
    expect(
      await runCli(['-o', 'out.png', '-p', 'sprite'], missingInput.io),
    ).toBe(1);
    expect(missingInput.stderr.join('\n')).toContain('--input');

    const badFlag = createMemoryIO();
    expect(await runCli(['--not-a-real-flag'], badFlag.io)).toBe(1);
    expect(badFlag.stderr.join('\n')).toContain('Error:');

    const missingPath = createMemoryIO();
    expect(
      await runCli(
        ['-i', '/nonexistent/path/image.png', '-o', 'out.png', '-p', 'sprite'],
        missingPath.io,
      ),
    ).toBe(1);
    expect(missingPath.stderr.join('\n')).toContain('does not exist');

    const extraWithFlag = createMemoryIO();
    expect(
      await runCli(
        ['-i', 'a.png', 'b.png', '-o', 'out', '-p', 'sprite'],
        extraWithFlag.io,
      ),
    ).toBe(1);
    expect(extraWithFlag.stderr.join('\n')).toContain(
      'Unexpected argument(s): b.png',
    );

    const extraPositional = createMemoryIO();
    expect(
      await runCli(
        ['a.png', 'b.png', 'c.png', '-o', 'out', '-p', 'sprite'],
        extraPositional.io,
      ),
    ).toBe(1);
    expect(extraPositional.stderr.join('\n')).toContain(
      'Unexpected argument(s): b.png c.png',
    );
  });

  it('runs directly via Node 22 native TypeScript execution', async () => {
    const { stdout } = await execFileAsync(process.execPath, [
      path.resolve('scripts/posterize/cli.ts'),
      '--list-presets',
    ]);
    expect(stdout).toContain('background');
    expect(stdout).toContain('sprite');
  });
});
