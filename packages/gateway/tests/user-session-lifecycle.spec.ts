import { afterEach, expect, it, vi } from 'vitest';
import { UserSessionLifecycle } from '../src/user-session-lifecycle.ts';
afterEach(() => {
  vi.useRealTimers();
});
it('refreshes idle expiry after each authenticated request', () => {
  vi.useFakeTimers();
  const expired = vi.fn();
  const lifecycle = new UserSessionLifecycle(1000, expired);
  lifecycle.acquire('one')();
  vi.advanceTimersByTime(900);
  lifecycle.acquire('one')();
  vi.advanceTimersByTime(900);
  expect(expired).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(expired).toHaveBeenCalledExactlyOnceWith('one');
  lifecycle.dispose();
});
it('retains overlapping requests and long-running SSE streams until all settle', () => {
  vi.useFakeTimers();
  const expired = vi.fn();
  const lifecycle = new UserSessionLifecycle(1000, expired);
  const first = lifecycle.acquire('one');
  const second = lifecycle.acquire('one');
  vi.advanceTimersByTime(10000);
  first();
  first();
  vi.advanceTimersByTime(10000);
  expect(expired).not.toHaveBeenCalled();
  second();
  vi.advanceTimersByTime(1000);
  expect(expired).toHaveBeenCalledExactlyOnceWith('one');
  lifecycle.dispose();
});
it('cancels timers and ignores request releases after teardown', () => {
  vi.useFakeTimers();
  const expired = vi.fn();
  const lifecycle = new UserSessionLifecycle(1000, expired);
  lifecycle.acquire('one')();
  const release = lifecycle.acquire('two');
  lifecycle.dispose();
  release();
  vi.advanceTimersByTime(10000);
  expect(expired).not.toHaveBeenCalled();
});
