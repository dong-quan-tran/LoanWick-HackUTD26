import { afterEach, expect, test, vi } from 'vitest';
import { hasLiveExplanation, requestVerification } from '../src/adapters/verification-service';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('only a successful live explanation can be attributed to a model', () => {
  const live = { executionMode: 'live', assistantSummary: 'Review the equipment schedule.' } as const;
  expect(hasLiveExplanation(live)).toBe(true);
  expect(hasLiveExplanation({ ...live, executionMode: 'fixture' })).toBe(false);
  expect(hasLiveExplanation({ ...live, explanationError: 'TIMEOUT' })).toBe(false);
  expect(hasLiveExplanation({ ...live, assistantSummary: ' ' })).toBe(false);
});

test.each([
  [429, 'busy', /service is busy/],
  [200, '<html>', /invalid response/],
  [200, '{"findings":[]}', /incomplete results/],
  [422, '{"message":"Unreadable PDF"}', /Unreadable PDF/],
] as const)('rejects HTTP %i with body %s', async (status, body, message) => {
  vi.stubGlobal('fetch', async () => new Response(body, { status }));
  await expect(requestVerification()).rejects.toThrow(message);
});

test('a stalled request is aborted on timeout', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => reject(new Error('abort')));
  }));
  const failed = expect(requestVerification()).rejects.toThrow(/timed out/);
  await vi.advanceTimersByTimeAsync(150_000);
  await failed;
});
