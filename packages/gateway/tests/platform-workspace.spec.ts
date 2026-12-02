import type { Workspace } from '@deepseek-ai/dsh-workspace';
import { expect, it, vi } from 'vitest';
import { PlatformWorkspaceLifecycle, resolveIntegratedPlatform } from '../src/platform-workspace.ts';
it(
  'uses the configured display name for the trusted upstream rather than the default platform',
  () => {
    const platforms = [
      { id: 'scheduler', name: '调度平台', loginUrl: 'https://scheduler.example/login' },
      { id: 'operations', name: '运维测试平台', loginUrl: 'https://operations.example/api/login' },
    ];
    expect(
      resolveIntegratedPlatform(
        JSON.stringify(platforms),
        'https://operations.example',
      ),
    )
      .toEqual(
        { id: 'operations', name: '运维测试平台' },
      );
  },
);
it(
  'rejects unmatched and ambiguous origins instead of placing sessions in another platform workspace',
  () => {
    const platform = { id: 'one', name: 'One', loginUrl: 'https://one.example/login' };
    expect(
      () => resolveIntegratedPlatform(JSON.stringify([platform]), 'https://other.example'),
    ).toThrow(
      'exactly one',
    );
    expect(
      () => resolveIntegratedPlatform(
        JSON.stringify([platform, { ...platform, id: 'two' }]),
        'https://one.example',
      ),
    ).toThrow(
      'exactly one',
    );
  },
);
it(
  'rejects malformed metadata and non-array settings',
  () => {
    expect(() => resolveIntegratedPlatform('{}', 'https://one.example')).toThrow('array');
    expect(() => resolveIntegratedPlatform('[{"name":"One"}]', 'https://one.example')).toThrow(
      'required',
    );
  },
);
it(
  'defers registration, coalesces admission, and retains history when the configured title changes',
  async () => {
    let configuredTitle = 'First platform';
    const workspace = { id: 'stable-workspace', title: '', sessionIds: ['existing-diagnosis'] };
    const prepare = vi.fn(async () => {
      await Promise.resolve();
      workspace.title = configuredTitle;
      return workspace as unknown as Workspace;
    });
    const lifecycle = new PlatformWorkspaceLifecycle(prepare);
    expect(lifecycle.current).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
    const [first, concurrent] = await Promise.all([lifecycle.ensure(), lifecycle.ensure()]);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(first).toBe(concurrent);
    configuredTitle = 'Renamed platform';
    expect(await lifecycle.ensure()).toBe(first);
    expect(lifecycle.current?.title).toBe('Renamed platform');
    expect(lifecycle.current?.sessionIds).toEqual(['existing-diagnosis']);
  },
);
it(
  'retries a failed workspace admission without publishing a partial workspace',
  async () => {
    const workspace = { id: 'ready-workspace' } as Workspace;
    const prepare = vi.fn<() => Promise<Workspace>>()
      .mockRejectedValueOnce(new Error('registration failed'))
      .mockResolvedValue(workspace);
    const lifecycle = new PlatformWorkspaceLifecycle(prepare);
    await expect(lifecycle.ensure()).rejects.toThrow('registration failed');
    expect(lifecycle.current).toBeUndefined();
    await expect(lifecycle.ensure()).resolves.toBe(workspace);
  },
);
