import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
it.each([false, true])(
  'enforces native ownership and completed diagnosis through the real Web Gateway (success=%s)',
  async (success) => {
    const home = await mkdtemp(join(tmpdir(), 'native-gateway-composition-'));
    try {
      const patch = join(home, 'probe.yml');
      await writeFile(
        patch,
        JSON.stringify(
          [
            {
              insert: [
                {
                  id: 'native-gateway-probe',
                  name: resolve('packages/gateway/tests/fixtures/native-gateway-probe.ts'),
                },
              ],
            },
          ],
        ),
      );
      const child = spawn(
        process.execPath,
        [
          '--import',
          'tsx/esm',
          'apps/cli/src/bin.ts',
          '--profile',
          'web',
          '--patch',
          patch,
          '--host',
          '127.0.0.1',
          '--port',
          '0',
          '--no-open',
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            DSH_NATIVE_PROBE_HOME: home,
            DSH_NATIVE_PROBE_SUCCESS: success ? '1' : '0',
            DSH_HOME: join(home, 'home'),
            DSH_AGENTS_HOME: join(home, 'agents'),
            DSH_TELEMETRY_DISABLED: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      );
      let output = '';
      let verified = false;
      child.stdout!.on('data', (chunk) => {
        output += String(chunk);
      });
      child.stderr!.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('did not activate')) {
          child.kill('SIGTERM');
        }
      });
      child.on('message', (message: { nativeGatewayVerified?: boolean }) => {
        if (message.nativeGatewayVerified === true) {
          verified = true;
          child.kill('SIGTERM');
        }
      });
      const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          child.on('error', reject);
          child.on('close', resolve);
        });
        expect(verified, output).toBe(true);
        expect(code, output).toBe(0);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
  40000,
);
