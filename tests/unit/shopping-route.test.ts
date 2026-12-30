import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const copy = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
vi.mock('@/server/shopping/index.server', () => ({
  updateShoppingItem: update,
  copyShoppingItem: copy,
}));
vi.mock('@/server/access/index.server', () => ({ AccessDeniedError: class extends Error {} }));
import { POST } from '../../app/api/shopping/item/route';

function request(origin: string | null, intent?: string) {
  const form = new FormData();
  form.set('scope', 'family');
  if (intent) form.set('intent', intent);
  return new NextRequest('https://family.example/api/shopping/item', {
    method: 'POST',
    headers: origin ? { origin, host: 'family.example' } : { host: 'family.example' },
    body: form,
  });
}

beforeEach(() => update.mockReset());

describe('Изменение покупки', () => {
  it('возвращает 409 при устаревшей версии', async () => {
    update.mockResolvedValue('conflict');
    const response = await POST(request('https://family.example'));
    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('возвращает JSON при конфликте и создаёт копию только по явному запросу', async () => {
    update.mockResolvedValue('conflict');
    const original = request('https://family.example');
    original.headers.set('accept', 'application/json');
    const response = await POST(original);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, reason: 'conflict' });
    expect(copy).not.toHaveBeenCalled();
    copy.mockResolvedValue({ message: 'Позиция добавлена.' });
    expect((await POST(request('https://family.example', 'copy'))).status).toBe(200);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });
  it('отклоняет запросы с чужого origin до изменения данных', async () => {
    expect((await POST(request('https://other.example'))).status).toBe(403);
    expect((await POST(request(null))).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
  it('после успешного сохранения возвращает пользователя к списку', async () => {
    update.mockResolvedValue('updated');
    const response = await POST(request('https://family.example'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://family.example/shopping?scope=family');
  });
});
