// USB yazıcı sürücüsü.
//
// - Linux: aygıt dosyasına doğrudan yazar (`/dev/usb/lp0` gibi). "usbAd" ya da "yol"
//   bir aygıt yolu olmalı; kullanıcının "lp" grubunda olması gerekir.
// - Windows: "usbAd" Windows'ta kurulu yazıcının adıdır (USB, ağ ya da Bluetooth fark etmez).
//   Baytlar geçici dosyaya yazılıp yazdırma kuyruğuna ham (RAW) gönderilir; paylaşım
//   açmak gerekmez. `"yontem": "paylasim"` verilirse eski yol kullanılır: "usbAd" paylaşım
//   adıdır ve `cmd /c copy /b <dosya> \\localhost\MUTFAK` çalışır.
// - macOS: "usbAd" Mac'te kurulu yazıcının (CUPS kuyruğunun) adıdır. Baytlar `lp -o raw` ile gider.
// - Diğer sistemler: UNSUPPORTED (ağ yazıcısı ya da Linux aygıt yolu kullanın).
import { execFile } from 'node:child_process';
import { open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import { PrintError, withTimeout } from '../hata.js';

// Windows yazdırma kuyruğuna ham veri. Betik satır içi verilir; yazıcı adı ve dosya yolu
// ortam değişkeniyle geçer, komut satırına karışmaz. Çıkış: 0 tamam, 2 yazıcı yok, 3-4 yazılamadı.
export const SPOOLER_SCRIPT = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;using System.Runtime.InteropServices;
public class KasaRaw{
[StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]public struct DOCINFO{[MarshalAs(UnmanagedType.LPWStr)]public string n;[MarshalAs(UnmanagedType.LPWStr)]public string o;[MarshalAs(UnmanagedType.LPWStr)]public string t;}
[DllImport("winspool.drv",CharSet=CharSet.Unicode,SetLastError=true)]public static extern bool OpenPrinter(string p,out IntPtr h,IntPtr d);
[DllImport("winspool.drv",SetLastError=true)]public static extern bool ClosePrinter(IntPtr h);
[DllImport("winspool.drv",CharSet=CharSet.Unicode,SetLastError=true)]public static extern int StartDocPrinter(IntPtr h,int l,ref DOCINFO d);
[DllImport("winspool.drv",SetLastError=true)]public static extern bool EndDocPrinter(IntPtr h);
[DllImport("winspool.drv",SetLastError=true)]public static extern bool StartPagePrinter(IntPtr h);
[DllImport("winspool.drv",SetLastError=true)]public static extern bool EndPagePrinter(IntPtr h);
[DllImport("winspool.drv",SetLastError=true)]public static extern bool WritePrinter(IntPtr h,byte[] b,int c,out int w);
public static int Send(string p,byte[] b){IntPtr h;if(!OpenPrinter(p,out h,IntPtr.Zero))return 2;try{var d=new DOCINFO{n="Kasa",t="RAW"};if(StartDocPrinter(h,1,ref d)==0)return 3;try{if(!StartPagePrinter(h))return 3;int w;bool ok=WritePrinter(h,b,b.Length,out w);EndPagePrinter(h);return ok&&w==b.Length?0:4;}finally{EndDocPrinter(h);}}finally{ClosePrinter(h);}}
}
"@
exit [KasaRaw]::Send($env:KASA_YAZICI,[IO.File]::ReadAllBytes($env:KASA_DOSYA))`;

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
        const share = p.yontem === 'paylasim';
        if (share && !/^[\w .\-]+$/.test(target)) throw new PrintError('DRIVER_ERROR', `Paylaşım adı geçersiz: "${target}". Yalnız harf, rakam, boşluk, nokta, tire.`);
        if (!share && (target.length > 200 || /[\x00-\x1f"]/.test(target))) throw new PrintError('DRIVER_ERROR', `Yazıcı adı geçersiz: "${target}".`);
        const file = join(tmpdir(), `kasa-ajani-${randomBytes(6).toString('hex')}.bin`);
        await writeFile(file, bytes);
        try {
          await withTimeout(
            new Promise((resolve, reject) => {
              if (!share) {
                exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', SPOOLER_SCRIPT], { windowsHide: true, env: { ...process.env, KASA_YAZICI: target, KASA_DOSYA: file } }, (err, stdout, stderr) => {
                  if (!err) return resolve();
                  if (err.code === 2) return reject(new PrintError('NO_PRINTER', `Windows'ta "${target}" adlı yazıcı bulunamadı. Adı "--yazicilari-bul" ile kontrol edin.`));
                  if (err.code === 'ENOENT') return reject(new PrintError('DRIVER_ERROR', 'PowerShell bulunamadı.'));
                  reject(new PrintError('DELIVERY_UNKNOWN', `Windows yazıcısına gönderilemedi ("${target}"): ${`${stderr ?? ''}`.trim().slice(0, 200) || err.message}`));
                });
                return;
              }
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
      if (platform === 'darwin') {
        // Ad seçenek gibi okunmasın; CUPS adında boşluk, "/" ve "#" olamaz.
        if (!/^[^\s\-/#][^\s/#]{0,126}$/.test(target)) throw new PrintError('DRIVER_ERROR', `Yazıcı adı geçersiz: "${target}".`);
        const file = join(tmpdir(), `kasa-ajani-${randomBytes(6).toString('hex')}.bin`);
        await writeFile(file, bytes, { mode: 0o600 });
        try {
          await withTimeout(
            new Promise((resolve, reject) => {
              exec('/usr/bin/lp', ['-d', target, '-o', 'raw', file], { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } }, (err, _stdout, stderr) => {
                if (!err) return resolve();
                const text = `${stderr ?? ''}`.trim().slice(0, 200) || err.message;
                if (/does not exist|unknown destination/i.test(text)) return reject(new PrintError('NO_PRINTER', `Mac'te "${target}" adlı yazıcı kurulu değil.`));
                if (/not accepting/i.test(text)) return reject(new PrintError('OFFLINE', `"${target}" yazıcısı duraklatılmış.`));
                reject(new PrintError('DELIVERY_UNKNOWN', `Mac yazıcısına gönderilemedi ("${target}"): ${text}`));
              });
            }),
            writeTimeoutMs,
            'DELIVERY_UNKNOWN',
            `Mac yazıcısı ${Math.round(writeTimeoutMs / 1000)} sn içinde yanıt vermedi.`,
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
