// Ajanın döngüsü: oku, kuyruğa koy, gönder, kalp atışı ver.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { hostname, platform } from 'node:os';

import { createAdapter } from './adapters/index.js';
import { dataPath, VERSION } from './config.js';
import { call, SendError } from './http.js';
import { FileQueue } from './queue.js';
import { State } from './state.js';

const BASE = '/integrations/sales';
const LOG_MAX_BYTES = 2_000_000;

/** Panelin bu kodlarla reddettiği gönderim kuyrukta bekler (sorun gönderimde değil). */
const HOLD_CODES = new Set(['SOURCE_PAUSED', 'KEY_INVALID', 'KEY_REVOKED', 'SOURCE_ARCHIVED', 'MODULE_DISABLED', 'ACCOUNT_READ_ONLY', 'BRANCH_ARCHIVED', 'RATE_LIMIT']);

export class Agent {
  constructor(cfg, deps = {}) {
    this.cfg = cfg;
    this.fetch = deps.fetch;
    this.now = deps.now ?? (() => Date.now());
    this.quiet = deps.quiet ?? false;
    mkdirSync(cfg.veriKlasoru, { recursive: true });
    this.state = new State(dataPath(cfg, 'durum.json'));
    this.queue = new FileQueue(dataPath(cfg, 'kuyruk'), cfg.kuyruk.enFazlaDosya);
    this.adapter = deps.adapter ?? createAdapter(cfg, this.state, { now: this.now });
    this.logFile = dataPath(cfg, 'gunluk.log');
    this.paused = false;
    this.retryAt = 0;
    /** Kalp atışına eklenecek ek özet (ör. yazdırma köprüsü). */
    this.extraDetails = deps.extraDetails ?? null;
  }

  log(message) {
    const line = `${new Date(this.now()).toISOString()} ${message}`;
    if (!this.quiet) console.log(line);
    try {
      try {
        if (statSync(this.logFile).size > LOG_MAX_BYTES) renameSync(this.logFile, `${this.logFile}.1`);
      } catch {
        // Günlük dosyası henüz yok.
      }
      appendFileSync(this.logFile, `${line}\n`);
    } catch {
      // Günlüğe yazılamaması çalışmayı durdurmaz.
    }
  }

  setError(code, message) {
    this.state.data.lastErrorCode = code ?? null;
    this.state.data.lastError = message ? String(message).slice(0, 500) : null;
  }

  request(method, path, body) {
    return call(this.cfg, method, `${BASE}${path}`, body, { fetch: this.fetch, attempts: 1 });
  }

  /** Bağlantı testi: anahtarın şubesi ve kaynağı. */
  async me() {
    return this.request('GET', '/me');
  }

  async heartbeat() {
    const d = this.state.data;
    const res = await this.request('POST', '/heartbeat', {
      instanceId: d.instanceId,
      name: this.cfg.ad,
      version: VERSION,
      hostname: hostname().slice(0, 120),
      platform: `${platform()} node ${process.versions.node}`.slice(0, 60),
      adapter: this.adapter.name,
      queueLength: this.queue.length,
      ...(d.lastReadAt ? { lastReadAt: d.lastReadAt } : {}),
      ...(d.lastSentAt ? { lastSentAt: d.lastSentAt } : {}),
      ...(d.lastErrorCode ? { lastErrorCode: String(d.lastErrorCode).slice(0, 40) } : {}),
      ...(d.lastError ? { lastError: d.lastError } : {}),
      details: { ...this.adapter.describe(), hatali: this.queue.rejectedCount(), gecmis: d.gecmis ?? null, ...(this.extraDetails ? { kopru: this.extraDetails() } : {}) },
    });
    this.paused = !!res?.paused;
    d.lastHeartbeatAt = new Date(this.now()).toISOString();
    if (res?.heartbeatSeconds) this.heartbeatMs = res.heartbeatSeconds * 1000;
    this.state.save();
    return res;
  }

  /** Adaptörden yeni veriyi okur ve kuyruğa koyar. */
  async read() {
    try {
      const r = await this.adapter.read((item) => this.queue.push(item));
      this.state.data.lastReadAt = new Date(this.now()).toISOString();
      if (this.state.data.lastErrorCode && ['FOLDER_MISSING', 'FILE_UNREADABLE', 'QUEUE_FULL'].includes(this.state.data.lastErrorCode)) this.setError(null, null);
      this.state.save();
      if (r.files) this.log(`${r.files} dosya okundu, kuyrukta ${this.queue.length} gönderim var.`);
      return r;
    } catch (e) {
      this.setError(e.code ?? 'FILE_UNREADABLE', e.message);
      this.state.save();
      this.log(`Okuma hatası: ${e.message}`);
      return { files: 0, error: e };
    }
  }

