import { expect, it } from 'vitest';

it('projects pending, completed, and rejected native approvals without a solution store', async () => {
  const { projectApprovalEvents } = await import('../src/approval-integration/event-projection.ts');
  const events = [
    { type: 'tool/call', time: 1, data: { callId: 'call-done', name: 'mcp__ops__run_script', arguments: '{"asset_id":1,"script":"true"}' } },
    { type: 'approval/asked', time: 2, data: { id: 'approval-done', toolName: 'mcp__ops__run_script', callId: 'call-done', reason: '执行空操作' } },
    { type: 'approval/decided', time: 3, data: { id: 'approval-done', outcome: 'allowed-once' } },
    { type: 'tool/result', time: 4, data: { message: { source: { callId: 'call-done' }, isError: false, content: [{ type: 'text', text: 'ok' }] } } },
    { type: 'approval/asked', time: 5, data: { id: 'approval-pending', toolName: 'mcp__ops__run_script', callId: 'call-pending' } },
    { type: 'approval/asked', time: 6, data: { id: 'approval-rejected', toolName: 'mcp__ops__run_script', callId: 'call-rejected' } },
    { type: 'approval/decided', time: 7, data: { id: 'approval-rejected', outcome: 'rejected' } },
  ];
  const rows = projectApprovalEvents('session-one', events);
  expect(rows).toHaveLength(3);
  expect(rows.find(row => row.id === 'call-pending')).toMatchObject({ status: 'pending', sessionId: 'session-one' });
  expect(rows.find(row => row.id === 'call-rejected')).toMatchObject({ status: 'rejected', decision: { outcome: 'rejected' } });
  expect(rows.find(row => row.id === 'call-done')).toMatchObject({
    status: 'done',
    decision: { outcome: 'allowed-once' },
    call: { arguments: { asset_id: 1, script: 'true' } },
    result: { isError: false },
  });
});

it('emits the existing platform permission card for a native approval in the active turn', async () => {
  const { NativeTurnStream } = await import('../src/session-adapter/sse-event-projector.ts');
  const stream = new NativeTurnStream(7);
  stream.event({
    type: 'tool/call',
    data: {
      turn: 7,
      callId: 'call-approval',
      name: 'mcp__ks-scmms-ops__run_script',
      arguments: '{"asset_id":1,"script":"df -h"}',
    },
  } as never);
  const frames = stream.event({
    type: 'approval/asked',
    data: {
      id: 'approval-request',
      toolName: 'mcp__ks-scmms-ops__run_script',
      callId: 'call-approval',
      reason: '确认查看磁盘空间',
    },
  } as never);
  expect(frames).toEqual([{
    event: 'permission',
    data: {
      requestId: 'call-approval',
      tool: 'mcp__ks-scmms-ops__run_script',
      kind: '执行确认',
      input: '{"asset_id":1,"script":"df -h"}',
      reason: '确认查看磁盘空间',
    },
  }]);
});
