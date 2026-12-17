import { describe, expect, it } from 'vitest';
import { PlatformConnectionRegistry } from '../src/platform-registry.ts';

const initial = {
  id: 'scmms',
  name: '集中运维',
  origin: 'http://scmms.test:9091',
  mcpToken: 'scmms-mcp',
  inboundTokens: ['scmms-in'],
  workspaceName: '集中运维',
  accounts: ['sysadm', 'agentadm'],
  agentPresets: ['ops-agent'],
  managementUser: 'agentadm',
};

describe('PlatformConnectionRegistry', () => {
  it('routes each inbound token to its own platform and updates without replacing the registry', () => {
    const registry = new PlatformConnectionRegistry(initial);
    expect(registry.forAuthorization('Bearer scmms-in')?.id).toBe('scmms');
    expect(registry.default.managementUser).toBe('agentadm');
    registry.configure([
      initial,
      {
        id: 'fanyun', name: '泛云调度', loginUrl: 'http://fanyun.test:8080',
        authToken: 'fanyun-mcp', inboundToken: 'fanyun-in', workspaceName: '泛云调度',
        agentPresets: ['schedule-agent', 'job-agent', 'ops-agent'],
      },
    ], 'fanyun');
    expect(registry.forAuthorization('Bearer fanyun-in')).toMatchObject({
      id: 'fanyun', origin: 'http://fanyun.test:8080', mcpToken: 'fanyun-mcp',
      workspaceName: '泛云调度', agentPresets: ['schedule-agent', 'job-agent', 'ops-agent'],
    });
    expect(registry.forAuthorization('Bearer scmms-in')?.origin).toBe('http://scmms.test:9091');
    expect(registry.get('scmms').managementUser).toBe('agentadm');
    expect(registry.default.id).toBe('fanyun');
  });

  it('inherits the existing inbound token when a saved platform leaves the new field empty', () => {
    const registry = new PlatformConnectionRegistry(initial);
    registry.configure([{ ...initial, inboundToken: '' }]);
    expect(registry.forAuthorization('Bearer scmms-in')?.id).toBe('scmms');
  });

  it('rejects ambiguous inbound tokens and unavailable platforms', () => {
    const registry = new PlatformConnectionRegistry(initial);
    expect(registry.forAuthorization('Bearer wrong')).toBeUndefined();
    expect(() => registry.configure([
      initial,
      { ...initial, id: 'other', origin: undefined, loginUrl: 'http://other.test' },
    ])).toThrow('inbound token');
    expect(registry.forAuthorization('Bearer scmms-in')?.id).toBe('scmms');
  });
});
