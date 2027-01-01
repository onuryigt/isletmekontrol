import { describe, expect, it, vi } from 'vitest';

import { fakeApi, reply } from '../test/fakeApi';
import { ApiError, createApi, filenameFrom } from './client';

describe('API istemcisi', () => {
  it('jetonu ve seçili hesabı başlıklara ekler, hesapsız isteklerde hesap göndermez', async () => {
    const api = fakeApi({ 'GET /businesses': [], 'GET /me': {} });
    const client = createApi({ getToken: () => 'tok', getAccountId: () => 'acc', fetchImpl: api.fetchImpl });
    await client.get('/businesses');
    await client.get('/me', { account: false });
    expect(api.calls[0].headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Account-Id': 'acc' });
    expect(api.calls[1].headers['X-Account-Id']).toBeUndefined();
    expect(api.calls[0].headers['X-App-Version']).toMatch(/^[ -~]{1,40}$/);
    expect(api.calls[1].headers['X-App-Version']).toEqual(api.calls[0].headers['X-App-Version']);
  });

  it('ekran için konan yalıtma işaretleri kayda girmez', async () => {
    const api = fakeApi({ 'POST /tasks': {} });
    const client = createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl: api.fetchImpl });
    await client.post('/tasks', { title: 'نسخة \u2068Ayşe\u2069', lines: [{ note: '\u2068x\u2069' }] });
    expect(api.calls[0].body).toEqual({ title: 'نسخة Ayşe', lines: [{ note: 'x' }] });
  });

  it('doğrulama hatasını Türkçe ve alan adıyla gösterir', async () => {
    const api = fakeApi({ 'POST /auth/signup': reply(400, { message: ['password must be longer than or equal to 8 characters'] }) });
    const client = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: api.fetchImpl });
    await expect(client.post('/auth/signup', {})).rejects.toMatchObject({ status: 400, message: 'Parola en az 8 karakter olmalı.' });
  });

  it('sunucunun Türkçe mesajını olduğu gibi aktarır', async () => {
    const api = fakeApi({ 'DELETE /roles/x': reply(409, { message: 'Bu role atanmış kişiler var. Önce başka role taşıyın.' }) });
    const client = createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl: api.fetchImpl });
    await expect(client.delete('/roles/x')).rejects.toMatchObject({ message: 'Bu role atanmış kişiler var. Önce başka role taşıyın.' });
  });

  it('oturum düşünce (401) çıkış yaptırır', async () => {
    const api = fakeApi({ 'GET /me': reply(401, { message: 'Unauthorized' }) });
    const onUnauthorized = vi.fn();
    const client = createApi({ getToken: () => 'eski', getAccountId: () => null, onUnauthorized, fetchImpl: api.fetchImpl });
    const err = await client.get('/me').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('ağ hatasında anlaşılır mesaj verir', async () => {
    const client = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: (() => Promise.reject(new TypeError('x'))) as typeof fetch });
    await expect(client.get('/me')).rejects.toMatchObject({ status: 0, message: expect.stringContaining('Sunucuya ulaşılamadı') });
  });
});

describe('dosya adı', () => {
  it('Content-Disposition başlığından dosya adını çıkarır', () => {
    expect(filenameFrom('attachment; filename="mesai_2026-12-01_2026-12-10.csv"')).toBe('mesai_2026-12-01_2026-12-10.csv');
    expect(filenameFrom("attachment; filename*=UTF-8''g%C3%B6rev.csv")).toBe('görev.csv');
    expect(filenameFrom(null)).toBeNull();
  });
});
