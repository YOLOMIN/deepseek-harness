import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
it(
  'binds delegated native capabilities through a real profile Loader and Agent factory',
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'native-platform-composition-'));
    try {
      const patch = join(home, 'probe.yml');
      await writeFile(patch, `- insert:
    - id: native-platform-probe
      name: ${JSON.stringify(resolve('packages/gateway/tests/fixtures/native-probe.ts'))}
`);
      const child = spawn(
        process.execPath,
        ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'acp', '--patch', patch],
        {
          cwd: process.cwd(),
          env: { ...process.env, DSH_NATIVE_PROBE_HOME: home },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
      });
      child.stderr.on(
        'data',
        (chunk) => {
          output += String(chunk);
          if (output.includes('NATIVE_PLATFORM_SCOPE_VERIFIED')
            || output.includes('did not activate')) {
            child.stdin.end();
          }
        },
      );
      const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          child.on('error', reject);
          child.on('close', resolve);
        });
        expect(output).toContain('NATIVE_PLATFORM_SCOPE_VERIFIED');
        expect(code).toBe(0);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
  40000,
);
