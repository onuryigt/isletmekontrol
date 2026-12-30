// Yazdırma köprüsü (docs/pos-6.md §3-§4): kasa ajanı şubede bir POS terminali olarak
// eşlenir ve terminal anahtarıyla (Bearer ipt_…) panele bağlanır.
//
// Bağlanınca (ve her yeniden bağlanmada): yetenekler bildirilir (hello), canlı akış
// (SSE) açılır, bekleyen işler çekilir. Gelen iş önce diske yazılır, sonra "alındı"
// onayı gider; yazıcıya gönderildikten sonra "basıldı" ya da "hata + kod" onayı gider.
// Onay fiziksel baskı denemesinden sonradır; yazıcı hatası kaybolmaz.
// Cihaz komutlarının (çekmece, zil, terazi, müşteri ekranı) her birine yanıt verilir;
// bilinmeyen türe UNSUPPORTED.
import { arch, cpus, hostname, platform as osPlatform, release, totalmem } from 'node:os';

import { dataPath, VERSION } from '../config.js';
import { call, SendError } from '../http.js';
import { State } from '../state.js';
import { cmd, documentFromText, encodeCp857, encodeDocument, renderText, testPage } from './escpos.js';
import { asPrintError, PrintError, withTimeout } from './hata.js';
import { AckOutbox, PrintedSet, PrintQueue } from './kuyruk.js';
import { openStream } from './sse.js';
import { createDriver, findLocal, resolvePrinter, toConnection } from './suruculer/index.js';
import { listPorts, normalizeSerial } from './seri.js';
import { createScale } from './tarti.js';

const BASE = '/pos/bridge';
/** Bilinmeyen komuta 1 sn içinde, diğerlerine 5 sn'den önce yanıt. */
const COMMAND_TIMEOUT_MS = 4500;
/** Sunucu basıldı onayını 60 sn bekler; sürücü süreleri bunun altında kalır. */
const PRINT_TIMEOUT_MS = 50_000;
const MAX_BACKOFF_MS = 30_000;

function printerKey(spec, id) {
  if (spec?.baglanti === 'ag' && spec.host) return `ag:${spec.host.trim().toLowerCase()}:${Number(spec.port) || 9100}`;
  if (spec?.baglanti === 'usb' && (spec.yol || spec.usbAd)) return `usb:${spec.yol || spec.usbAd}`;
  return `id:${id ?? ''}`;
}

export class Bridge {
  /**
   * @param {object} cfg normalizeConfig sonucu
   * @param {{ log?: (m: string) => void, fetch?: typeof fetch, state?: State, driverOpts?: object, platform?: string, bell?: () => void, stdin?: NodeJS.ReadableStream, minBackoffMs?: number }} deps
   */
  constructor(cfg, deps = {}) {
    this.cfg = cfg;
    this.log = deps.log ?? ((m) => console.log(`${new Date().toISOString()} ${m}`));
    this.fetch = deps.fetch;
    this.state = deps.state ?? new State(dataPath(cfg, 'durum.json'));
    this.queue = new PrintQueue(dataPath(cfg, 'yazdirma-kuyrugu'));
    this.pendingPrinted = new Set();
    this.printed = new PrintedSet(dataPath(cfg, 'basilanlar.json'), 5000, this.pendingPrinted);
    this.failed = new PrintedSet(dataPath(cfg, 'basarisiz-denemeler.json'));
    this.uncertain = new PrintedSet(dataPath(cfg, 'teslim-belirsiz.json'), Infinity);
    this.outbox = new AckOutbox(dataPath(cfg, 'yazdirma-onay'));
    for (const name of this.outbox.list()) {
      try {
        const { jobId, body } = this.outbox.read(name);
        if (body?.status === 'PRINTED') this.pendingPrinted.add(jobId);
      } catch {
        // Bozuk bir onay, geçmişteki bir baskıyı gizleyebilir.
        this.printingBlocked = true;
      }
    }
    if (this.printed.unreadable || this.uncertain.unreadable || this.failed.unreadable) this.printingBlocked = true;
    if (this.printingBlocked) this.log('Baskı geçmişi okunamadı. Çift baskıyı önlemek için yazdırma durduruldu. Kayıtları kontrol edin.');
    this.driverOpts = { dataDir: cfg.veriKlasoru, platform: deps.platform, ...(deps.driverOpts ?? {}) };
    this.bell = deps.bell ?? (() => process.stdout.write('\x07'));
    this.minBackoffMs = deps.minBackoffMs ?? 1000;
    this.drivers = new Map();
    this.busy = new Set();
    this.inflight = new Set();
    this.panelPrinters = [];
    this.connected = false;
    this.running = false;
    this.lastScaleSent = null;
    this.scaleSending = false;
    this.pendingScale = null;
    this.stdin = deps.stdin;
    this.listPorts = deps.listPorts ?? (() => listPorts({ platform: deps.platform }));
    this.openSerial = deps.openSerial;
    this.ports = [];
    this.scale = null;
  }

