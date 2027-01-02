/**
 * POS-10a: kalıcı komut kuyruğu (docs/pos-cevrimdisi.md §2).
 *
 * Her kuyruğa alınabilen komut önce buraya (IndexedDB) yazılır, sonra
 * gönderilir. Sayfa yenilense, sekme kapansa da kalır. Kayıt silinmez:
 * yalnız sunucu uyguladığında ya da kişi çakışmada açıkça "Vazgeç" /
 * "Sunucudakini koru" dediğinde (eşitleme günlüğüne yazılır) çıkar.
 *
 * Bellekte bir aynası tutulur: ekran kuyruğu eşzamanlı okur; yazımlar
 * sırayla (tek zincir) IndexedDB'ye gider.
 */
import { ApiError } from '../../../api/client';
import type { TicketCommand } from '../../../lib/pos';
import { paymentPrintMarks, type PendingPaymentPrint } from './tillPrint';
import type { PosDb } from './idb';
import type { CashDiffBody } from './sync';
import { operationQuote } from './operationQuote';
import type { ConflictInfo } from './rebase';

export const OUTBOX_LIMIT = 500;
/** %80: uyarı. */
export const OUTBOX_WARN = Math.floor(OUTBOX_LIMIT * 0.8);

export type OutboxState = 'queued' | 'sending' | 'conflict' | 'auth';

export interface OpenSpec {
  /** İstemcinin ürettiği adisyon kimliği (UUID v4). */
  id: string;
  tableId?: string;
  tableName?: string | null;
  areaName?: string | null;
  guestCount?: number; guests?: import('../../../lib/pos').GuestMix;
  customerName?: string;
  /** Çevrimdışı geçici numara ("Ç-2"). */
  tempNumber?: number;
}

/** Yeniden uygulama (rebase) için komut anındaki kalem hali. */
export interface LineBase {
  lineId?: string;
  quantity?: number;
  note?: string | null;
  sent?: boolean;
  name?: string;
  /** Kalem henüz kuyruktaki bir eklemenin geçici kalemiydi: sunucuda karşılaştırılacak hal yok. */
  fromTmp?: boolean;
}

export interface OutboxEntry {
  /** Reddedilen taşıma sonrası ödeme farkını açıklayan yerel bilgi. */
  moveNotice?: string;
  /** Tahsilat anındaki birim. Yalnız yerel gösterim ve onay için. */
  paymentCurrency?: string;
  /** Gönderim sırası (IndexedDB anahtarı). */
  seq: number;
  /** clientOpId: kuyruğa girerken bir kez üretilir, her denemede aynısı gider. */
  opId: string;
  terminalId: string;
  ticketId: string;
  kind: 'OPEN' | 'COMMAND';
  open?: OpenSpec;
  cmd?: TicketCommand;
  base?: LineBase;
  /** Tanımlı indirimin işlem anındaki kuralı. Yalnız bu cihazdaki görüntü için; sunucuya ve ana kasaya gitmez. */
  discountRule?: import('./moneyOps').DiscountRule;
  /** Kesintide seçilen garsonun adı. Yalnız gösterim için; sunucuya gitmez. */
  waiterName?: string;
  /** Fiyatın gösterildiği satış paketinin anı (sunucu saati). Yalnız kesintideki eklemede sunucuya gider; ana kasaya gitmez. */
  pricedAt?: string;
  membershipId: string;
  staffName: string;
  /** Cihaz saati (ISO). */
  createdAt: string;
  /** Kesikken (ya da ilk gönderimi ağ hatası alınca) kuyruğa girdi: sunucuya `offline: true` ve `clientAt` gider. */
  offline: boolean;
  state: OutboxState;
  attempts: number;
  /** 409 sonrası kaç kez yeniden uygulandı (sonsuz döngüye karşı). */
  rebases?: number;
  /** Bir sonraki deneme (ms, cihaz saati). */
  nextAt?: number;
  lastError?: { status: number; code?: string; message: string };
  conflict?: ConflictInfo;
  /** Onaylanmış fark isteği, aynı içerikle yeniden gönderilmek üzere saklanır. */
  cashDiffRequest?: CashDiffBody;
  /**
   * En az bir kez gönderilmeye başlandı (gönderimden ÖNCE kalıcı yazılır). Yanıt
   * kaybolmuş olabilir: sunucuda uygulanmış sayılır, kuyruktan sessizce silinemez.
   */
  maybeSent?: boolean;
  /** İlk gönderimde bilinen sunucu sürümü. Aynı işlem tekrar denenirken ilerletilmez. */
  sentFrom?: { ticketId: string; version: number };
  /**
   * POS-10b: bu ödeme kuyruğa yazıldığında adisyonun cihazdaki kalanı sıfırlandı
   * (adisyon yerelde "Kapandı (kuyrukta)"; açık listelerden çıkar, masa boşalır).
   */
  closes?: boolean;
  // ---- Yerel merkez (§23.5, §23.8) ----
  /**
   * Ana kasada: kayıt başka cihazdan geldi; eşitleyici `POST /pos/hub/replay`
   * ile `origin` (asıl cihaz, imza) taşıyarak gönderir.
   */
  relayed?: true;
  /** Kayıtlı nakdin adisyonu aşan bölümü. İmzalı komut eşitleme için aynen korunur. */
  hubExcess?: number;
  /** Ana kasa ödemenin tutarını doğrulayamadı. */
  hubUnverified?: true;
  /** `hubUnverified` iken başka kasa da bu hesaptan ödeme almış ya da ayırmıştı. */
  hubOtherTill?: true;
  origin?: OutboxOrigin;
  /** İkinci kasada: ana kasaya iletim işareti (`relayed` olunca kendi eşitleyicisi göndermez). */
  relay?: OutboxRelay;
  /** Ana kasada: aktarılan gönderimin fiş niyeti ve sonucu. */
  hubPrint?: HubPrintIntent;
  /** Geç gelen sonucu ilk aktarımdan önce okunacak ödeme fişi veya çekmece. */
  pendingPaymentPrint?: PendingPaymentPrint[];
  /**
   * §24 ana kasa: işaretsiz kabul edilen ödemenin fiş sonucunu bekleme başlangıcı
   * (bu sürece buluta gitmez; `PAY_MARK_WAIT_MS` dolunca bekleme biter, fişi sunucu basar).
   */
  awaitMarks?: number;
  /**
   * İkinci kasada: kayıt ana kasaya iletilmez, yalnız kendi kuyruğundan
   * buluta gider. Ana kasaya gitmiş olabilecek kayıt sonradan başka adisyona
   * taşındıysa (imza ve içerik izi artık tutmaz) ya da ana kasa gövdeyi kabul
   * etmediyse yazılır.
   */
  noRelay?: true;
}

