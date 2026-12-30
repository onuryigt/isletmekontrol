// Seri bağlantı noktaları (COM1, /dev/ttyUSB0 …): takılı olanları bulur ve okur.
// Node ek paket olmadan hız ayarlayamaz; bu yüzden okumayı işletim sisteminin kendi
// aracı yapar: Windows'ta PowerShell (System.IO.Ports.SerialPort), ötekilerde stty ve cat.
// Bağlantı noktasına yalnız okuma için bakılır, teraziye komut gönderilmez.
import { execFile, spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export const BAUD = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const MAX_PORTS = 32;

/** Windows kayıt defteri çıktısındaki COM adları, sayı sırasıyla. */
export function parseWindowsPorts(text) {
  const found = new Set(String(text).match(/\bCOM\d{1,3}\b/g) ?? []);
  return [...found].sort((a, b) => Number(a.slice(3)) - Number(b.slice(3))).slice(0, MAX_PORTS);
}

/** Takılı seri bağlantı noktaları. Bulunamazsa boş liste; hata köprüyü durdurmaz. */
export function listPorts(o = {}) {
  const platform = o.platform ?? process.platform;
  if (platform === 'win32') {
    return new Promise((resolve) => {
      // Hiç seri bağlantı yoksa anahtar bulunmaz ve reg hata verir.
      (o.exec ?? execFile)('reg', ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'], { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? [] : parseWindowsPorts(stdout)));
    });
  }
  const pattern = platform === 'darwin' ? /^cu\.(?!Bluetooth|debug-console|wlan-debug)[\w.-]{1,80}$/ : /^tty(USB|ACM|AMA)\d{1,3}$/;
  try {
    return Promise.resolve((o.readdir ?? readdirSync)('/dev').filter((n) => pattern.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, MAX_PORTS).map((n) => `/dev/${n}`));
  } catch {
    return Promise.resolve([]);
  }
}

/** Panelden gelen terazi ayarı; geçersizse null. */
export function normalizeSerial(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const port = String(raw.port ?? '');
  if (!/^(COM\d{1,3}|\/dev\/[\w.-]{1,90})$/.test(port)) return null;
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  return { port, baud: pick(raw.baud, BAUD, 9600), dataBits: pick(raw.dataBits, [7, 8], 8), parity: pick(raw.parity, ['NONE', 'EVEN', 'ODD'], 'NONE'), stopBits: pick(raw.stopBits, [1, 2], 1) };
}

// Değerler ortam değişkeninden okunur; metne karıştırılmaz. Ajan kapanınca okuyucu da kapanır.
const POWERSHELL = [
  "$ErrorActionPreference='Stop'",
  'try {',
  '$p=New-Object System.IO.Ports.SerialPort $env:SERI_PORT,([int]$env:SERI_BAUD),([System.IO.Ports.Parity]$env:SERI_PARITY),([int]$env:SERI_DATA),([System.IO.Ports.StopBits]$env:SERI_STOP)',
  '$p.DtrEnable=$true;$p.RtsEnable=$true;$p.Open();$n=0',
  'while($true){$s=$p.ReadExisting();if($s){[Console]::Out.Write($s);[Console]::Out.Flush()}',
  'Start-Sleep -Milliseconds 50;$n++;if($n -ge 40){$n=0;if(-not (Get-Process -Id $env:SERI_ANA -ErrorAction SilentlyContinue)){exit 0}}}',
  '} catch { [Console]::Error.Write($_.Exception.Message); exit 1 }',
].join('\n');
// Ayar, bağlantı açıkken bir kez daha yapılır: bazı sürücüler kapanan bağlantıyı varsayılan hıza döndürür.
const SHELL = 'p="$1"; f="$2"; shift 2; stty "$f" "$p" "$@" && exec 3<"$p" && stty "$@" <&3 && exec cat <&3';

/** Okuyucu sürecin komutu. */
export function serialCommand(s, platform = process.platform) {
  if (platform === 'win32') {
    const names = { NONE: 'None', EVEN: 'Even', ODD: 'Odd' };
    return {
      file: 'powershell',
      args: ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL],
      env: { SERI_PORT: s.port, SERI_BAUD: String(s.baud), SERI_PARITY: names[s.parity], SERI_DATA: String(s.dataBits), SERI_STOP: s.stopBits === 2 ? 'Two' : 'One', SERI_ANA: String(process.pid) },
    };
  }
  const parity = s.parity === 'NONE' ? ['-parenb'] : ['parenb', s.parity === 'ODD' ? 'parodd' : '-parodd'];
  return {
    file: 'sh',
    // "raw" veri bitlerini de değiştirebildiği için önce yazılır.
    args: ['-c', SHELL, 'seri', s.port, platform === 'darwin' ? '-f' : '-F', 'raw', '-echo', String(s.baud), `cs${s.dataBits}`, ...parity, s.stopBits === 2 ? 'cstopb' : '-cstopb', 'clocal', 'cread'],
    env: {},
  };
}

/**
 * Bağlantı noktasını okur; satırlar CR, LF, STX ya da ETX ile ayrılır. Bağlantı satırın ortasında
 * açılmış olabilir: ilk ayraca kadar gelen kesik sayılır, okunmaz ("1.250" yerine "250" çıkmasın).
 * @param {{ onLine: (line: string) => void, onData?: () => void, onExit: (error: string) => void, platform?: string, spawn?: typeof spawn }} o
 */
export function openSerial(s, o) {
  const c = serialCommand(s, o.platform);
  const child = (o.spawn ?? spawn)(c.file, c.args, { env: { ...process.env, ...c.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const decoder = new StringDecoder('latin1');
  let rest = '';
  let err = '';
  let closed = false;
  let whole = false;
  child.stdout.on('data', (b) => {
    if (closed) return;
    o.onData?.();
    const parts = (rest + decoder.write(b)).split(/[\r\n\x02\x03]+/);
    rest = parts.pop().slice(-200);
    if (!whole && parts.length) {
      parts.shift();
      whole = true;
    }
    for (const line of parts) if (line.trim()) o.onLine(line);
  });
  child.stderr.on('data', (b) => (err = (err + b).slice(-300)));
  const end = (message) => {
    if (closed) return;
    closed = true;
    o.onExit(message.trim() || 'Bağlantı kapandı.');
  };
  child.on('error', (e) => end(e.message));
  child.on('close', () => end(err));
  return {
    close() {
      closed = true;
      child.kill();
    },
  };
}