  /**
   * Kuyruğu sırayla gönderir. Ağ ya da sunucu hatasında ve panelin
   * "bekle" dediği durumlarda (duraklatma, anahtar, modül) durur; veri
   * kuyrukta kalır. Gönderime özgü ret (400) ayrı klasöre taşınır.
   */
  async flush() {
    let sent = 0;
    let rejected = 0;
    for (const name of this.queue.list()) {
      let item;
      try {
        item = this.queue.read(name);
      } catch {
        this.queue.reject(name, 'Kuyruk dosyası okunamadı.');
        rejected++;
        continue;
      }
      const path = `${item.endpoint ? `/${item.endpoint}` : ''}${item.dryRun ? '?dryRun=1' : ''}`;
      try {
        const result = await this.request('POST', path, item.body);
        const rows = item.body?.sales ?? item.body?.priceChanges ?? item.body?.zReports;
        const confirmed = item.endpoint === 'rows'
          ? Number.isInteger(result?.rowCount) && result.rowCount === item.body?.rows?.length - 1 && result.fileName === item.body?.fileName
          : Array.isArray(rows) && result?.received === rows.length;
        if (!confirmed || result?.ok === false || Boolean(item.dryRun) !== Boolean(result?.dryRun))
          throw new SendError('Satış gönderiminin teslimi doğrulanamadı.', { code: 'INVALID_RESPONSE' });
        if (item.endpoint === 'rows' && result.errors?.length) {
          // Panel geçerli fişleri kaydetti. Tam dosyayı otomatik tekrar gönderme.
          const rowsWithErrors = result.errors.map(error => Number(error.row)).filter(Number.isSafeInteger);
          throw new SendError(`CSV kısmen işlendi. Paneldeki satır hatalarını inceleyin (${rowsWithErrors.join(', ')}).`,
            { code: 'ROW_ERRORS', retryable: false });
        }
        this.queue.remove(name);
        sent++;
        this.state.data.lastSentAt = new Date(this.now()).toISOString();
        if (this.state.data.lastErrorCode && !['FOLDER_MISSING', 'FILE_UNREADABLE'].includes(this.state.data.lastErrorCode)) this.setError(null, null);
      } catch (e) {
        const err = e instanceof SendError ? e : new SendError(String(e?.message ?? e));
        this.setError(err.code, err.message);
        if (err.code === 'SOURCE_PAUSED') {
          this.paused = true;
          this.log('Kaynak panelden duraklatılmış; veri kuyrukta bekliyor.');
          break;
        }
        if (err.retryable || HOLD_CODES.has(err.code) || err.status === 401 || err.status === 403) {
          this.retryAt = this.now() + 60_000;
          this.log(`Gönderilemedi (${err.code}): ${err.message}. Kuyruk bekletiliyor.`);
          break;
        }
        this.queue.reject(name, `${err.code}: ${err.message}`);
        rejected++;
        this.log(`Panel gönderimi reddetti (${err.code}): ${err.message}. Dosya "hatali" klasörüne taşındı.`);
      }
    }
    this.state.save();
    if (sent) this.log(`${sent} gönderim panele iletildi.`);
    return { sent, rejected, left: this.queue.length };
  }

  /** Bir tur: zamanı geldiyse kalp atışı, okuma ve gönderim. */
  async tick() {
    const now = this.now();
    if (!this.lastHeartbeat || now - this.lastHeartbeat >= (this.heartbeatMs ?? this.cfg.zamanlama.kalpAtisiSaniye * 1000)) {
      try {
        await this.heartbeat();
        this.lastHeartbeat = now;
      } catch (e) {
        this.setError(e.code ?? 'NETWORK', e.message);
        this.log(`Kalp atışı gönderilemedi: ${e.message}`);
      }
    }
    if (!this.lastRead || now - this.lastRead >= this.cfg.zamanlama.okumaSaniye * 1000) {
      await this.read();
      this.lastRead = now;
    }
    if (this.queue.length && now >= this.retryAt) {
      // Duraklatılmışsa yalnızca kalp atışı devam eder; panel "devam" deyince gönderim başlar.
      if (!this.paused) return this.flush();
    }
    return { sent: 0, rejected: 0, left: this.queue.length };
  }

  /** Geçmiş aktarma: aralıktaki veriyi kuyruğa koyar; normal döngü gönderir. */
  async history(from, to) {
    const r = await this.adapter.history(from, to, (item) => this.queue.push(item));
    this.state.data.gecmis = { baslangic: from.toISOString().slice(0, 10), bitis: to.toISOString().slice(0, 10), kuyruga: this.queue.length, tarih: new Date(this.now()).toISOString() };
    this.state.save();
    this.log(`Geçmiş aktarma: ${from.toISOString().slice(0, 10)} - ${to.toISOString().slice(0, 10)} kuyruğa alındı (${this.queue.length} gönderim).`);
    return r;
  }

  /** Bağlantı testi: anahtar, şube, kaynak; varsa ilk okunacak verinin kuru denemesi. */
  async test() {
    const me = await this.me();
    const out = { sube: me.branch?.name, isletme: me.business?.name, kaynak: me.source?.name, duraklatilmis: !!me.source?.paused, sunucuZamani: me.serverTime, deneme: null };
    const items = [];
    try {
      if (this.cfg.adaptor === 'ornek') await this.adapter.read((it) => items.push(it));
    } catch {
      // Deneme yalnızca bilgi içindir.
    }
    const first = items[0] ?? (this.queue.length ? this.queue.read(this.queue.list()[0]) : null);
    if (first) {
      const path = first.endpoint ? `/${first.endpoint}` : '';
      out.deneme = await this.request('POST', `${path}?dryRun=1`, first.body);
    }
    return out;
  }
}