/** Aktarılan işlemin kökeni. İmza kasa uygulamasında hesaplanır; sayfa yalnız taşır. */
export interface OutboxOrigin {
  terminalId: string;
  deviceTime: string;
  sig?: string;
  /** İmzalayan cihaz anahtarının dönemi (kasa uygulaması yazar; aktarımda korunur). */
  epoch?: number;
  /** İmzadan sonra sunucu kimliğine çevrilen geçici kalemler (bulut imzayı `tmp-…` ile doğrular). */
  lines?: { tmp: string; id: string }[];
  /**
   * Ana kasanın işlemi kabul ettiği an (ana kasa saati, ms) ve o anki dönemi. Ana kasa
   * yazar (istemcinin gönderdiği köken bu alanları taşıyamaz); bulut iptal edilen
   * cihazın iptalden sonraki işlemini bunlarla ayırır (§23.6 "İptal").
   */
  hubAt?: number;
  hubEpoch?: number;
  /** Asıl cihazın adı (kasa uygulaması yazar; ekranda masasız adisyonun adında). */
  terminalName?: string;
}

export interface OutboxRelay {
  requestId: string;
  relayState: 'sending' | 'relayed';
  /** En az bir kez ana kasaya gönderilmeye başlandı (gönderimden ÖNCE yazılır). */
  maybeRelayed: boolean;
  ack?: { boot: string; stateVersion: number; at: number };
  /**
   * Mutfağa gönderim: ana kasa fişi basıyordu, sonucu gelmedi (o andan beri, ms).
   * Kesin sonuç gelene ya da bulut işlemin ana kasadan geldiğini söyleyene kadar
   * kayıt kendi kuyruğundan işaretsiz gönderilmez (çift fiş olmasın, §23.9).
   */
  printPending?: number;
  /** Fiş sorgusunun yeni ana kasada ilk gönderim sanılmasını önler. */
  printHub?: string;
}

/**
 * Ana kasa: başka cihazın gönderiminin fişini basma niyeti. Basımdan ÖNCE `printing`
 * yazılır, sonra `done`; açılışta `printing` kalmışsa basım yarıda kesilmiştir:
 * yeniden basılmaz, `unsure` olur ve işaret yazılır (§23.9 "Mutfak fişi").
 */
export interface HubPrintIntent {
  /** Yerel baskı sürerken SEND henüz oluşmadı. Yarım kalırsa kayıt bu sırada tamamlanır. */
  localSend?: boolean;
  state: 'printing' | 'done' | 'unsure';
  /** Basım tam olursa yazılacak işaretler. */
  marks: string[];
  /** Basım anındaki yazıcıya göre kalem kimlikleri. Sonradan ayarlar değişebilir. */
  routes?: Record<string, string[]>;
  /** Fişe giren kalemler (mutfağa gönderildi işareti için). */
  lines: { id: string; quantity: number }[];
  label: string;
  at: number;
}