  /** Terazi ilk gerektiğinde açılır (stdin okuyucusu süreci açık tutar). */
  getScale() {
    const t = this.scaleConfig;
    if (!t) return null;
    this.scale ??= createScale(t, { stdin: this.stdin, openSerial: this.openSerial, onReading: (r) => (t.olayGonder ? this.scaleEvent(r) : undefined) });
    return this.scale;
  }

  /** Panelden seçilen bağlantı noktası önceliklidir; seçilmemişse yapılandırma dosyasındaki terazi. */
  get scaleConfig() {
    const panel = normalizeSerial(this.state.data.kopru?.tarti);
    return panel ? { baglanti: 'seri', ...panel } : this.cfg.kopru.tarti;
  }

  /** Panelin terazi ayarını saklar; değiştiyse açık okuyucuyu kapatır. Dönüş: değişti mi. */
  applyScale(raw) {
    const next = normalizeSerial(raw);
    if (JSON.stringify(next) === JSON.stringify(normalizeSerial(this.state.data.kopru?.tarti))) return false;
    this.state.data.kopru = { ...(this.state.data.kopru ?? {}), tarti: next };
    this.state.save();
    this.scale?.close();
    this.scale = null;
    this.lastScaleSent = null;
    this.log(next ? `Terazi bağlantısı panelden seçildi: ${next.port}, ${next.baud}.` : 'Terazi bağlantısı panelden kaldırıldı.');
    if (this.running) this.getScale();
    return true;
  }

  get locals() {
    return this.cfg.yazdirma.yazicilar;
  }

  get token() {
    return this.cfg.kopru.token ?? this.state.data.kopru?.token ?? null;
  }

  /** Panele istek (terminal anahtarıyla). */
  async api(method, path, body, opts = {}) {
    const response = await call({ sunucu: this.cfg.sunucu, anahtar: this.token ?? '' }, method, `${BASE}${path}`, body, { fetch: this.fetch, attempts: 1, timeoutMs: 10_000, ...opts });
    if (path.endsWith('/ack') && response?.ok !== true)
      throw new SendError('Panel baskı onayını doğrulamadı.', { code: 'INVALID_RESPONSE' });
    return response;
  }

  // --- Eşleme ve el sıkışma ---------------------------------------------------------

  /** Paneldeki 8 karakterlik eşleme koduyla terminal anahtarı alır ve durum.json'a yazar. */
  async pair(code) {
    const res = await call({ sunucu: this.cfg.sunucu, anahtar: '' }, 'POST', '/pos/terminal/pair', { code: String(code ?? '').trim() }, { fetch: this.fetch, attempts: 1 });
    if (!res?.deviceToken) throw new SendError('Panel eşleme yanıtında anahtar yok.', { retryable: false });
    this.state.data.kopru = { token: res.deviceToken, terminal: res.terminal ?? null, eslenme: new Date().toISOString() };
    this.state.save();
    this.log(`Köprü eşlendi: ${res.terminal?.businessName ?? ''} / ${res.terminal?.branchName ?? ''}, terminal "${res.terminal?.name ?? ''}".`);
    return res;
  }

  capabilities() {
    const k = this.cfg.kopru;
    return {
      print: this.locals.map((l) => ({ id: l.id ?? l.ad, name: l.ad, connection: toConnection(l.baglanti) })),
      drawer: k.cekmece.etkin && this.locals.length > 0,
      bell: k.zil.yontem !== 'yok',
      barcode: false,
      scale: !!this.scaleConfig,
      scaleSetup: true,
      scalePorts: this.ports,
      device: { system: `${osPlatform()} ${release()} ${arch()}`.slice(0, 80), processor: (cpus()[0]?.model ?? '').trim().slice(0, 80), memoryMb: Math.round(totalmem() / 1048576) },
      customerDisplay: !!k.musteriEkrani,
      ecr: [],
    };
  }

