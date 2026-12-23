/**
 * Oturum testlerinin sahte sunucusu: jetonu saate göre denetler, yeniler ve
 * kapatır. Sözleşme gerçek sunucuyla aynıdır: yenilenen jeton aynı oturum
 * kimliğini taşır, eski jeton kendi süresi dolana kadar geçer.
 */
import { act, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import type { MyAccess } from '../api/types';
import { accountSummary, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes, user as ayse } from './fakeApi';

export const SN = 1000;
export const DK = 60 * SN;
export const SAAT = 60 * DK;

type Kayit = { kisi: typeof ayse; acilis: number; kapali: boolean };
type Icerik = { sid: string; sub: string; iat: number; exp: number };

const kodla = (deger: unknown) => btoa(JSON.stringify(deger)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
export function jetonIcerigi(istek: FakeRequest | string): Icerik | null {
  const jeton = typeof istek === 'string' ? istek : istek.headers.Authorization?.replace('Bearer ', '');
  if (!jeton?.includes('.')) return null;
  return JSON.parse(atob(jeton.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Icerik;
}

export const SURESI_DOLDU = reply(401, { statusCode: 401, code: 'SESSION_EXPIRED', message: 'Oturumunuzun süresi doldu, yeniden giriş yapın.' });
export const KAPATILDI = reply(401, { statusCode: 401, code: 'SESSION_ENDED', message: 'Oturum kapatıldı, yeniden giriş yapın.' });

export function oturumSunucusu({ omur = 3600, enCok = 12 * 3600, erisim = ownerAccess() as MyAccess, saatFarki = 0 } = {}) {
  const oturumlar = new Map<string, Kayit>();
  /** Sunucunun saati; `saatFarki` cihaz saatinin sunucudan ne kadar ileride olduğudur. */
  const simdi = () => Math.floor((Date.now() - saatFarki) / 1000);
  let sira = 0;
  const ver = (sid: string) => {
    const kayit = oturumlar.get(sid)!;
    const iat = simdi();
    return `x.${kodla({ sid, sub: kayit.kisi.id, iat, exp: Math.min(iat + omur, kayit.acilis + enCok), n: ++sira })}.imza`;
  };
  const ac = (kisi = ayse, once = 0) => {
    const sid = `oturum-${oturumlar.size + 1}`;
    oturumlar.set(sid, { kisi, acilis: simdi() - once / 1000, kapali: false });
    return ver(sid);
  };
  const denetle = (istek: FakeRequest) => {
    const jeton = jetonIcerigi(istek);
    const kayit = jeton && oturumlar.get(jeton.sid);
    if (!jeton || !kayit) return reply(401, { statusCode: 401, message: 'Unauthorized' });
    if (kayit.kapali) return KAPATILDI;
    return jeton.exp <= simdi() ? SURESI_DOLDU : null;
  };
  /** Yolu oturum denetiminin arkasına alır. */
  const korumali = (yol: Route): Route => (istek: FakeRequest) =>
    denetle(istek) ?? (typeof yol === 'function' ? (yol as (r: FakeRequest) => unknown)(istek) : yol);
  const yenile = (istek: FakeRequest) => ({ accessToken: ver(jetonIcerigi(istek)!.sid), renewAfterSeconds: Math.max(1, Math.min(300, Math.floor(omur / 4))) });
  const girisYaniti = (kisi = ayse) => ({ accessToken: ac(kisi), user: kisi, accounts: [accountSummary(erisim)] });
  const yollar = (ek: Record<string, Route> = {}): Record<string, Route> => ({
    ...Object.fromEntries(Object.entries({ ...signedInRoutes(erisim), 'POST /auth/session/renew': yenile, ...ek }).map(([k, v]) => [k, k.startsWith('POST /auth/login') ? v : korumali(v)])),
    // Çıkış süresi dolmuş jetonu da kabul eder.
    'POST /auth/logout': ek['POST /auth/logout'] ?? ((istek: FakeRequest) => {
      const kayit = oturumlar.get(jetonIcerigi(istek)?.sid ?? '');
      if (kayit) kayit.kapali = true;
      return reply(200, { ok: true });
    }),
    ...(ek['POST /auth/login'] ? {} : {
      'POST /auth/login': (istek: FakeRequest) => (istek.body.password === 'dogru-parola' ? girisYaniti() : reply(401, { message: 'E-posta ya da parola hatalı.' })),
    }),
  });
  return { ac, ver, yenile, girisYaniti, yollar, kapat: (sid: string) => { oturumlar.get(sid)!.kapali = true; }, acik: (sid: string) => !oturumlar.get(sid)!.kapali };
}

/** Saat ilerletilebilir; ekranın kendi beklemeleri gerçek hızda akar. */
export function saatiKur() {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
}
export const ilerlet = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Kişinin ekrana dokunması. */
export async function dokun() {
  fireEvent.pointerDown(document.body);
  await ilerlet(50);
}

/** Başka sekmenin yazdığı anahtarı tarayıcının bildireceği biçimde bildirir. */
export async function baskaSekmeYazar(anahtar: string, deger: string | null) {
  const eski = localStorage.getItem(anahtar);
  if (deger === null) localStorage.removeItem(anahtar);
  else localStorage.setItem(anahtar, deger);
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: anahtar, oldValue: eski, newValue: deger })); });
  await ilerlet(50);
}

/**
 * Aynı belgede açılan iki uygulama tek localStorage'ı paylaşır ama jsdom bu
 * durumda `storage` olayı üretmez. Yazılan her değişiklik ardından bildirilir.
 */
export function sekmeleriBagla() {
  const bildir = (key: string, oldValue: string | null, newValue: string | null) => {
    if (oldValue !== newValue) setTimeout(() => act(() => { window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue })); }), 0);
  };
  const yaz = Storage.prototype.setItem;
  const sil = Storage.prototype.removeItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    const eski = this.getItem(k);
    yaz.call(this, k, v);
    if (this === localStorage) bildir(k, eski, v);
  });
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, k: string) {
    const eski = this.getItem(k);
    sil.call(this, k);
    if (this === localStorage) bildir(k, eski, null);
  });
}

/** Ağın kesilip geri gelmesi ve pencereye dönülmesi. */
export function agDondu() {
  act(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/**
 * Sayfadaki baskı kurallarını ekranda uygular; `toBeVisible` ile kâğıtta neyin
 * görüneceği sınanır. Dönen işlev kuralları geri alır.
 */
export function baskiyiUygula() {
  const kurallar = Array.from(document.styleSheets).flatMap((s) => Array.from(s.cssRules))
    .filter((k): k is CSSMediaRule => k.type === CSSRule.MEDIA_RULE && (k as CSSMediaRule).media.mediaText === 'print')
    .flatMap((k) => Array.from(k.cssRules, (r) => r.cssText));
  const stil = document.createElement('style');
  stil.textContent = kurallar.join('\n');
  document.head.append(stil);
  return () => stil.remove();
}