/** Kalem kimliği değişirken aktarılmış kaydın imza eşlemesini korur. */
export function originAfterRelink(e: Pick<OutboxEntry, 'origin'>, from: string | undefined, to: string): OutboxOrigin | undefined {
  if (!e.origin || !isTmpLine(from) || from === to) return e.origin;
  // Zincirleme çeviri (tmp → ara → gerçek) imzadaki ilk `tmp-…` değerini korur.
  const prior = (e.origin.lines ?? []).find((l) => l.id === from);
  const tmp = prior ? prior.tmp : from;
  const lines = (e.origin.lines ?? []).filter((l) => l.tmp !== tmp);
  return { ...e.origin, lines: [...lines, { tmp, id: to }] };
}

/** Komutun başvurduğu bütün kalem kimlikleri (`lineId` ve `SEND.lineIds` gibi listeler). */
export function cmdLineRefs(cmd: TicketCommand | undefined): string[] {
  if (!cmd) return [];
  const out: string[] = [];
  const one = cmdLineId(cmd);
  if (one) out.push(one);
  const many = (cmd as { lineIds?: unknown }).lineIds;
  if (Array.isArray(many)) for (const id of many) if (typeof id === 'string') out.push(id);
  return out;
}

/**
 * Kalem kimliklerini çevirir: komut (`lineId`, `lineIds`), `base` ve —
 * aktarılmış kayıtta — imza eşlemesi (`origin.lines`) BİRLİKTE değişir.
 * İmzalanan gövde bulutta `origin.lines` ile eski haline döndürülür; bu
 * yüzden aktarılmış kayıtta kimlik bu fonksiyon dışında değiştirilmez.
 * Değişiklik yoksa null.
 */
export function relinkPatch(
  e: Pick<OutboxEntry, 'cmd' | 'base' | 'origin'>,
  resolve: (lineId: string) => string | undefined,
): Pick<OutboxEntry, 'cmd' | 'base' | 'origin'> | null {
  const cmd = e.cmd;
  if (!cmd) return null;
  const pairs: [string, string][] = [];
  const to = (id: string) => {
    const real = resolve(id);
    if (!real || real === id) return id;
    pairs.push([id, real]);
    return real;
  };
  let next = cmd as TicketCommand & { lineId?: string; lineIds?: string[] };
  const one = cmdLineId(cmd);
  if (one) {
    const r = to(one);
    if (r !== one) next = { ...next, lineId: r } as typeof next;
  }
  const many = (cmd as { lineIds?: unknown }).lineIds;
  if (Array.isArray(many)) {
    const mapped = many.map((id) => (typeof id === 'string' ? to(id) : id));
    if (mapped.some((id, k) => id !== many[k])) next = { ...next, lineIds: mapped as string[] };
  }
  if (!pairs.length) return null;
  let origin = e.origin;
  for (const [from, real] of pairs) origin = originAfterRelink({ origin }, from, real);
  const baseId = e.base?.lineId;
  const base = e.base && baseId ? { ...e.base, lineId: resolve(baseId) ?? baseId } : e.base;
  return { cmd: next as TicketCommand, base, ...(e.origin ? { origin } : {}) };
}

/**
 * Kayıt başka adisyona taşınırken: ana kasaya gitmiş olabilecek kayıt
 * (aynı `opId`, başka içerik) ana kasaya yeniden iletilmez; kendi kuyruğundan gider.
 */
export function movedFromHub(e: Pick<OutboxEntry, 'relay' | 'noRelay'>): Partial<Pick<OutboxEntry, 'relay' | 'noRelay'>> {
  return e.relay?.maybeRelayed || e.relay?.relayState === 'relayed' || e.noRelay ? { relay: undefined, noRelay: true } : {};
}

/** İlk gönderimde kesinleştir. Tekrar aynı içerikle gitmeli. */
export function resolvePaymentPrint(e: OutboxEntry, store?: Pick<Storage, 'getItem' | 'setItem'>) {
  const jobs = e.pendingPaymentPrint;
  const cmd = e.cmd;
  if (!jobs?.length || cmd?.type !== 'PAY' || !cmd.localPrinted || e.maybeSent || e.relay?.maybeRelayed) return {};
  const localPrinted = paymentPrintMarks(cmd.localPrinted, jobs, store);
  return { cmd: { ...cmd, localPrinted }, pendingPaymentPrint: undefined };
}

// Ekranda sayılan ve tek işlemde silinen kayıtlar aynı kapsamı kullanır.
export function discardRows(entry: OutboxEntry, rows: readonly OutboxEntry[], option: 'discard' | 'keep_server') {
  const c = entry.conflict;
  const whole = option === 'discard' && (entry.kind === 'OPEN' || c?.kind === 'closed' || c?.kind === 'locked' ||
    c?.kind === 'table_occupied' || (c?.kind === 'rejected' && c.status === 404));
  return rows.filter(row => row.ticketId === entry.ticketId && row.cmd?.type !== 'PAY' && (whole || row.seq === entry.seq))
    .sort((a, b) => a.seq - b.seq);
}

