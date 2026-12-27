/**
 * Süresi sınırlı canlı akış (SSE): genel bakış, uzaktan onay ve kişinin akışı.
 *
 * Akış bitince ya da istemci kopunca dinleme ve zamanlayıcılar hemen durur.
 * `close` beklenmez: yavaş bağlantıda son baytlar okunana kadar gecikir, o
 * sırada biten yanıta yazmak yakalanmayan hata üretir ve sunucuyu düşürür.
 */
import type { Response } from 'express';

const PING_MS = 15_000;
/** Yetki ve oturum her yeni bağlantıda yeniden denetlenir. */
const MAX_OPEN_MS = 300_000;

export type SendEvent = (event: string, data?: unknown) => void;

/**
 * `listen` dinlemeyi başlatır ve durduran işlevi döner; `hello` ondan sonra
 * yazılır ki ekran tazelerken gelen olay kaçmasın. Akış bittikten sonra
 * çağrılan `send` bir şey yapmaz. `end` akışı hemen bitirir (oturum kapandı).
 */
export function openLiveResponse(res: Response, listen: (send: SendEvent, end: () => void) => () => void) {
  // İstemci yetki denetimi sürerken koptuysa `close` bir daha gelmez; dinleme açık kalırdı.
  if (res.destroyed) return;
  let open = true;
  const write = (text: string) => {
    if (open) res.write(text);
  };
  const send: SendEvent = (event, data = {}) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const off = listen(send, () => finish());
  send('hello');
  const ping = setInterval(() => write(': canlı\n\n'), PING_MS);
  const stop = () => {
    if (!open) return;
    open = false;
    off();
    clearInterval(ping);
    clearTimeout(end);
  };
  const finish = () => {
    stop();
    if (!res.writableEnded) res.end();
  };
  const end = setTimeout(finish, MAX_OPEN_MS);
  res.once('close', stop);
}