  async hello(again = false) {
    this.ports = await this.listPorts().catch(() => []);
    const res = await this.api('POST', '/hello', {
      version: VERSION,
      // Sunucu en çok 40 harf alır (BridgeHelloDto); uzun bilgisayar adı bağlantıyı düşürmesin.
      platform: `${osPlatform()} node ${process.versions.node} ${hostname()}`.slice(0, 40),
      capabilities: this.capabilities(),
    });
    this.panelPrinters = Array.isArray(res?.printers) ? res.printers : [];
    this.bridgeId = res?.bridgeId ?? null;
    this.state.data.kopru = { ...(this.state.data.kopru ?? {}), bridgeId: this.bridgeId, sonBaglanti: new Date().toISOString() };
    this.state.save();
    // Eski sunucu alanı göndermez; o zaman eldeki ayar değişmez. Ayar yeni geldiyse terazi yeteneği yeniden bildirilir.
    if (!again && res && 'scale' in res && this.applyScale(res.scale)) return this.hello(true);
    return res;
  }

  /** Kalp atışında panele giden özet. */
  describe() {
    return {
      bagli: this.connected,
      kuyruk: this.queue.length,
      onayBekleyen: this.outbox.length,
      basilan: this.printed.size,
      yazicilar: this.locals.map((l) => `${l.ad} (${l.baglanti})`),
    };
  }

  // --- Akış -----------------------------------------------------------------------

  /** Akış olayını işler. */
  onEvent(ev) {
    if (ev.event === 'ping') return;
    let data;
    try {
      data = JSON.parse(ev.data);
    } catch {
      this.log(`Akışta okunamayan olay (${ev.event}).`);
      return;
    }
    if (ev.event === 'job') this.receiveJob(data);
    else if (ev.event === 'command') this.handleCommand(data);
  }

  /** Bekleyen ve gönderilmiş işleri çeker (bağlanınca, yeniden bağlanınca). */
  async pullJobs(stream = this.stream, delay = this.minBackoffMs) {
    try {
      const res = await this.api('GET', '/jobs');
      if (stream && (stream !== this.stream || !this.connected || !this.running)) return;
      const jobs = Array.isArray(res) ? res : (res?.jobs ?? res?.items);
      if (!Array.isArray(jobs)) throw new Error('Panel geçerli bir iş listesi vermedi.');
      for (const job of jobs) this.receiveJob(job);
      if (jobs.length) this.log(`${jobs.length} bekleyen yazdırma işi çekildi.`);
    } catch (e) {
      this.log(`Bekleyen işler çekilemedi: ${e.message}`);
      // Akış açık kalırken ilk liste isteği kaybolursa yeni bağlantıyı bekleme.
      if (stream && stream === this.stream && this.connected && this.running && !this.pullRetry) {
        this.pullRetry = setTimeout(() => {
          this.pullRetry = null;
          if (stream === this.stream && this.running && this.connected)
            void this.pullJobs(stream, Math.min(MAX_BACKOFF_MS, delay * 2));
        }, delay);
        this.pullRetry.unref();
      }
    }
  }