// Aynı işlem aynı milisaniyede farklı kalanla yeniden çakışabilir.
// Kararın dayandığı tutarları ve varsa önceden onaylanmış farkı da karşılaştır.
export function paymentDecisionKey(e: OutboxEntry): string | undefined {
  if (e.cmd?.type !== 'PAY') return undefined;
  const p = e.conflict?.pay;
  const d = e.cashDiffRequest;
  return JSON.stringify([
    e.opId, e.ticketId, e.terminalId, e.membershipId, e.cmd.paymentMethodId,
    e.paymentCurrency, e.cmd.amount, e.cmd.expectedRemaining, e.cmd.tendered, e.cmd.mode, e.cmd.tip ?? 0,
    e.conflict?.kind, e.conflict?.at, e.conflict?.code, e.conflict?.options,
    p?.currency, p?.amount, p?.remaining, p?.expectedRemaining, p?.closed, p?.drawer, p?.expiredDrawer,
    d?.clientOpId, d?.ticketId, d?.paymentMethodId, d?.amount, d?.resolution, d?.reason,
  ]);
}

// undefined: bu hesapta belirsiz bir ekleme yok. null: eski kuyrukta sürüm yazılmamış.
export function addSentVersion(e: OutboxEntry): number | null | undefined {
  if (e.cmd?.type !== 'ADD_ITEM' || !e.maybeSent || e.relay || e.relayed) return undefined;
  if (!e.sentFrom) return null;
  return e.sentFrom.ticketId === e.ticketId ? e.sentFrom.version : undefined;
}

export type NewOutboxEntry = Omit<OutboxEntry, 'seq' | 'state' | 'attempts'> & Partial<Pick<OutboxEntry, 'state' | 'attempts'>>;

export class OutboxFullError extends Error {
  readonly code = 'POS_OUTBOX_FULL';
  constructor() {
    super('Kuyruk dolu: bağlantı gelene kadar yeni işlem eklenemez. Kuyruktaki işlemler korunuyor.');
    this.name = 'OutboxFullError';
  }
}

const TMP = /^tmp-/;
export const isTmpLine = (id: string | undefined | null): id is string => !!id && TMP.test(id);

/** Yalnız adisyona yansıyan tutar. Alınan nakit ve imza kuyrukta aynen kalır. */
export function ticketCommand(e: Pick<OutboxEntry, 'cmd' | 'hubExcess'>): TicketCommand | undefined {
  const cmd = e.cmd;
  if (cmd?.type !== 'PAY' || !e.hubExcess) return cmd;
  const amount = (cmd.amount ?? 0) - e.hubExcess;
  if (amount <= 0) return undefined;
  return { ...cmd, amount, ...(cmd.tendered != null ? { tendered: cmd.tendered - e.hubExcess } : {}) };
}

/** Komutun hedef kalemi (varsa). */
export function cmdLineId(cmd: TicketCommand | undefined): string | undefined {
  if (!cmd) return undefined;
  return 'lineId' in cmd && typeof cmd.lineId === 'string' ? cmd.lineId : undefined;
}

/** Geçici kalem kimliğinden onu üreten eklemenin clientOpId'si (`tmp-<opId>` ya da `tmp-<opId>-<k>`). */
export function tmpOwner(lineId: string): string | null {
  const m = /^tmp-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-\d+)?$/i.exec(lineId);
  return m ? m[1] : null;
}

/** Önceki sürümlerde çevrimdışıyken mutfağa basılmış bir satıra adet
 * artışı ve fark için ikinci SEND yazılabiliyordu. Sunucu, gönderilmiş
 * satırın artışını hemen basar. İki ayrı fiş doğrulanabiliyorsa yeni
 * kasanın yaptığı gibi farkı ayrı ürün olarak ikinci SEND'e bırak. */
