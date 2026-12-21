/**
 * Sunucu iletisinin istemci tarafı (dil açığı kapatma, e-web): her istek
 * panelin etkin dilini `Accept-Language` olarak gönderir; sunucunun çevrilmiş
 * iletisi olduğu gibi gösterilir. Türkçede davranış aynı kalır.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../i18n';
import { fakeApi, reply } from '../test/fakeApi';
import { createApi } from './client';

afterEach(() => setLanguage('tr', { remember: false }));

describe('Accept-Language', () => {
  it('istek, indirme ve yükleme etkin dili gönderir; dil değişince başlık da değişir', async () => {
    const api = fakeApi({ 'GET /me': {}, 'GET /rapor.csv': 'x', 'POST /dosya': {} });
    const client = createApi({ getToken: () => 'tok', getAccountId: () => 'acc', fetchImpl: api.fetchImpl });
    await client.get('/me');
    await setLanguage('de', { remember: false });
    await client.get('/me', { account: false });
    await client.download('/rapor.csv', 'rapor.csv');
    await client.upload('/dosya', new FormData());
    expect(api.calls.map((c) => c.headers['Accept-Language'])).toEqual(['tr', 'de', 'de', 'de']);
    expect(api.calls[0].headers).toMatchObject({ Accept: 'application/json', Authorization: 'Bearer tok', 'X-Account-Id': 'acc' });
    expect(api.calls[1].headers['X-Account-Id']).toBeUndefined();
  });

  it('sunucunun çevrilmiş iletisi olduğu gibi gösterilir; kod ve durum korunur', async () => {
    await setLanguage('en', { remember: false });
    const api = fakeApi({ 'DELETE /roles/x': reply(409, { code: 'ROLE_IN_USE', message: 'People are assigned to this role.' }) });
    const client = createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl: api.fetchImpl });
    await expect(client.delete('/roles/x')).rejects.toMatchObject({ status: 409, code: 'ROLE_IN_USE', message: 'People are assigned to this role.' });
  });

  it('giriş hatası (oturumsuz 401) çevrilmiş iletiyle gelir ve "oturum düştü"ye dönüşmez', async () => {
    await setLanguage('ru', { remember: false });
    const api = fakeApi({ 'POST /auth/login': reply(401, { message: 'Неверный адрес эл. почты или пароль.' }) }); // i18n-ignore
    const client = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: api.fetchImpl });
    await expect(client.post('/auth/login', {})).rejects.toMatchObject({ status: 401, message: 'Неверный адрес эл. почты или пароль.' }); // i18n-ignore
  });

  it('Türkçede 401 davranışı aynı: "hatalı" ileti kalır, oturumlu istekte tek tip ileti', async () => {
    const api = fakeApi({
      'POST /auth/login': reply(401, { message: 'E-posta veya parola hatalı.' }),
      'POST /auth/2fa': reply(401, { message: 'Giriş adımının süresi doldu. Yeniden giriş yapın.' }),
      'GET /me': reply(401, { message: 'Oturum kapatıldı, yeniden giriş yapın.' }),
    });
    const anon = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: api.fetchImpl });
    const authed = createApi({ getToken: () => 'tok', getAccountId: () => null, fetchImpl: api.fetchImpl });
    await expect(anon.post('/auth/login', {})).rejects.toMatchObject({ message: 'E-posta veya parola hatalı.' });
    await expect(anon.post('/auth/2fa', {})).rejects.toMatchObject({ message: 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.' });
    await expect(authed.get('/me')).rejects.toMatchObject({ message: 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.' });
  });
});
