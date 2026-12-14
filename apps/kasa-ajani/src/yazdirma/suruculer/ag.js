// Ağ yazıcısı sürücüsü: TCP (genelde 9100 "RAW" kapısı) üzerinden ESC/POS baytları.
//
// - Bağlantı 3 sn'de kurulamazsa OFFLINE.
// - İsteğe bağlı durum sorgusu (DLE EOT 2 ve DLE EOT 4): yazıcı yanıt verirse kapak
//   açık (COVER_OPEN) ve kağıt bitti (PAPER_OUT) basmadan bildirilir. Yanıt vermeyen
//   yazıcıda (desteklemiyorsa) sorgu atlanır ve basılır.
// - Yazma süresi dolarsa (yazıcı veri almıyor) TIMEOUT.
import net from 'node:net';

import { PrintError } from '../hata.js';

const STATUS_QUERY = Buffer.from([0x10, 0x04, 0x02, 0x10, 0x04, 0x04]);

/** Durum baytı biçimi: 0xx1xx10 (bit 0 = 0, bit 1 = 1, bit 4 = 1, bit 7 = 0). */
const validStatus = (b) => (b & 0x93) === 0x12;

/**
 * İki durum baytını yorumlar. null: hata yok ya da bilinmiyor.
 * DLE EOT 2 (çevrimdışı nedeni): bit 2 kapak açık, bit 5 kağıt bittiği için durdu.
 * DLE EOT 4 (kağıt sensörü): bit 5-6 kağıt bitti.
 */
export function readStatus(bytes) {
  if (bytes.length < 2 || !validStatus(bytes[0]) || !validStatus(bytes[1])) return null;
  if (bytes[0] & 0x04) return new PrintError('COVER_OPEN', 'Yazıcının kapağı açık.');
  if (bytes[0] & 0x20 || (bytes[1] & 0x60) === 0x60) return new PrintError('PAPER_OUT', 'Yazıcıda kağıt bitti.');
  return null;
}

/**
 * @param {{ host: string, port?: number, durumSor?: boolean }} p
 * @param {{ connectTimeoutMs?: number, writeTimeoutMs?: number, statusWaitMs?: number }} o
 */
export function createAgDriver(p, o = {}) {
  const host = String(p.host ?? '');
  const port = Number(p.port) || 9100;
  const connectTimeoutMs = o.connectTimeoutMs ?? 3000;
  const writeTimeoutMs = o.writeTimeoutMs ?? 15_000;
  const statusWaitMs = o.statusWaitMs ?? 800;
  const askStatus = p.durumSor !== false;

  return {
    name: 'ag',
    describe: () => `${host}:${port}`,
    /** Baytları yazıcıya yollar; hata kodlu PrintError fırlatır. */
    send(bytes) {
      if (!host) return Promise.reject(new PrintError('NO_PRINTER', 'Ağ yazıcısının IP adresi yok.'));
      return new Promise((resolve, reject) => {
        const socket = new net.Socket();
        let done = false;
        let timer = null;
        const finish = (err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (err) {
            socket.destroy();
            reject(writing ? new PrintError('DELIVERY_UNKNOWN', 'Yazma sırasında bağlantı kesildi. Çıktıyı kontrol edin.') : err);
          } else resolve();
        };
        const arm = (ms, code, message) => {
          clearTimeout(timer);
          timer = setTimeout(() => finish(new PrintError(code, message)), ms);
        };
        let connected = false;
        let writing = false;
        socket.on('error', (e) => {
          if (!connected) finish(new PrintError('OFFLINE', `Yazıcıya bağlanılamadı (${host}:${port}): ${e.code ?? e.message}`));
          else if (e.code === 'ECONNRESET' || e.code === 'EPIPE') finish(new PrintError('OFFLINE', `Yazıcı bağlantıyı kapattı (${host}:${port}).`));
          else finish(new PrintError('DRIVER_ERROR', `Yazıcı bağlantı hatası (${host}:${port}): ${e.code ?? e.message}`));
        });
        arm(connectTimeoutMs, 'OFFLINE', `Yazıcı ${connectTimeoutMs / 1000} sn içinde yanıt vermedi (${host}:${port}).`);

        const write = () => {
          if (done) return;
          writing = true;
          arm(writeTimeoutMs, 'TIMEOUT', `Yazıcı veriyi ${Math.round(writeTimeoutMs / 1000)} sn içinde almadı (${host}:${port}).`);
          socket.write(bytes, (err) => {
            if (err) return; // 'error' olayı yakalar.
            socket.end();
            // Yazıcının bağlantıyı kapatması beklenir; kapatmayan yazıcıda kısa süre sonra bırakılır.
            const grace = setTimeout(() => {
              socket.destroy();
              finish();
            }, 2000);
            socket.once('close', () => {
              clearTimeout(grace);
              finish();
            });
          });
        };

        socket.connect(port, host, () => {
          connected = true;
          if (!askStatus) return write();
          const got = [];
          let checked = false;
          const check = () => {
            if (checked) return;
            checked = true;
            clearTimeout(timer);
            socket.off('data', onData);
            const err = readStatus(Buffer.from(got));
            if (err) finish(err);
            else write();
          };
          const onData = (d) => {
            got.push(...d);
            if (got.length >= 2) check();
          };
          socket.on('data', onData);
          // Durum yanıtı gelmezse sorgu desteklenmiyor sayılır; yine de basılır.
          clearTimeout(timer);
          timer = setTimeout(check, statusWaitMs);
          socket.write(STATUS_QUERY);
        });
      });
    },
  };
}
