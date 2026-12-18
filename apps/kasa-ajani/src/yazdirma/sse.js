// Sunucu olay akışı (SSE) istemcisi: yalnız Node'un http/https modülleriyle.
import http from 'node:http';
import https from 'node:https';

/**
 * SSE ayrıştırıcı. Parça parça gelen metni alır, tamamlanan olayları döner.
 * Satır sonu \n, \r\n ya da \r olabilir; ":" ile başlayan satır yorumdur;
 * birden çok "data:" satırı \n ile birleşir; boş satır olayı bitirir.
 */
export class SseParser {
  constructor() {
    this.buf = '';
    this.reset();
    this.lastId = null;
  }

  reset() {
    this.event = '';
    this.data = [];
    this.id = null;
  }

  /** @returns {{ event: string, data: string, id: string | null }[]} */
  push(chunk) {
    this.buf += chunk;
    const out = [];
    for (;;) {
      const m = /\r\n|\n|\r/.exec(this.buf);
      if (!m) break;
      // Sonda tek başına \r: ardından \n gelebilir, bekle.
      if (m[0] === '\r' && m.index === this.buf.length - 1) break;
      const line = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      if (line === '') {
        if (this.data.length) out.push({ event: this.event || 'message', data: this.data.join('\n'), id: this.id ?? this.lastId });
        this.reset();
        continue;
      }
      if (line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      let value = i < 0 ? '' : line.slice(i + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') this.event = value;
      else if (field === 'data') this.data.push(value);
      else if (field === 'id') {
        this.id = value;
        this.lastId = value;
      }
    }
    return out;
  }
}

/**
 * Akışa bağlanır. Bağlantı açılınca onOpen, her olayda onEvent; bağlantı kapanınca
 * ya da hata olunca dönen söz çözülür/reddedilir. idleMs boyunca veri gelmezse kapatılır.
 * @returns {{ done: Promise<void>, close: () => void }}
 */
export function openStream(url, { headers = {}, onOpen = () => {}, onEvent = () => {}, idleMs = 90_000 } = {}) {
  let req;
  let idle;
  let closed = false;
  const done = new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const bump = () => {
      clearTimeout(idle);
      idle = setTimeout(() => req.destroy(Object.assign(new Error('Akışta uzun süre veri gelmedi.'), { code: 'STREAM_IDLE' })), idleMs);
    };
    req = lib.request(u, { method: 'GET', headers: { Accept: 'text/event-stream', 'Cache-Control': 'no-cache', ...headers } }, (res) => {
      // Yarım kalan 4xx/5xx gövdeleri de yeniden bağlantı döngüsünü uyandırmalı.
      res.on('error', (e) => {
        clearTimeout(idle);
        if (closed) resolve();
        else reject(e);
      });
      res.on('close', () => {
        clearTimeout(idle);
        if (closed || res.complete) resolve();
        else reject(Object.assign(new Error('Akış bağlantısı koptu.'), { code: 'STREAM_CLOSED' }));
      });
      if (res.statusCode !== 200) {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c.slice(0, 500 - body.length)));
        res.on('end', () => {
          clearTimeout(idle);
          let msg = body;
          let code;
          try {
            const j = JSON.parse(body);
            msg = Array.isArray(j.message) ? j.message.join('; ') : (j.message ?? body);
            code = j.code;
          } catch {
            // düz metin
          }
          reject(Object.assign(new Error(`Akış açılamadı (${res.statusCode}): ${String(msg).slice(0, 200)}`), { status: res.statusCode, code: code ?? `HTTP_${res.statusCode}` }));
        });
        return;
      }
      const parser = new SseParser();
      res.setEncoding('utf8');
      bump();
      onOpen();
      res.on('data', (chunk) => {
        bump();
        for (const ev of parser.push(chunk)) {
          try {
            onEvent(ev);
          } catch {
            // Olay işleyicisinin hatası akışı kesmez.
          }
        }
      });
      res.on('end', () => {
        clearTimeout(idle);
        resolve();
      });
    });
    req.on('error', (e) => {
      clearTimeout(idle);
      if (closed) resolve();
      else reject(e);
    });
    req.on('close', () => {
      clearTimeout(idle);
      if (closed) resolve();
    });
    bump();
    req.end();
  });
  return {
    done,
    close: () => {
      closed = true;
      clearTimeout(idle);
      req?.destroy();
    },
  };
}