  /**
   * Köprü döngüsü: el sıkışma, akış, bekleyen işler; kopunca artan beklemeyle
   * (1 → 30 sn) yeniden bağlanır. stop() ile biter.
   */
  async run() {
    this.running = true;
    this.pump();
    this.flushAcks();
    const scale = this.getScale();
    if (scale && this.cfg.kopru.tarti?.olayGonder && ['sahte', 'dosya'].includes(scale.name)) {
      this.scaleTimer = setInterval(() => {
        // Panelden seri terazi seçilince dosyadaki okuyucu bırakılır.
        if (this.scale !== scale) return;
        scale
          .read()
          .then((r) => this.scaleEvent(r))
          .catch(() => {});
      }, this.cfg.kopru.tarti.olayAraligiMs);
    }
    this.ackTimer = setInterval(() => {
      if (this.connected && this.outbox.length) this.flushAcks();
    }, 15_000);
    let backoff = this.minBackoffMs;
    let warnedToken = false;
    while (this.running) {
      if (!this.token) {
        if (!warnedToken) this.log('Köprü eşlenmemiş: "--kopru-esle <KOD>" ile paneldeki terminal eşleme kodunu girin.');
        warnedToken = true;
        await this.sleep(MAX_BACKOFF_MS);
        continue;
      }
      try {
        await this.hello();
        if (!this.running) break;
        this.stream = openStream(`${this.cfg.sunucu}${BASE}/stream`, {
          headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'kasa-ajani' },
          idleMs: this.cfg.kopru.akisZamanAsimiSaniye * 1000,
          onOpen: () => {
            backoff = this.minBackoffMs;
            this.connected = true;
            this.log('Köprü panele bağlandı.');
            this.flushAcks();
            this.pullJobs();
          },
          onEvent: (ev) => this.onEvent(ev),
        });
        await this.stream.done;
        if (this.running) this.log('Köprü akışı kapandı; yeniden bağlanılıyor.');
      } catch (e) {
        if (this.running) this.log(`Köprü bağlantısı: ${e.message}`);
      }
      clearTimeout(this.pullRetry);
      this.pullRetry = null;
      this.connected = false;
      this.lastScaleSent = null;
      this.pendingScale = null;
      this.stream = null;
      if (!this.running) break;
      await this.sleep(backoff);
      backoff = Math.min(MAX_BACKOFF_MS, backoff * 2);
    }
    clearInterval(this.ackTimer);
    clearInterval(this.scaleTimer);
  }

  sleep(ms) {
    return new Promise((r) => {
      this.wake = r;
      this.sleepTimer = setTimeout(r, ms);
    });
  }

  stop() {
    this.running = false;
    this.stream?.close();
    clearTimeout(this.pullRetry);
    this.pullRetry = null;
    clearTimeout(this.ackRetry);
    clearTimeout(this.sleepTimer);
    this.wake?.();
    clearInterval(this.ackTimer);
    clearInterval(this.scaleTimer);
    this.scale?.close();
  }

  // --- İşler ----------------------------------------------------------------------

  /**
   * Panelden gelen iş. Önce diske yazılır, sonra "alındı" onayı gider.
   * Daha önce basılmış iş basılmadan "basıldı" onayı alır.
   */
  receiveJob(job) {
    if (this.printingBlocked || !job || typeof job.id !== 'string') return;
    const attempt = Number(job.attempt) || 0;
    if (this.printed.has(job.id) || this.pendingPrinted.has(job.id)) {
      this.log(`İş ${job.id} daha önce basılmış; yeniden basılmadı.`);
      this.ack(job.id, { attempt, status: 'PRINTED' });
      return;
    }
    // Hata onayı yoldayken aynı deneme yeniden çekilebilir. Yeni denemeyi panel açar.
    if (this.uncertain.has(job.id) && !this.queue.find(job.id)) {
      this.ack(job.id, { attempt, status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN', error: 'Baskı başlamış olabilir. Çıktıyı kontrol edin.' });
      return;
    }
    if (this.failed.has(`${job.id}:${attempt}`)) {
      void this.flushAcks();
      return;
    }
    try {
      this.queue.add(job);
    } catch (e) {
      // Diske yazılamayan iş için "alındı" denmez; panel süre dolunca teslimi belirsiz gösterir.
      this.log(`Yazdırma işi kuyruğa yazılamadı (${job.id}): ${e.message}`);
      return;
    }
    if (this.ack(job.id, { attempt, status: 'RECEIVED' })) this.pump();
  }

  /** Kuyruktaki işleri başlatır: yazıcı başına sırayla, yazıcılar arasında aynı anda. */
  pump() {
    if (this.printingBlocked) return;
    const seen = new Set();
    for (const name of this.queue.list()) {
      if (this.inflight.has(name)) {
        continue;
      }
      let item;
      try {
        item = this.queue.read(name);
        if (typeof item.job?.id !== 'string') throw new Error('İş kimliği eksik.');
      } catch {
        this.printingBlocked = true;
        this.log(`Kuyruk kaydı okunamadı (${name}). Çift baskıyı önlemek için yazdırma durduruldu.`);
        return;
      }
      const spec = resolvePrinter(this.locals, item.job?.printer ?? {});
      const key = printerKey(spec, item.job?.printer?.id);
      if (seen.has(key)) continue;
      seen.add(key);
      if (this.busy.has(key)) continue;
      this.busy.add(key);
      this.inflight.add(name);
      this.printOne(name, item, spec).catch(e => {
        this.printingBlocked = true;
        this.log(`Baskı sonucu kaydedilemedi (${item.job.id}): ${e.message}. Diski kontrol edip köprüyü yeniden başlatın.`);
      }).finally(() => {
        this.busy.delete(key);
        this.inflight.delete(name);
        setImmediate(() => this.pump());
      });
    }
  }

  driverFor(spec) {
    const key = JSON.stringify(spec);
    if (!this.drivers.has(key)) this.drivers.set(key, createDriver(spec, this.driverOpts));
    return this.drivers.get(key);
  }

  /** İşi basar; sonucu (PRINTED / FAILED + kod) onay kutusuna yazar. */
  async printOne(name, item, spec) {
    const job = item.job;
    let error = null;
    const printed = this.printed.has(job.id) || this.pendingPrinted.has(job.id);
    if (!printed && (item.writing || this.uncertain.has(job.id))) {
      error = new PrintError('DELIVERY_UNKNOWN', 'Baskı başlamış olabilir. Çıktıyı kontrol edin.');
    } else if (!printed) {
      let writing = false;
      try {
        const driver = this.driverFor(spec);
        const columns = spec?.sutun ?? job.printer?.columns;
        const doc = job.document?.lines ? job.document : documentFromText(job.content ?? '', columns ?? 42);
        const copies = Math.min(30, Math.max(1, Number(job.copies) || 1));
        const bytes = encodeDocument(doc, { columns, copies,
          onImageError: () => this.log(`İş ${job.id}: Logo verisi eksik veya geçersiz. Fiş logosuz yazdırılıyor.`),
        });
        const text = Array.from({ length: copies }, () => job.content ?? renderText(doc, { columns })).join('\n');
        // İşlem bu noktadan sonra kesilirse yeniden açılışta yazıcıya ikinci kez gönderme.
        this.queue.save(name, { ...item, writing: true });
        writing = true;
        await withTimeout(driver.send(bytes, { jobId: job.id, text }), PRINT_TIMEOUT_MS, 'DELIVERY_UNKNOWN', 'Yazıcı zamanında yanıt vermedi.');
        // Önce basıldı kaydı, sonra kuyruktan çıkarma: arada kapanırsa iş yeniden basılmaz.
        this.printed.add(job.id);
      } catch (e) {
        error = asPrintError(e);
        if (writing && ['DRIVER_ERROR', 'TIMEOUT'].includes(error.code)) error = new PrintError('DELIVERY_UNKNOWN', error.message);
      }
    }
    let attempt = Number(job.attempt) || 0;
    let retry = null;
    try {
      const queued = this.queue.read(name);
      const latest = Number(queued.job.attempt);
      if (latest > attempt && error && error.code !== 'DELIVERY_UNKNOWN') {
        // Önceki deneme baskı başlamadan hata verdi. Yeni denemeyi sırada bırak.
        retry = queued;
      } else if (latest > attempt) {
        attempt = latest;
      }
    } catch {
      // Dosya yoksa ilk okunan deneme numarası.
    }
    if (error?.code === 'DELIVERY_UNKNOWN') this.uncertain.add(job.id);
    if (error) {
      this.failed.add(`${job.id}:${attempt}`);
      this.log(`Yazdırılamadı (${job.id}, ${error.code}): ${error.message}`);
      if (!this.ack(job.id, { attempt, status: 'FAILED', errorCode: error.code, error: error.message.slice(0, 300) })) return;
    } else {
      if (!this.ack(job.id, { attempt, status: 'PRINTED' })) return;
    }
    // Diskte sonuç onayı olmadan kuyruk kaydını değiştirme.
    if (retry) this.queue.save(name, { ...retry, writing: false });
    else this.queue.remove(name);
  }

  // --- Onaylar --------------------------------------------------------------------

  ack(jobId, body) {
    if (body.status === 'PRINTED') this.pendingPrinted.add(jobId);
    try {
      this.outbox.push({ jobId, body });
    } catch (e) {
      this.printingBlocked = true;
      this.log(`Yazdırma onayı kaydedilemedi (${jobId}): ${e.message}. Diski ve bağlantıyı kontrol edip köprüyü yeniden başlatın.`);
      return false;
    }
    this.flushAcks();
    return true;
  }

  /** Bekleyen onayları sırayla gönderir; panele ulaşılamazsa onaylar diskte bekler. */
  async flushAcks(fastRetry = true) {
    const result = await this.outbox.flush(
      async (item) => {
        try {
          await this.api('POST', `/jobs/${encodeURIComponent(item.jobId)}/ack`, item.body);
          if (item.body.status === 'PRINTED') this.pendingPrinted.delete(item.jobId);
        } catch (e) {
          // Anahtar sorunu geçicidir. Yeniden eşlemeden önceki denemenin onayı ise
          // bu köprüden artık kabul edilmez; diğer yazıcıların onaylarını kilitlemesin.
          if (e instanceof SendError && (e.status === 401 || (e.status === 403 && e.code !== 'POS_BRIDGE_NOT_ASSIGNED')))
            e.retryable = true;
          throw e;
        }
      },
      (item, e) => {
        if (item.body.status === 'PRINTED') this.pendingPrinted.delete(item.jobId);
        this.log(`Onay panelce reddedildi (${item.jobId} ${item.body.status}): ${e.message}`);
      },
    );
    // Tek hızlı tekrar, sonra normal yoklama ve yeniden bağlantı.
    if (result.error && fastRetry && !this.ackRetry) {
      this.ackRetry = setTimeout(() => {
        this.ackRetry = null;
        void this.flushAcks(false);
      }, 3000);
      this.ackRetry.unref();
    } else if (!result.left) {
      clearTimeout(this.ackRetry);
      this.ackRetry = null;
    }
    return result;
  }

  // --- Komutlar -------------------------------------------------------------------

  /** Her komuta yanıt verilir; bilinmeyen türe UNSUPPORTED. */
  async handleCommand(c) {
    if (!c || !c.id) return;
    let result;
    try {
      result = await withTimeout(this.runCommand(c), COMMAND_TIMEOUT_MS, 'TIMEOUT', 'Cihaz zamanında yanıt vermedi.');
    } catch (e) {
      const pe = asPrintError(e);
      result = { ok: false, errorCode: pe.code, error: pe.message.slice(0, 300) };
    }
    if (!result.ok) this.log(`Komut ${c.type} (${c.id}) yapılamadı: ${result.errorCode} ${result.error ?? ''}`);
    try {
      await this.api('POST', `/commands/${encodeURIComponent(c.id)}/result`, result, { attempts: 2, backoffMs: 300, timeoutMs: 3000 });
    } catch (e) {
      this.log(`Komut yanıtı gönderilemedi (${c.id}): ${e.message}`);
    }
    return result;
  }

  async runCommand(c) {
    const p = c.payload ?? {};
    switch (c.type) {
      case 'DRAWER_OPEN': {
        if (!this.cfg.kopru.cekmece.etkin) return unsupported('Çekmece bu köprüde kapalı.');
        await this.sendRaw(this.commandPrinter(p, this.cfg.kopru.cekmece.yazici), cmd.drawer(), 'cekmece');
        return { ok: true };
      }
      case 'BELL':
      case 'BEEP': {
        const zil = this.cfg.kopru.zil;
        const printerAsked = p.printerId || p.printer || (c.type === 'BEEP' && zil.yontem === 'yazici');
        if (zil.yontem === 'yok' && !printerAsked) return unsupported('Zil bu köprüde kapalı.');
        if (printerAsked || zil.yontem === 'yazici') {
          await this.sendRaw(this.commandPrinter(p, zil.yazici), cmd.beep(Number(p.times) || 3, 2), 'zil');
        } else if (zil.yontem === 'sistem') {
          this.bell();
        }
        this.log(`Zil çaldı${p.message ? `: ${String(p.message).slice(0, 100)}` : ''}.`);
        return { ok: true };
      }
      case 'SCALE_READ': {
        const scale = this.getScale();
        if (!scale) return unsupported('Bu köprüde terazi yok.');
        return { ok: true, data: await scale.read() };
      }
      case 'SCALE_SETUP': {
        if (p.scale && !normalizeSerial(p.scale)) throw new PrintError('DRIVER_ERROR', 'Terazi ayarı geçersiz.');
        this.applyScale(p.scale);
        // Yetenek listesi panele hemen yansısın.
        await this.hello(true);
        return { ok: true };
      }
      case 'SCALE_PORTS': {
        await this.hello(true);
        return { ok: true };
      }
      case 'DISPLAY': {
        const me = this.cfg.kopru.musteriEkrani;
        if (!me) return unsupported('Bu köprüde müşteri ekranı yok.');
        await this.display(me, p);
        return { ok: true };
      }
      default:
        return unsupported(`Bilinmeyen komut türü: ${String(c.type).slice(0, 40)}`);
    }
  }

  /** Komutun yazıcısı: yükte verilen, yapılandırmada adı geçen ya da ilk yazıcı. */
  commandPrinter(p, configured) {
    if (p.printer) return resolvePrinter(this.locals, p.printer);
    if (p.printerId) {
      const fromPanel = this.panelPrinters.find((x) => x.id === p.printerId);
      return resolvePrinter(this.locals, fromPanel ?? { id: p.printerId });
    }
    if (configured) {
      const l = findLocal(this.locals, configured);
      if (!l) throw new PrintError('NO_PRINTER', `"${configured}" adlı yazıcı yapılandırmada yok.`);
      return l;
    }
    if (!this.locals.length) throw new PrintError('NO_PRINTER', 'Köprüde yazıcı tanımlı değil.');
    return this.locals[0];
  }

  async sendRaw(spec, bytes, label) {
    const driver = this.driverFor(spec);
    await driver.send(bytes, { jobId: label });
  }

  /** Müşteri ekranı (VFD direk ekran, ESC/POS kipi): iki satır. */
  async display(me, p) {
    const lines = Array.isArray(p.lines) ? p.lines.map(String) : String(p.text ?? '').split('\n');
    const two = [0, 1].map((i) => (lines[i] ?? '').slice(0, me.sutun).padEnd(me.sutun));
    if (me.baglanti === 'sahte') {
      await this.driverFor({ baglanti: 'sahte', ad: 'musteri-ekrani' }).send(Buffer.alloc(0), { jobId: 'musteri-ekrani', text: `${two.join('\n')}\n` });
      return;
    }
    const bytes = Buffer.concat([Buffer.from([0x1b, 0x40, 0x0c]), encodeCp857(two[0]), Buffer.from([0x0d, 0x0a]), encodeCp857(two[1])]);
    await this.sendRaw({ baglanti: 'ag', host: me.host, port: me.port, durumSor: false }, bytes, 'musteri-ekrani');
  }

  // --- Olaylar --------------------------------------------------------------------

  async sendEvent(type, payload) {
    try {
      const response = await this.api('POST', '/events', { type, payload });
      if (response?.ok === false) return false;
      return true;
    } catch (e) {
      this.log(`Olay gönderilemedi (${type}): ${e.message}`);
      return false;
    }
  }

  /** Kararlı ve değişmiş terazi okumasını panele bildirir. */
  async scaleEvent(r) {
    this.pendingScale = r?.stable && this.connected ? r : null;
    if (this.scaleSending) return;
    this.scaleSending = true;
    try {
      // Yalnız en güncel kararlı ölçümü sıraya al. Eski bağlantının yanıtı yeni ölçümü bastırmasın.
      while (this.pendingScale && this.connected) {
        const reading = this.pendingScale;
        this.pendingScale = null;
        if (this.lastScaleSent === reading.weightKg) continue;
        const stream = this.stream;
        const sent = await this.sendEvent('SCALE', reading);
        this.lastScaleSent = sent && this.connected && stream === this.stream ? reading.weightKg : null;
      }
    } finally {
      this.scaleSending = false;
    }
  }

  // --- Deneme sayfası --------------------------------------------------------------

  /** Yapılandırmadaki yazıcıya deneme sayfası basar (--yazici-dene). */
  async printTest(name) {
    const spec = findLocal(this.locals, name);
    if (!spec) throw new PrintError('NO_PRINTER', `"${name}" adlı yazıcı yapılandırmada yok. Tanımlı yazıcılar: ${this.locals.map((l) => l.ad).join(', ') || '(yok)'}.`);
    const doc = testPage(spec.ad, spec.sutun ?? 42);
    await this.driverFor(spec).send(encodeDocument(doc, { columns: spec.sutun ?? 42 }), { jobId: `deneme-${Date.now()}`, text: renderText(doc) });
    return spec;
  }
}

function unsupported(message) {
  return { ok: false, errorCode: 'UNSUPPORTED', error: message };
}