function printedIncrease(entries: OutboxEntry[], index: number): OutboxEntry | undefined {
  const [original, first, edit, second] = entries.slice(index - 2, index + 2);
  if (!original || !second || original.cmd?.type !== 'ADD_ITEM' || first.cmd?.type !== 'SEND' ||
      edit.cmd?.type !== 'SET_QUANTITY' || second.cmd?.type !== 'SEND') return;
  const add = original.cmd;
  const line = 'tmp-' + original.opId;
  if (edit.cmd.lineId !== line || !add.menuItemId || add.units?.length || add.barcode ||
      add.measuredKg != null || edit.cmd.measuredKg != null || second.cmd.lineIds?.length ||
      (first.cmd.lineIds?.length && !first.cmd.lineIds.includes(line))) return;
  if ([original, first, edit, second].some(e => !e.offline || e.maybeSent || e.attempts ||
      e.relay || e.relayed || e.origin || e.state !== 'queued' || (e.hubPrint && e.hubPrint.state !== 'done') ||
      e.terminalId !== edit.terminalId || e.membershipId !== edit.membershipId)) return;
  if (entries.slice(index + 2).some(e => cmdLineRefs(e.cmd).includes(line) ||
      (e.cmd?.type === 'PAY' && e.cmd.lines?.some(part => part.lineId === line)))) return;
  // Yalnızca özgün kalemin basımı kanıtlanmışsa. Eski kayıtta fiş satırı
  // yoksa yeni açılmış, tek ürünlü adisyonda başka ürün olamaz.
  const qty = add.quantity ?? 1;
  const difference = Math.round((edit.cmd.quantity - qty) * 1000);
  if (!(difference > 0) || !(qty > 0)) return;
  const printed = first.hubPrint?.lines;
  if (printed ? !printed.some(l => l.id === line && l.quantity === qty)
              : !(index === 3 && entries[0].kind === 'OPEN')) return;
  // Aynı miktarda başka bir ürün aynı yazıcıdan çıkmış olabilir.
  // Yönlendirme saklanmamışsa karışık fişten ürün tahmin etme.
  const matches = (e: OutboxEntry, printer: string, units: number) => {
    if (!e.hubPrint) return true;
    const { routes, lines } = e.hubPrint;
    const ids = routes?.[printer];
    const rows = routes ? lines.filter(l => ids?.includes(l.id)) : lines;
    return rows.length === 1 && rows[0].id === line && Math.round(rows[0].quantity * 1000) === units;
  };
  const marks = second.cmd.localPrinted;
  if (!marks?.length || !marks.every(mark => {
    const match = /^([^:]+):KITCHEN:(\d+)$/.exec(mark);
    return match && Number(match[2]) === difference &&
      matches(first, match[1], Math.round(qty * 1000)) && matches(second, match[1], difference) &&
      first.cmd?.type === 'SEND' && first.cmd.localPrinted?.includes(match[1] + ':KITCHEN:' + Math.round(qty * 1000));
  })) return;
  return { ...edit, base: undefined, cmd: { ...add, quantity: difference / 1000 } };
}

async function restorePrintedIncreases(db: PosDb, rows: OutboxEntry[]): Promise<OutboxEntry[]> {
  for (const edit of rows) {
    if (edit.cmd?.type !== 'SET_QUANTITY' || !isTmpLine(edit.cmd.lineId)) continue;
    const ticket = rows.filter(e => e.ticketId === edit.ticketId);
    const index = ticket.indexOf(edit);
    if (index < 2) continue;
    const fixed = printedIncrease(ticket, index);
    if (!fixed) continue;
    // Başka sekme gönderime başladıysa eski kopyayla üzerine yazma.
    try {
      await db.put('outbox', fixed, undefined, current => {
        const latest = current.filter(e => e.ticketId === edit.ticketId);
        if (JSON.stringify(latest) !== JSON.stringify(ticket)) throw new Error('Kuyruk değişti');
      });
    } catch {
      return db.getAll<OutboxEntry>('outbox');
    }
    rows[rows.indexOf(edit)] = fixed;
  }
  return rows;
}

// Onay yalnız çevrimiçi isteğe aittir. Komuttan sessizce çıkarıp yetkisiz
// biçimde yeniden göndermek yerine yazma işlemini bütünüyle reddet.
function checkNoApproval(entry: Pick<OutboxEntry, 'cmd'>) {
  if (('approval' in entry && entry.approval != null) ||
      (entry.cmd && 'approval' in entry.cmd && entry.cmd.approval != null)) {
    throw new ApiError(400, 'Yönetici onayı cihazda saklanamaz. Bağlantı gelince yeniden onaylayın.', 'POS_OFFLINE_APPROVAL');
  }
}

export class Outbox {
  private list: OutboxEntry[] = [];
  private sending = new Set<number>();
  private listeners = new Set<(entries: OutboxEntry[]) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private snapshot: OutboxEntry[] = [];
  readonly ready: Promise<void>;

  constructor(private readonly db: PosDb, private readonly alias: (id: string) => string = id => id) {
    this.ready = this.db
      .getAll<OutboxEntry>('outbox')
      .then(rows => restorePrintedIncreases(this.db, rows))
      .then((rows) => {
        // Gönderilirken sayfa kapandıysa yeniden kuyrukta (aynı clientOpId güvenli).
        this.list = rows.map((r) => (r.state === 'sending' ? { ...r, state: 'queued' as const } : r)).sort((a, b) => a.seq - b.seq);
        this.emit();
      })
      .catch(() => undefined);
  }

  /** Eşzamanlı görünüm (gönderilmekte olanlar `sending`). */
  entries(): OutboxEntry[] {
    return this.snapshot;
  }

  get size(): number {
    return this.list.length;
  }

  forTicket(ticketId: string): OutboxEntry[] {
    return this.snapshot.filter((e) => e.ticketId === ticketId);
  }

  find(seq: number): OutboxEntry | undefined {
    return this.snapshot.find((e) => e.seq === seq);
  }

  byOp(opId: string): OutboxEntry | undefined {
    return this.snapshot.find((e) => e.opId === opId);
  }

