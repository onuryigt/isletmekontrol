// USB yazıcı sürücüsü.
//
// - Linux: aygıt dosyasına doğrudan yazar (`/dev/usb/lp0` gibi). "usbAd" ya da "yol"
//   bir aygıt yolu olmalı; kullanıcının "lp" grubunda olması gerekir.
// - Windows: yazıcı Windows'ta "paylaşılan yazıcı" olarak tanımlanır (Yazıcı özellikleri >
//   Paylaşım; paylaşım adı ör. "MUTFAK"). Baytlar geçici dosyaya yazılıp
//   `cmd /c copy /b <dosya> \\localhost\MUTFAK` ile ham (RAW) gönderilir.
// - Diğer sistemler: UNSUPPORTED (ağ yazıcısı ya da Linux aygıt yolu kullanın).
import { execFile } from 'node:child_process';
import { open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import { PrintError, withTimeout } from '../hata.js';

function fsError(e, target) {
  if (e instanceof PrintError) return e;
  if (e.code === 'ENOENT' || e.code === 'ENODEV' || e.code === 'ENXIO') return new PrintError('NO_PRINTER', `USB yazıcı bulunamadı (${target}). Kablo ve güç bağlı mı?`);
  if (e.code === 'EACCES' || e.code === 'EPERM') return new PrintError('DRIVER_ERROR', `USB yazıcıya yazma izni yok (${target}). Kullanıcıyı "lp" grubuna ekleyin.`);
  if (e.code === 'EBUSY' || e.code === 'EIO' || e.code === 'EAGAIN') return new PrintError('OFFLINE', `USB yazıcı yanıt vermiyor (${target}): ${e.code}.`);
  return new PrintError('DRIVER_ERROR', `USB yazıcı hatası (${target}): ${e.code ?? e.message}`);
}

/**
 * @param {{ usbAd?: string, yol?: string }} p
 * @param {{ platform?: string, writeTimeoutMs?: number, exec?: typeof execFile }} o
 */
export function createUsbDriver(p, o = {}) {
  const platform = o.platform ?? process.platform;
  const target = String(p.yol ?? p.usbAd ?? '');
  const writeTimeoutMs = o.writeTimeoutMs ?? 15_000;
  const exec = o.exec ?? execFile;

  return {
    name: 'usb',
    describe: () => target,
    async send(bytes) {
      if (!target) throw new PrintError('NO_PRINTER', 'USB yazıcının adı ya da aygıt yolu yok.');
      if (platform === 'win32') {
        if (!/^[\w .\-]+$/.test(target)) throw new PrintError('DRIVER_ERROR', `Paylaşım adı geçersiz: "${target}". Yalnız harf, rakam, boşluk, nokta, tire.`);
        const file = join(tmpdir(), `kasa-ajani-${randomBytes(6).toString('hex')}.bin`);
        await writeFile(file, bytes);
        try {
          await withTimeout(
            new Promise((resolve, reject) => {
              exec('cmd', ['/c', 'copy', '/b', file, `\\\\localhost\\${target}`], { windowsHide: true }, (err, stdout, stderr) => {
                if (!err) return resolve();
                const text = `${stdout ?? ''} ${stderr ?? ''}`.trim();
                reject(new PrintError(/bulunam|not found|cannot find|network name/i.test(text) ? 'NO_PRINTER' : 'DELIVERY_UNKNOWN', `Windows yazıcısına gönderilemedi (\\\\localhost\\${target}): ${text.slice(0, 200) || err.message}`));
              });
            }),
            writeTimeoutMs,
            'DELIVERY_UNKNOWN',
            `Windows yazıcısı ${Math.round(writeTimeoutMs / 1000)} sn içinde yanıt vermedi.`,
          );
        } finally {
          await rm(file, { force: true });
        }
        return;
      }
      if (platform === 'linux' && target.startsWith('/dev/')) {
        let fh;
        try {
          fh = await open(target, 'w');
          const result = await withTimeout(fh.write(bytes), writeTimeoutMs, 'DELIVERY_UNKNOWN', `USB yazıcı veriyi ${Math.round(writeTimeoutMs / 1000)} sn içinde almadı (${target}).`);
          if (result.bytesWritten !== bytes.length) throw new PrintError('DELIVERY_UNKNOWN', 'USB yazımı eksik.');
        } catch (e) {
          if (fh) throw new PrintError('DELIVERY_UNKNOWN', 'USB yazımı kesildi. Çıktıyı kontrol edin.');
          throw fsError(e, target);
        } finally {
          await fh?.close().catch(() => {});
        }
        return;
      }
      throw new PrintError('UNSUPPORTED', platform === 'linux' ? `USB yazıcı için aygıt yolu verin (ör. /dev/usb/lp0); "${target}" bir yol değil.` : `Bu sistemde (${platform}) USB yazıcı desteklenmiyor; ağ yazıcısı kullanın.`);
    },
  };
}
