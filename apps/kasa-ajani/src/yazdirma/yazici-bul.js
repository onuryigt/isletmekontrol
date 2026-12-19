// Bilgisayarda kurulu yazıcıları bulur ve "yazdirma.yazicilar" için öneri üretir.
// Yalnız Windows'ta çalışır (PowerShell Get-Printer). Ağ yazıcıları kapı adından
// (ör. "IP_192.168.1.50", "192.168.1.50_1") tanınır; ötekiler yazdırma kuyruğu adıyla gider.
import { execFile } from 'node:child_process';

import { PrintError } from './hata.js';

const SCRIPT = "$ErrorActionPreference='Stop';@(Get-Printer | Select-Object Name,PortName,DriverName,ShareName,Shared) | ConvertTo-Json -Compress";
/** Belge yazıcısı olmayan sanal kuyruklar. */
const VIRTUAL = /(pdf|xps|onenote|fax|faks|document writer|send to)/i;

const hostOf = (port) => {
  const m = /(?:^|[^\d])((?:\d{1,3}\.){3}\d{1,3})(?:[^\d]|$)/.exec(String(port ?? ''));
  return m && m[1].split('.').every((x) => Number(x) <= 255) ? m[1] : null;
};

/** PowerShell çıktısını (tek nesne ya da dizi) öneri listesine çevirir. */
export function parsePrinters(json) {
  let rows;
  try {
    rows = JSON.parse(String(json).trim() || '[]');
  } catch {
    throw new PrintError('DRIVER_ERROR', 'Yazıcı listesi okunamadı.');
  }
  return (Array.isArray(rows) ? rows : [rows])
    .filter((r) => r && typeof r.Name === 'string' && r.Name.trim())
    .map((r) => {
      const host = hostOf(r.PortName);
      const sanal = VIRTUAL.test(`${r.Name} ${r.DriverName ?? ''}`);
      return {
        ad: r.Name.trim(),
        kapi: String(r.PortName ?? ''),
        surucu: String(r.DriverName ?? ''),
        sanal,
        oneri: host ? { ad: r.Name.trim(), baglanti: 'ag', host, port: 9100 } : { ad: r.Name.trim(), baglanti: 'usb', usbAd: r.Name.trim() },
      };
    });
}

/** @param {{ platform?: string, exec?: typeof execFile }} o */
export function findPrinters(o = {}) {
  const platform = o.platform ?? process.platform;
  if (platform !== 'win32') return Promise.reject(new PrintError('UNSUPPORTED', 'Yazıcı arama yalnız Windows\'ta çalışır. Öteki sistemlerde yazıcıyı yapılandırmaya elle yazın.'));
  return new Promise((resolve, reject) => {
    (o.exec ?? execFile)('powershell', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 20_000 }, (err, stdout) => {
      if (err) return reject(new PrintError('DRIVER_ERROR', `Yazıcılar listelenemedi: ${err.message}`));
      try {
        resolve(parsePrinters(stdout));
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Ekrana basılacak özet ve yapılandırmaya yapıştırılacak blok. */
export function describePrinters(list) {
  const real = list.filter((p) => !p.sanal);
  if (!real.length) return 'Kurulu fiş yazıcısı bulunamadı. Yazıcıyı Windows\'a ekleyip (Ayarlar > Yazıcılar) yeniden deneyin.';
  const lines = real.map((p, i) => `${i + 1}. ${p.ad}  [${p.oneri.baglanti === 'ag' ? `ağ ${p.oneri.host}` : 'Windows kuyruğu'}]  ${p.surucu}`);
  return `${lines.join('\n')}\n\nkasa-ajani.json içine:\n${JSON.stringify({ yazdirma: { yazicilar: real.map((p) => p.oneri) } }, null, 2)}\n\n"ad" alanını paneldeki yazıcı adıyla aynı yapın (ör. Kasa, Mutfak), sonra "--yazici-dene <ad>" ile deneyin.`;
}

/**
 * Yalnız yazdırma köprüsü çalışacak bilgisayar için yapılandırma üretir.
 * @param {string} server "https://alan.adi" (sonuna /api eklenir)
 * @param {ReturnType<typeof parsePrinters>} list
 */
export function bridgeConfig(server, list) {
  let url;
  try {
    url = new URL(String(server).trim());
  } catch {
    throw new PrintError('DRIVER_ERROR', 'Sunucu adresi https:// ile başlamalı (ör. https://kasa.ornek.com).');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new PrintError('DRIVER_ERROR', 'Sunucu adresi yalnız https:// ve alan adından oluşmalı.');
  const real = list.filter((p) => !p.sanal).map((p) => p.oneri);
  if (!real.length) throw new PrintError('NO_PRINTER', "Kurulu fiş yazıcısı bulunamadı. Yazıcıyı Windows'a ekleyip yeniden deneyin.");
  return {
    surum: 1,
    sunucu: `${url.origin}/api`,
    adaptor: 'yok',
    kopru: { etkin: true, cekmece: { yazici: real[0].ad }, zil: { yontem: 'sistem' } },
    yazdirma: { yazicilar: real },
  };
}