  subscribe(fn: (entries: OutboxEntry[]) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Sıradaki yazımlar bitene kadar bekler. */
  async flush(): Promise<void> {
    await this.chain;
  }

  /** Dinleyicilere yeniden haber ver (bekleme durumu değişti). */
  touch() {
    this.emit();
  }

  private emit() {
    this.snapshot = this.list.map((e) => (this.sending.has(e.seq) ? { ...e, state: 'sending' as const } : e));
    for (const fn of [...this.listeners]) fn(this.snapshot);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private checkPayments(ticketId: string, rows: Omit<OutboxEntry, 'seq'>[]) {
    const ticket = this.alias(ticketId);
    const isPayment = (e: Omit<OutboxEntry, 'seq'>) => e.cmd?.type === 'PAY' && this.alias(e.ticketId) === ticket;
    const known = new Set(this.list.filter(isPayment).map(e => e.opId));
    const stored = rows.filter(isPayment);
    if (stored.length !== known.size || stored.some(e => !known.has(e.opId))) {
      throw new ApiError(409, 'Bu adisyonun ödemesi başka sekmede değişti. Para almadan önce kasayı yenileyip kalan tutarı kontrol edin.', 'POS_PAY_CHANGED');
    }
  }

  /** Fiziksel baskıdan önce de kontrol et. Son söz ekleme anındaki disk kaydında. */
  async verifyPayments(ticketId: string) {
    await this.ready;
    await this.flush();
    this.checkPayments(ticketId, await this.db.getAll<OutboxEntry>('outbox'));
  }

  /** Kuyruğa yazar (kalıcı). Kuyruk doluysa `OutboxFullError`. */
  add(entry: NewOutboxEntry): Promise<OutboxEntry> {
    return this.serial(async () => {
      await this.ready;
      if (this.list.length >= OUTBOX_LIMIT) throw new OutboxFullError();
      const value = { ...entry, state: entry.state ?? 'queued', attempts: entry.attempts ?? 0 } as Omit<OutboxEntry, 'seq'>;
      checkNoApproval(value);
      // Başka kasadan aktarılan tahsilat zaten gerçekleşmiştir. O kaydı
      // kaybetme. Burada yalnız bu ekrandaki yeni tahsilatı denetle.
      const seq = (entry.cmd?.type === 'PAY' && !entry.relayed
        ? await this.db.put('outbox', value, undefined, rows => this.checkPayments(entry.ticketId, rows))
        : await this.db.put('outbox', value).catch(err => {
          if (err instanceof ApiError || (entry.kind !== 'OPEN' && entry.cmd?.type !== 'ADD_ITEM')) throw err;
          throw new ApiError(507, 'Cihaza yazılamadı. Boş alanı ve depolama iznini kontrol edin.', 'POS_STORAGE_WRITE');
        })) as number;
      const stored = { ...value, seq } as OutboxEntry;
      this.list = [...this.list, stored].sort((a, b) => a.seq - b.seq);
      this.emit();
      return stored;
    });
  }

  /** Birlikte alınan nakit: iki adisyonun ödemesi tek işlemde yazılır, biri yazılamazsa ikisi de yazılmaz. */
  addTogether(entries: NewOutboxEntry[]): Promise<OutboxEntry[]> {
    return this.serial(async () => {
      await this.ready;
      if (this.list.length + entries.length > OUTBOX_LIMIT) throw new OutboxFullError();
      const values = entries.map(e => ({ ...e, state: e.state ?? 'queued', attempts: e.attempts ?? 0 }) as Omit<OutboxEntry, 'seq'>);
      values.forEach(checkNoApproval);
      const keys = await this.db.swap('outbox', [], values, rows => entries.forEach(e => this.checkPayments(e.ticketId, rows)));
      const stored = values.map((v, i) => ({ ...v, seq: keys[i] as number }) as OutboxEntry);
      this.list = [...this.list, ...stored].sort((a, b) => a.seq - b.seq);
      this.emit();
      return stored;
    });
  }

  /** Kaydı günceller (kalıcı). */
  update(seq: number, patch: Partial<Omit<OutboxEntry, 'seq'>>): Promise<OutboxEntry | undefined> {
    return this.updateMany([seq], () => patch).then((r) => r[0]);
  }

  async updateMany(seqs: number[], patch: (e: OutboxEntry) => Partial<Omit<OutboxEntry, 'seq'>> | null): Promise<OutboxEntry[]> {
    const set = new Set(seqs);
    const changed: OutboxEntry[] = [];
    const expected = new Map<number, string>();
    this.list = this.list.map((e) => {
      if (!set.has(e.seq)) return e;
      const p = patch(e);
      if (!p) return e;
      if (e.cmd && 'offlineAmount' in e.cmd) expected.set(e.seq, JSON.stringify(e));
      const next = { ...e, ...p } as OutboxEntry;
      checkNoApproval(next);
      changed.push(next);
      return next;
    });
    if (changed.length) this.emit();
    return this.serial(async () => {
      const gone: number[] = [];
      // Başka sekme silmişse silinmiş kayıt geri yazılmaz (aynı işlemde denetlenir).
      // Eski sekmenin bağlantı dönüşü (nextAt) yeni tutarı veya ret kararını ezmesin.
      const fresh = new Map<number, OutboxEntry>();
      for (const e of changed) {
        const before = expected.get(e.seq);
        if (await this.db.putIfExists<OutboxEntry>('outbox', e, cur =>
          cur.opId === e.opId && !!cur.cashDiffRequest === !!e.cashDiffRequest &&
          (before === undefined || JSON.stringify(cur) === before))) continue;
        gone.push(e.seq);
        if (before !== undefined) {
          const current = await this.db.get<OutboxEntry>('outbox', e.seq);
          if (current) fresh.set(e.seq, current);
        }
      }
      if (gone.length) {
        const g = new Set(gone);
        this.list = this.list.flatMap(e => g.has(e.seq) ? fresh.get(e.seq) ?? [] : e);
        this.emit();
      }
      return changed.filter((e) => !gone.includes(e.seq));
    });
  }

  /** Yeniden deneme yalnız ekranda görülen ret için geçerlidir. Başka bir
   * sekme tutar reddi almışsa eski karar bu kaydı kuyruğa döndüremez. */
  retryConfirmed(shown: OutboxEntry, option: 'retry' | 'apply_amount'): Promise<boolean> {
    return this.serial(async () => {
      if (shown.state !== 'conflict' || !shown.conflict?.options.includes(option) ||
          ('approval' in shown && shown.approval != null) ||
          (shown.cmd && 'approval' in shown.cmd && shown.cmd.approval != null)) return false;
      const expected = JSON.stringify(shown);
      const next: OutboxEntry = { ...shown, state: 'queued', conflict: undefined, attempts: 0, rebases: 0, nextAt: undefined };
      if (option === 'apply_amount') {
        const c = shown.conflict;
        const quote = operationQuote(shown, c.quote);
        if (c.code !== 'POS_OFFLINE_AMOUNT_CHANGED' || c.status !== 409 || c.kind !== 'rejected' || !quote || !shown.cmd) return false;
        const revised = { ...shown.cmd, offlineAmount: quote.amount };
        next.cmd = revised;
      }
      const wrote = await this.db.putIfExists<OutboxEntry>('outbox', next, current => JSON.stringify(current) === expected);
      this.list = wrote ? this.list.map(row => row.seq === shown.seq ? next : row)
        : (await this.db.getAll<OutboxEntry>('outbox')).sort((a, b) => a.seq - b.seq);
      this.emit();
      return wrote;
    });
  }

  /** Fark kararı ve kalan ödeme aynı sıra numarasında tek işlemde
   * değişir. Eski sekme ilerlemiş bir ödemeyi geri alamaz. */
  transitionPayment(entry: OutboxEntry, patch: Partial<OutboxEntry>): Promise<boolean> {
    return this.serial(async () => {
      const next = { ...entry, ...patch };
      checkNoApproval(next);
      const wrote = await this.db.putIfExists('outbox', next, current =>
        current.state === 'conflict' && entry.cmd?.type === 'PAY' &&
        paymentDecisionKey(current) === paymentDecisionKey(entry));
      if (wrote) {
        this.list = this.list.map(row => row.seq === entry.seq ? next : row);
      } else {
        this.list = (await this.db.getAll<OutboxEntry>('outbox')).sort((a, b) => a.seq - b.seq);
      }
      this.emit();
      return wrote;
    });
  }

  /** Sorgu sürerken başka sekmede tutar ya da işlem değişmişse yeni kaydı koru. */
  finishVerifiedPayment(entry: OutboxEntry, snapshotKey?: string): Promise<boolean> {
    return this.serial(async () => {
      const matches = (row: OutboxEntry) =>
        row.opId === entry.opId && row.ticketId === entry.ticketId && row.state === entry.state &&
        (row.state === 'conflict' || (row.state === 'queued' && !!row.maybeSent && !row.cashDiffRequest)) &&
        entry.cmd?.type === 'PAY' && paymentDecisionKey(row) === paymentDecisionKey(entry);
      const removed = snapshotKey
        ? await this.db.finishTransfer<OutboxEntry>(entry.seq, snapshotKey, entry.ticketId, rows => {
            const same = rows.filter(row => this.alias(row.ticketId) === this.alias(entry.ticketId));
            return same.length === 1 && same[0].seq === entry.seq && !same[0].relayed &&
              !!same[0].maybeSent && !same[0].cashDiffRequest && matches(same[0]);
          })
        : await this.db.deleteIf<OutboxEntry>('outbox', entry.seq, matches);
      if (removed) {
        this.sending.delete(entry.seq);
        this.list = this.list.filter(row => row.seq !== entry.seq);
      } else {
        this.list = (await this.db.getAll<OutboxEntry>('outbox')).sort((a, b) => a.seq - b.seq);
      }
      this.emit();
      return removed;
    });
  }

  /** Depodaki hali yeniden okur (başka sekme değiştirmiş olabilir). */
  reload(): Promise<void> {
    return this.serial(async () => {
      const rows = await this.db.getAll<OutboxEntry>('outbox');
      this.list = rows.map((r) => (r.state === 'sending' && !this.sending.has(r.seq) ? { ...r, state: 'queued' as const } : r)).sort((a, b) => a.seq - b.seq);
      this.emit();
    });
  }

  /** Tek işlemde siler ve ekler (ya hepsi ya hiçbiri: çökmede taşınan kayıt kaybolmaz). */
  replace(remove: number[], add: NewOutboxEntry[]): Promise<OutboxEntry[]> {
    return this.serial(async () => {
      await this.ready;
      const values = add.map((entry) => ({ ...entry, state: entry.state ?? 'queued', attempts: entry.attempts ?? 0 }) as Omit<OutboxEntry, 'seq'>);
      values.forEach(checkNoApproval);
      const keys = await this.db.swap('outbox', remove, values);
      const stored = values.map((v, i) => ({ ...v, seq: keys[i] as number }) as OutboxEntry);
      const r = new Set(remove);
      this.list = [...this.list.filter((e) => !r.has(e.seq)), ...stored].sort((a, b) => a.seq - b.seq);
      for (const x of remove) this.sending.delete(x);
      this.emit();
      return stored;
    });
  }

  /** Yalnız ekranda onaylanan kayıtlar, hâlâ aynıysa kaldırılır. */
  async discardConfirmed(entry: OutboxEntry, option: 'discard' | 'keep_server', expected: string) {
    const victims = discardRows(entry, this.entries(), option);
    const ids = new Set(victims.map(row => row.seq));
    const changed = () => new ApiError(409, 'Bekleyen işlemler değişti. Listeyi yeniden kontrol edin.', 'POS_QUEUE_CHANGED');
    if (!ids.has(entry.seq) || JSON.stringify(victims) !== expected) throw changed();
    try {
      await this.serial(async () => {
        await this.db.delete<OutboxEntry>('outbox', [...ids], rows => {
          if (JSON.stringify(discardRows(entry, rows, option)) !== expected) throw changed();
        });
        this.list = this.list.filter(row => !ids.has(row.seq));
        this.emit();
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'POS_QUEUE_CHANGED') await this.reload();
      throw err;
    }
    return victims;
  }

  remove(seqs: number | number[]): Promise<void> {
    const list = Array.isArray(seqs) ? seqs : [seqs];
    const set = new Set(list);
    this.list = this.list.filter((e) => !set.has(e.seq));
    for (const s of list) this.sending.delete(s);
    this.emit();
    return this.serial(() => this.db.delete('outbox', list));
  }

  /** Gönderilmekte işareti (yalnız bellekte; yenilemede `queued`). */
  markSending(seqs: number[], on: boolean) {
    for (const s of seqs) {
      if (on) this.sending.add(s);
      else this.sending.delete(s);
    }
    this.emit();
  }

  /** Geçici kalem kimliklerini sunucununkilerle değiştirir (sonraki komutlar). */
  rewriteLineIds(ticketId: string, map: Record<string, string>): Promise<OutboxEntry[]> {
    if (!Object.keys(map).length) return Promise.resolve([]);
    const has = (id: string) => Object.prototype.hasOwnProperty.call(map, id);
    const targets = this.list.filter((e) => e.ticketId === ticketId && cmdLineRefs(e.cmd).some(has)).map((e) => e.seq);
    return this.updateMany(targets, (e) => relinkPatch(e, (id) => (has(id) ? map[id] : undefined)));
  }

  /**
   * İstemci kimlikli adisyon sunucuda başka kimlik aldıysa sonraki kayıtlar.
   * Aktarılmış (`relayed`) kayıt değişmez: imza adisyon kimliğini kapsar.
   * Ana kasaya gitmiş olabilecek kayıt artık ana kasaya iletilmez (`noRelay`).
   */
  rewriteTicketId(from: string, to: string): Promise<OutboxEntry[]> {
    if (from === to) return Promise.resolve([]);
    return this.updateMany(
      this.list.filter((e) => e.ticketId === from && !e.relayed).map((e) => e.seq),
      (e) => ({ ticketId: to, ...movedFromHub(e) }),
    );
  }

  /** Hepsini siler (eşleme kaldırıldı). */
  clear(): Promise<void> {
    this.list = [];
    this.sending.clear();
    this.emit();
    return this.serial(() => this.db.clear('outbox'));
  }

  /** POS-10b: ödemesi kuyrukta olan ve cihazda kapanmış adisyonlar. */
  closedTickets(): Set<string> {
    return new Set(this.snapshot.filter((e) => e.closes && e.cmd?.type === 'PAY').map((e) => e.ticketId));
  }
}
