// Sürücü seçimi: işin yazıcısı (panelden) ile yerel yapılandırmadaki yazıcı birleştirilir.
//
// Yerel yazıcı (yapılandırma "yazdirma.yazicilar"):
//   { id?, ad, baglanti: 'ag' | 'usb' | 'sahte', host?, port?, usbAd?, yol?, kip?, durumSor?, sutun? }
// "id" paneldeki yazıcının kimliğidir; verilirse panelden gelen iş bu yazıcıyla eşleşir.
// Yerelde olmayan alanlar (IP, kapı) panelin gönderdiğinden alınır.
import { join } from 'node:path';

import { PrintError } from '../hata.js';
import { createAgDriver } from './ag.js';
import { createSahteDriver } from './sahte.js';
import { createUsbDriver } from './usb.js';

export const BAGLANTI = ['ag', 'usb', 'sahte'];

/** Panelin bağlantı türü ↔ yerel sürücü. */
export const toConnection = (baglanti) => (baglanti === 'usb' ? 'USB' : 'NETWORK');

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
const printerName = (name) => String(name ?? '').trim().toLocaleLowerCase('tr-TR');

/**
 * İşin yazıcısı için yerel ayarı bulur. Bulamazsa null (NO_PRINTER).
 * @param {object[]} locals yerel yazıcılar
 * @param {{ id?: string, name?: string, connection?: string, host?: string, port?: number, usbName?: string, columns?: number }} jp
 */
export function resolvePrinter(locals, jp = {}) {
  const name = printerName(jp.name);
  const byName = name ? locals.filter((l) => !l.id && printerName(l.ad) === name) : [];
  const local =
    locals.find((l) => l.id && l.id === jp.id) ??
    locals.find((l) => !l.id && l.ad === jp.id) ??
    locals.find((l) => l.baglanti === 'ag' && jp.host && l.host === jp.host && (Number(l.port) || 9100) === (Number(jp.port) || 9100)) ??
    locals.find((l) => l.baglanti === 'usb' && jp.usbName && (l.usbAd === jp.usbName || l.yol === jp.usbName)) ??
    (byName.length === 1 ? byName[0] : null);
  let derived = null;
  if (jp.connection === 'NETWORK' && jp.host) derived = { baglanti: 'ag', host: jp.host, port: jp.port };
  else if (jp.connection === 'USB' && jp.usbName) derived = { baglanti: 'usb', usbAd: jp.usbName };
  if (!local && !derived) return null;
  const merged = { ...(derived ?? {}), ...defined(local ?? {}) };
  merged.ad ??= jp.id ?? merged.host ?? merged.usbAd;
  merged.sutun ??= jp.columns;
  return merged;
}

/** Yerel yazıcının yapılandırmadaki adıyla ya da kimliğiyle bulunması. */
export const findLocal = (locals, key) => locals.find((l) => l.ad === key || l.id === key) ?? null;

/**
 * @param {object} spec resolvePrinter sonucu
 * @param {{ dataDir: string, platform?: string, connectTimeoutMs?: number, writeTimeoutMs?: number, statusWaitMs?: number }} ctx
 */
export function createDriver(spec, ctx) {
  if (!spec) throw new PrintError('NO_PRINTER', 'Bu iş için köprüde yazıcı tanımlı değil.');
  if (spec.baglanti === 'ag') return createAgDriver(spec, ctx);
  if (spec.baglanti === 'usb') return createUsbDriver(spec, ctx);
  if (spec.baglanti === 'sahte') return createSahteDriver(spec, { dir: join(ctx.dataDir, 'sahte-yazici') });
  throw new PrintError('UNSUPPORTED', `Bilinmeyen yazıcı bağlantısı: ${spec.baglanti}`);
}
