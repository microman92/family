import { it, expect, vi } from 'vitest';
import { onRequestError } from '../../instrumentation';
it('logs only an incident id and a predefined area', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await onRequestError(
      new Error('private note'),
      { path: '/invite?token=sensitive', method: 'GET', headers: { authorization: 'private' } },
      {
        routerKind: 'App Router',
        routeType: 'route',
        routePath: '/invite/[code]',
        revalidateReason: undefined,
      },
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0]![0])).toEqual({
      event: 'family.failure',
      area: 'route',
      incident: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  } finally {
    log.mockRestore();
  }
});
