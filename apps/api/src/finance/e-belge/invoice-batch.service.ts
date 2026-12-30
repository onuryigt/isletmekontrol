/**
 * Toplu fatura okuma (k-fatura).
 *
 * Birden çok fotoğraf, PDF ya da e-Fatura XML'i tek partide yüklenir; belgeler
 * sırayla (kullanıcının verdiği sırayla) mevcut tek belge okuma yolundan
 * (`EInvoiceService.readDocument`) geçer. Okunan her belge için tedarikçi ve
 * kalem eşleşmeleri önerilir; kullanıcı belge başına ya da toplu onaylar,
 * onaylanan belge taslak alış faturası olur. Okunamayan belge yeniden okunur.
 *
 * Kardo'da olmayanlar: aynı dosyanın ya da aynı tedarikçi + belge numarasının
 * daha önce gelmesi "olası mükerrer" diye işaretlenir ve toplu onayda atlanır;
 * belgedeki toplam ile okunan kalemlerin toplamı arasındaki fark gösterilir;
 * toplu onayda atlanan her belgenin nedeni yazılır.
 *
 * Okuma süreç içinde arka planda yürür; sayfa durumu yoklar. Sunucu yeniden
 * başlarsa yarım kalan belge bir sonraki bakışta ya da zamanlayıcıda yeniden
 * sıraya girer. Parti bitince başlatan kişi bir kez bildirim alır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { Access } from '../../access/access';
import { AccessService } from '../../access/access.service';
import type { PermissionKey } from '../../access/permissions';
import { CREDITS_OUT, MONTHLY_CREDITS_OUT } from '../../ai/ai-ledger';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { t, translateText } from '../../i18n/dictionary';
import { currentLanguage } from '../../i18n/language';
import { NotificationsService } from '../../notifications/notifications.service';
import { memberAccesses } from '../../notifications/recipients';
import { detectDocument, FinanceDocumentStorage } from '../finance-document-storage';
import { actorName, coveredBranch, financeRuns, requireAny } from '../finance-common';
import { InvoicesService } from '../invoices.service';
import { computeInvoice, normalizeTaxId } from '../ledger';
import { coversAnyBranch, supplierByName } from '../ledger-common';
import { CreateInvoiceDto, InvoiceLineDto } from '../ledger.dto';
import { applyResolved, resolveLines, ResolvedLine } from '../line-matches.service';
import { PartiesService } from '../parties.service';
import { EInvoiceService, EINVOICE_READERS, isXml, readableImage, textDraft } from './einvoice.service';
import { textOf } from './structured-invoice';
import { convertDraft, currencyDiffers, documentRate, rateHint } from './document-currency';
import type { InvoiceDraft } from './ubl';
import { tmsg } from '../../i18n/msg';
import { labelText } from '../../i18n/label-text';

const CONVERTERS = ['INVOICE_CREATE'] as const satisfies readonly PermissionKey[];
/** Tek istekte en çok bu kadar dosya: belgeler bellekte çözülür. Daha çoğu aynı partiye ikinci istekle eklenir. */
export const MAX_BATCH_FILES = 20;
/** Bir partideki belge sınırı. */
export const MAX_BATCH_ITEMS = 50;
const MAX_XML_BYTES = 2 * 1024 * 1024;
/** Bu süreden uzun "okunuyor" kalan belge (sunucu yeniden başladı) yeniden sıraya girer. */
const STALE_READING_MS = 5 * 60_000;
/** Zamanlayıcı bu kadar denemeden sonra yarıda kalan belgeyi okunamadı sayar (sunucuyu düşüren belge döngüye girmesin). */
const MAX_AUTO_ATTEMPTS = 3;
/** Bundan eski yarım parti kendiliğinden sürdürülmez. */
const RESUME_WINDOW_MS = 7 * 86_400_000;
/** Formdan başlatılan okuma bitince form sonucu bu sürede almazsa kişi sayfadan çıkmıştır: bildirim gider. */
const FORM_NOTICE_DELAY_MS = 8_000;
/** Forma alınmamış okuma bu süre boyunca formda hatırlatılır. */
const FORM_PENDING_MS = 7 * 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ReadItemStatus = 'QUEUED' | 'READING' | 'READ' | 'FAILED' | 'CONFIRMED' | 'DISMISSED';
export const READ_ITEM_STATUS_LABEL: Record<ReadItemStatus, string> = {
  QUEUED: 'Sırada',
  READING: 'Okunuyor',
  READ: 'Onay bekliyor',
  FAILED: 'Okunamadı',
  CONFIRMED: 'Faturaya aktarıldı',
  DISMISSED: 'Atlandı',
};

export interface BatchFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
  mimetype?: string;
}

export interface ConfirmLine {
  index: number;
  stockProductId?: string | null;
  stockUnitId?: string | null;
  multiplier?: number;
}

export interface ConfirmInput {
  branchId: string;
  partyId?: string | null;
  createParty?: boolean;
  documentNo?: string | null;
  documentDate?: string | null;
  stockWarehouseId?: string | null;
  /** Önerilen (kesin olmayan) eşleşmeleri de kabul et. */
  acceptSuggestions?: boolean;
  exchangeRate?: number;
  acknowledgeCurrency?: boolean;
  lines?: ConfirmLine[];
}

/** Hiç okunmadan atlanmış belge (okuma durduruldu); okunamadığı için atlananın hatası yazılıdır. */
const UNREAD = { status: 'DISMISSED', readAt: null, error: null } as const;

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function totalOf(draft: InvoiceDraft): number {
  return computeInvoice(
    draft.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, vatRate: l.vatRate, vatIncluded: l.vatIncluded, discount: l.discount, withholdingRate: l.withholdingRate })),
    { discount: draft.discount },
  ).grandTotal;
}

/** Belgenin toplamı ile okunan kalemlerin farkı (kuruş); belgede toplam yoksa null. */
export function totalGap(draft: Pick<InvoiceDraft, 'expectedTotal' | 'rounding'>, computed: number): number | null {
  if (draft.expectedTotal === null || draft.expectedTotal === undefined) return null;
  return draft.expectedTotal - (computed + (draft.rounding ?? 0));
}

const READ_FAILED = 'Belge okunurken beklenmeyen bir hata oldu.';
const errorText = (e: unknown): string => {
  if (e instanceof HttpException) {
    const r = e.getResponse() as string | { message?: string | string[] };
    const m = typeof r === 'string' ? r : Array.isArray(r.message) ? r.message.join(' ') : r.message;
    return (m ?? e.message).slice(0, 500);
  }
  return READ_FAILED;
};

type ItemRow = Prisma.InvoiceReadItemGetPayload<object>;

@Injectable()
export class InvoiceBatchService {
  private readonly logger = new Logger('InvoiceBatchService');
  /** Süreçte okunmakta olan partiler (aynı parti iki kez yürümesin). */
  private readonly running = new Set<string>();

  /** Testler kısaltır. */
  formNoticeDelayMs = FORM_NOTICE_DELAY_MS;

  constructor(
    private readonly db: PrismaService,
    private readonly einvoice: EInvoiceService,
    private readonly storage: FinanceDocumentStorage,
    private readonly invoices: InvoicesService,
    private readonly parties: PartiesService,
    private readonly notifications: NotificationsService,
    private readonly accesses: AccessService,
  ) {}

  private async assertBusiness(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, perms))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }

  private async batchRow(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]) {
    const batch = await tx.invoiceReadBatch.findUnique({ where: { id } });
    if (!batch) throw new NotFoundException('Okuma partisi bulunamadı.');
    if (!(await coversAnyBranch(tx, access, batch.businessId, perms))) throw new NotFoundException('Okuma partisi bulunamadı.');
    return batch;
  }

  private async itemRow(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[]) {
    const item = await tx.invoiceReadItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Belge bulunamadı.');
    if (!(await coversAnyBranch(tx, access, item.businessId, perms))) throw new NotFoundException('Belge bulunamadı.');
    return item;
  }

  // -------------------------------------------------------------------------
  // Parti açma ve okuma kuyruğu
  // -------------------------------------------------------------------------

  /** Yüklenen dosyaları okunabilir biçime getirir; okunamayacak olan baştan nedeniyle ayrılır. */
  private async prepare(files: BatchFile[] | undefined) {
    const list = (files ?? []).filter((f) => f?.buffer?.length);
    if (!list.length) throw new BadRequestException('Dosya seçilmedi.');
    if (list.length > MAX_BATCH_FILES) throw new BadRequestException(tmsg('Bir partide en çok {max} belge okunur.', { max: MAX_BATCH_FILES }));
    // Büyük görseller birlikte çözülüp belleği doldurmasın: sırayla.
    const readable: BatchFile[] = [];
    for (const f of list) readable.push({ ...f, buffer: await readableImage(f.buffer) });
    const prepared = readable.map((f, i) => {
      const fileName = (f.originalname ?? `belge-${i + 1}`).slice(0, 160);
      if (isXml(f.buffer)) {
        if (f.buffer.length > MAX_XML_BYTES) return { f, fileName, kind: null, error: 'XML dosyası en çok 2 MB olabilir.' };
        return { f, fileName, kind: { mime: 'application/xml', ext: 'xml' } as const, error: null };
      }
      const kind = detectDocument(f.buffer);
      if (kind) return { f, fileName, kind, error: null };
      try {
        // Metin fatura: içerik belgeyle birlikte saklanır; okunamayan dosya baştan nedeniyle ayrılır.
        textDraft(f.buffer);
        // JSON ve HTML de düz metin olarak saklanır ve iner: yüklenen sayfa bizim adresimizde çalışmaz.
        return { f, fileName, kind: { mime: /\.csv$/i.test(fileName) ? 'text/csv' : 'text/plain', ext: 'text' } as const, error: null };
      } catch (e) {
        return { f, fileName, kind: null, error: errorText(e) };
      }
    });
    return prepared;
  }

  /** Hazırlanan belgeleri partiye `from` sırasından başlayarak yazar. */
  private async addItems(tx: Tx, access: Access, batch: { id: string; businessId: string }, prepared: Awaited<ReturnType<InvoiceBatchService['prepare']>>, from: number, readModel: string | null = null) {
    const items: { id: string; key: string | null; buffer: Buffer }[] = [];
    for (const [position, p] of prepared.entries()) {
      const item = await tx.invoiceReadItem.create({
        data: {
          accountId: access.accountId,
          batchId: batch.id,
          businessId: batch.businessId,
          position: from + position,
          fileName: p.fileName,
          mimeType: p.kind?.mime ?? (p.f.mimetype ?? 'application/octet-stream').slice(0, 100),
          sizeBytes: p.f.buffer.length,
          fileHash: sha256(p.f.buffer),
          // XML ve metin faturanın içeriği (dosya deposuna yazılmaz).
          xml: p.kind?.ext === 'xml' ? p.f.buffer.toString('utf8') : p.kind?.ext === 'text' ? textOf(p.f.buffer) : null,
          status: p.error ? 'FAILED' : 'QUEUED',
          error: p.error,
          readModel,
        },
      });
      const key = p.kind && p.kind.ext !== 'xml' && p.kind.ext !== 'text' ? FinanceDocumentStorage.keyFor(access.accountId, batch.id, item.id, p.kind.ext) : null;
      if (key) await tx.invoiceReadItem.update({ where: { id: item.id }, data: { storageKey: key } });
      items.push({ id: item.id, key, buffer: p.f.buffer });
    }
    return items;
  }

  async create(access: Access, businessId: string, files: BatchFile[] | undefined, name?: string | null, opts: { model?: string; form?: boolean } = {}) {
    requireAny(access, CONVERTERS);
    const prepared = await this.prepare(files);
    if (opts.form) {
      if (prepared.length !== 1) throw new BadRequestException('Formda tek belge okunur.');
      if (prepared[0].error) throw new BadRequestException(prepared[0].error);
    }
    const created = await this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId, CONVERTERS);
      const actor = await actorName(tx, access);
      const batch = await tx.invoiceReadBatch.create({
        data: {
          accountId: access.accountId,
          businessId,
          fromForm: !!opts.form,
          name: (name?.trim() || (opts.form ? prepared[0].fileName : null) || `${prepared.length} belge · ${new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' }).format(new Date())}`).slice(0, 120),
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      const items = await this.addItems(tx, access, batch, prepared, 0, opts.model ?? null);
      await audit(tx, access, { action: 'invoice_read.batch_created', entityType: 'INVOICE_READ_BATCH', entityId: batch.id, meta: { files: prepared.length, rejected: prepared.filter((p) => p.error).length } });
      return { batch, items };
    });
    for (const it of created.items) if (it.key) await this.storage.save(it.key, it.buffer);
    this.kick(access, created.batch.id);
    return this.detail(access, created.batch.id);
  }

  /** Var olan partiye belge ekler; parti toplamda `MAX_BATCH_ITEMS` belge tutar. */
  async addFiles(access: Access, id: string, files: BatchFile[] | undefined, model?: string | null) {
    requireAny(access, CONVERTERS);
    const prepared = await this.prepare(files);
    await this.db.run(access, async (tx) => {
      // Aynı anda gelen iki ekleme sınırı aşmasın ve aynı sırayı almasın.
      await tx.$executeRaw`SELECT id FROM invoice_read_batches WHERE id = ${id}::uuid FOR UPDATE`;
      const batch = await this.batchRow(tx, access, id, CONVERTERS);
      const { _count, _max } = await tx.invoiceReadItem.aggregate({ where: { batchId: id }, _count: { _all: true }, _max: { position: true } });
      if (_count._all + prepared.length > MAX_BATCH_ITEMS) throw new BadRequestException(tmsg('Bir partide en çok {max} belge okunur.', { max: MAX_BATCH_ITEMS }));
      // Kendiliğinden verilen ad belge sayısını taşır; elle yazılan ad değişmez.
      const name = batch.name.replace(/^\d+ belge · /, `${_count._all + prepared.length} belge · `);
      await tx.invoiceReadBatch.update({ where: { id }, data: { name, readNotifiedAt: null } });
      const added = await this.addItems(tx, access, batch, prepared, (_max.position ?? -1) + 1, model ?? null);
      await audit(tx, access, { action: 'invoice_read.files_added', entityType: 'INVOICE_READ_BATCH', entityId: id, meta: { files: prepared.length, rejected: prepared.filter((p) => p.error).length } });
      // Parti okunuyor olabilir: belge görünür olduğunda dosyası yerinde olmalı.
      for (const it of added) if (it.key) await this.storage.save(it.key, it.buffer);
    });
    this.kick(access, id);
    return this.detail(access, id);
  }

  /**
   * Sıradaki belgeleri okumadan atlar; o an okunan belge tamamlanır. Yeniden
   * okunmak için sıraya girmiş belge eski sonucuyla kalır.
   */
  async stop(access: Access, id: string) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      await this.batchRow(tx, access, id, CONVERTERS);
      const queued = { batchId: id, status: 'QUEUED' };
      const kept = await tx.invoiceReadItem.updateMany({ where: { ...queued, readAt: { not: null } }, data: { status: 'READ' } });
      const { count } = await tx.invoiceReadItem.updateMany({ where: queued, data: { status: 'DISMISSED' } });
      if (count + kept.count) await audit(tx, access, { action: 'invoice_read.stopped', entityType: 'INVOICE_READ_BATCH', entityId: id, meta: { files: count + kept.count } });
    });
    return this.detail(access, id);
  }

  /** Okunmadan atlanan belgeleri yeniden sıraya alır; model verilirse kalanlar onunla okunur. */
  async resumeStopped(access: Access, id: string, model?: string | null) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      await this.batchRow(tx, access, id, CONVERTERS);
      const { count } = await tx.invoiceReadItem.updateMany({ where: { batchId: id, ...UNREAD }, data: { status: 'QUEUED', ...(model !== undefined ? { readModel: model } : {}) } });
      if (!count) return;
      await tx.invoiceReadBatch.update({ where: { id }, data: { readNotifiedAt: null } });
      await audit(tx, access, { action: 'invoice_read.resumed', entityType: 'INVOICE_READ_BATCH', entityId: id, meta: { files: count } });
    });
    return this.detail(access, id);
  }

  /** Partinin kuyruğunu arka planda yürütür (zaten yürüyorsa dokunmaz). */
  kick(access: Access, batchId: string) {
    if (this.running.has(batchId)) return;
    this.running.add(batchId);
    void this.drain(access, batchId)
      .catch((e) => this.logger.warn(`Okuma partisi ${batchId} yarıda kaldı: ${(e as Error).message}`))
      .finally(() => this.running.delete(batchId));
  }

  /** Testler ve yeniden okuma için: kuyruk bitene kadar bekler. */
  async drain(access: Access, batchId: string): Promise<number> {
    let done = 0;
    for (;;) {
      const next = await this.db.run(access, async (tx) => {
        const item = await tx.invoiceReadItem.findFirst({ where: { batchId, status: 'QUEUED' }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
        if (!item) return null;
        const claimed = await tx.invoiceReadItem.updateMany({ where: { id: item.id, status: 'QUEUED' }, data: { status: 'READING', attempts: { increment: 1 }, error: null } });
        return claimed.count ? item : undefined;
      });
      if (next === null) {
        // Bildirim yazılamazsa okuma bozulmuş sayılmaz; zamanlayıcı yeniden dener.
        const tell = () => this.announce(access.accountId, batchId).catch((e) => this.logger.warn(`Okuma partisi ${batchId} bildirilemedi: ${(e as Error).message}`));
        const batch = await this.db.run(access, (tx) => tx.invoiceReadBatch.findUnique({ where: { id: batchId }, select: { fromForm: true } }));
        // Form açıksa sonucu kendisi alır (`seen`); almazsa kişi sayfadan çıkmıştır.
        if (batch?.fromForm) setTimeout(() => void tell(), this.formNoticeDelayMs).unref();
        else await tell();
        // Yeniden okuma ikinci bildirim göndermez; okutan kişinin açık ekranı yine tazelenir.
        if (done) this.notifications.signal('FINANCE', [access.membershipId]);
        return done;
      }
      if (next === undefined) continue;
      await this.readOne(access, next);
      done += 1;
    }
  }

  /**
   * Partide okunacak belge kalmadıysa başlatan kişiye okunan, okunamayan, onay
   * bekleyen ve atlanan sayısını, kredi bittiyse onu da bir kez bildirir. Partiyi işaretleyen tek sunucu gönderir;
   * yeniden okuma işareti kaldırmaz.
   */
  private async announce(accountId: string, batchId: string): Promise<boolean> {
    return this.db.run({ accountId }, async (tx) => {
      if (await tx.invoiceReadItem.count({ where: { batchId, status: { in: ['QUEUED', 'READING'] } } })) return false;
      const { count } = await tx.invoiceReadBatch.updateMany({ where: { id: batchId, readNotifiedAt: null }, data: { readNotifiedAt: new Date() } });
      if (!count) return false;
      const batch = await tx.invoiceReadBatch.findUniqueOrThrow({ where: { id: batchId } });
      const items = await tx.invoiceReadItem.findMany({ where: { batchId }, select: { id: true, status: true, error: true } });
      const having = (...s: ReadItemStatus[]) => items.filter((i) => s.includes(i.status as ReadItemStatus)).length;
      const read = having('READ', 'CONFIRMED');
      const failed = having('FAILED');
      const waiting = having('READ');
      const dismissed = having('DISMISSED');
      const outOfCredits = items.some((i) => i.status === 'FAILED' && (i.error === CREDITS_OUT || i.error === MONTHLY_CREDITS_OUT));
      const starter = (await memberAccesses(tx, accountId, true)).find((a) => a.membershipId === batch.createdById);
      if (starter && (await coversAnyBranch(tx, starter, batch.businessId, EINVOICE_READERS))) {
        if (batch.fromForm && items.length === 1) {
          // Atlanan ya da kaydedilen belge için söylenecek bir şey kalmadı.
          if (!read && !failed) return true;
          if (having('CONFIRMED')) return true;
          await this.notifications.notifyLocalized(tx, accountId, {
            kind: 'FINANCE_INVOICE_BATCH_READ',
            title: (lang) => (failed ? t(lang, 'Fatura okunamadı: {ad}', { ad: batch.name }) : t(lang, 'Fatura okundu: {ad}', { ad: batch.name })),
            body: (lang) => (outOfCredits ? t(lang, 'Yapay zekâ krediniz bittiği için okuma tamamlanamadı.') : failed ? t(lang, 'Belgeyi açıp yeniden okutabilir ya da kalemleri elle girebilirsiniz.') : t(lang, 'Kalemler forma dolmaya hazır; kontrol edip kaydedin.')),
            link: `/panel/finans/faturalar/yeni?tur=alis&okunan=${items[0].id}`,
            recipients: [starter.membershipId],
          });
          return true;
        }
        await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'FINANCE_INVOICE_BATCH_READ',
          title: (lang) => t(lang, 'Toplu fatura okuma bitti: {ad}', { ad: batch.name }),
          body: (lang) =>
            [
              failed ? t(lang, '{okunan} belge okundu, {okunamayan} belge okunamadı.', { okunan: read, okunamayan: failed }) : t(lang, '{okunan} belge okundu.', { okunan: read }),
              waiting ? t(lang, '{bekleyen} belge onayınızı bekliyor.', { bekleyen: waiting }) : '',
              dismissed ? t(lang, '{atlanan} belge atlandı.', { atlanan: dismissed }) : '',
              outOfCredits ? t(lang, 'Yapay zekâ krediniz bittiği için okuma tamamlanamadı.') : '',
            ].filter(Boolean).join(' '),
          link: `/panel/finans/toplu-fatura-okuma?parti=${batchId}`,
          recipients: [starter.membershipId],
        });
      }
      return true;
    });
  }

  /**
   * Sunucu okurken kapandıysa yarım kalan partileri başlatan kişinin yetkisiyle
   * tamamlar ve bildirimi gitmemiş bitmiş partileri bildirir. Son beş dakikada
   * hareket gören partiye dokunmaz. Tamamlanan parti sayısını döner.
   */
  async resumeUnfinished(now = new Date()): Promise<number> {
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    const stale = new Date(now.getTime() - STALE_READING_MS);
    let finished = 0;
    for (const { id: accountId } of accounts) {
      try {
        const batches = await this.db.run({ accountId }, async (tx) => {
          const rows = await tx.invoiceReadBatch.findMany({
            where: { readNotifiedAt: null, createdAt: { gte: new Date(now.getTime() - RESUME_WINDOW_MS), lt: stale }, items: { none: { status: { in: ['QUEUED', 'READING'] }, updatedAt: { gte: stale } } } },
            select: { id: true, createdById: true },
            orderBy: { createdAt: 'asc' },
            take: 20,
          });
          return rows.length && (await financeRuns(tx, accountId, now)) ? rows : [];
        });
        for (const b of batches) if (await this.resume(accountId, b, stale)) finished += 1;
      } catch (e) {
        this.logger.error(`Yarım kalan okuma sürdürülemedi (${accountId}): ${(e as Error).message}`);
      }
    }
    return finished;
  }

  private async resume(accountId: string, batch: { id: string; createdById: string | null }, stale: Date): Promise<boolean> {
    const { left, userId } = await this.db.run({ accountId }, async (tx) => {
      const stuck = { batchId: batch.id, updatedAt: { lt: stale } };
      await tx.invoiceReadItem.updateMany({ where: { ...stuck, status: 'READING', attempts: { gte: MAX_AUTO_ATTEMPTS } }, data: { status: 'FAILED', error: READ_FAILED } });
      await tx.invoiceReadItem.updateMany({ where: { ...stuck, status: 'READING' }, data: { status: 'QUEUED' } });
      const starter = batch.createdById ? await tx.membership.findFirst({ where: { id: batch.createdById, status: 'ACTIVE' }, select: { userId: true } }) : null;
      return { left: await tx.invoiceReadItem.count({ where: { batchId: batch.id, status: { in: ['QUEUED', 'READING'] } } }), userId: starter?.userId };
    });
    if (!left) return this.announce(accountId, batch.id);
    if (!userId || this.running.has(batch.id)) return false;
    const loaded = await this.accesses.load(userId, accountId);
    // Yetkisi kalkan kişinin adına okuma yapılmaz; belge sırada kalır, partiyi açan yetkili sürdürür.
    if (!loaded.ok || !loaded.access.has('INVOICE_CREATE')) return false;
    this.running.add(batch.id);
    try {
      return (await this.drain(loaded.access, batch.id)) > 0;
    } finally {
      this.running.delete(batch.id);
    }
  }

  private async readOne(access: Access, item: ItemRow) {
    try {
      const buffer = item.xml !== null ? Buffer.from(item.xml, 'utf8') : await this.storage.read(item.storageKey as string);
      const out = (await this.einvoice.readDocument(access, item.businessId, { buffer, size: buffer.length, originalname: item.fileName, mimetype: item.mimeType }, item.readModel ?? undefined)) as {
        via: 'XML' | 'READER' | 'TEXT';
        draft: InvoiceDraft;
      };
      const draft = out.draft;
      await this.db.run(access, async (tx) => {
        await tx.invoiceReadItem.update({
          where: { id: item.id },
          data: {
            status: 'READ',
            via: out.via,
            draft: draft as unknown as Prisma.InputJsonValue,
            supplierName: draft.supplierName,
            supplierTaxId: normalizeTaxId(draft.supplierTaxId),
            documentNo: draft.documentNo,
            documentDate: draft.documentDate && DAY_RE.test(draft.documentDate) ? new Date(`${draft.documentDate}T00:00:00.000Z`) : null,
            draftTotal: totalOf(draft),
            readAt: new Date(),
            readByName: await actorName(tx, access),
            error: null,
          },
        });
      });
    } catch (e) {
      await this.db.run(access, (tx) => tx.invoiceReadItem.update({ where: { id: item.id }, data: { status: 'FAILED', error: errorText(e) } }));
    }
  }

  // -------------------------------------------------------------------------
  // Görünümler
  // -------------------------------------------------------------------------

  list(access: Access, businessId: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId, EINVOICE_READERS);
      const batches = await tx.invoiceReadBatch.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 50 });
      const groups = batches.length
        ? await tx.invoiceReadItem.groupBy({ by: ['batchId', 'status'], where: { batchId: { in: batches.map((b) => b.id) } }, _count: { _all: true } })
        : [];
      return {
        maxFiles: MAX_BATCH_ITEMS,
        filesPerRequest: MAX_BATCH_FILES,
        items: batches.map((b) => {
          const counts: Record<ReadItemStatus, number> = { QUEUED: 0, READING: 0, READ: 0, FAILED: 0, CONFIRMED: 0, DISMISSED: 0 };
          for (const g of groups) if (g.batchId === b.id) counts[g.status as ReadItemStatus] = g._count._all;
          return { id: b.id, name: b.name, createdAt: b.createdAt, createdByName: b.createdByName, counts, total: Object.values(counts).reduce((a, n) => a + n, 0) };
        }),
      };
    });
  }

  /** Olası mükerrer: aynı dosya başka bir belgede ya da aynı tedarikçi + belge no'lu fatura. */
  private async duplicates(tx: Tx, items: ItemRow[]) {
    const out = new Map<string, string>();
    if (!items.length) return out;
    const businessId = items[0].businessId;
    const same = await tx.invoiceReadItem.findMany({
      where: { businessId, fileHash: { in: [...new Set(items.map((i) => i.fileHash))] }, status: { not: 'DISMISSED' } },
      select: { id: true, fileHash: true, createdAt: true, batchId: true, fileName: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const it of items) {
      const first = same.find((s) => s.fileHash === it.fileHash);
      if (first && first.id !== it.id && it.status !== 'DISMISSED') out.set(it.id, `Aynı dosya daha önce yüklendi (${first.fileName}).`);
    }
    const numbered = items.filter((i) => i.documentNo && i.supplierTaxId && !out.has(i.id) && i.status !== 'CONFIRMED');
    if (numbered.length) {
      const invoices = await tx.ledgerInvoice.findMany({
        where: { businessId, kind: 'PURCHASE', deletedAt: null, documentNo: { in: numbered.map((i) => i.documentNo as string) }, party: { taxId: { in: numbered.map((i) => i.supplierTaxId as string) } } },
        select: { documentNo: true, status: true, party: { select: { taxId: true } } },
      });
      for (const it of numbered) {
        const hit = invoices.find((v) => v.documentNo === it.documentNo && v.party?.taxId === it.supplierTaxId);
        if (hit) out.set(it.id, `${it.documentNo} numaralı alış faturası bu tedarikçiden zaten kayıtlı.`);
      }
    }
    return out;
  }

  private async currencyOf(tx: Tx, businessId: string): Promise<string> {
    return (await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } })).currency;
  }

  private view(i: ItemRow, dup: string | undefined, businessCurrency: string) {
    const draft = i.draft as unknown as InvoiceDraft | null;
    const gap = draft && i.draftTotal !== null ? totalGap(draft, i.draftTotal) : null;
    return {
      id: i.id,
      position: i.position,
      fileName: i.fileName,
      mimeType: i.mimeType,
      sizeBytes: i.sizeBytes,
      hasFile: !!i.storageKey || i.xml !== null,
      status: i.status as ReadItemStatus,
      statusLabel: labelText(READ_ITEM_STATUS_LABEL[i.status as ReadItemStatus]),
      attempts: i.attempts,
      error: i.error,
      via: i.via,
      supplierName: i.supplierName,
      supplierTaxId: i.supplierTaxId,
      documentNo: i.documentNo,
      documentDate: ymd(i.documentDate),
      lineCount: draft?.lines.length ?? 0,
      draftTotal: i.draftTotal,
      expectedTotal: draft?.expectedTotal ?? null,
      /** Belgedeki toplam − okunan kalemlerin toplamı (kuruş). */
      totalGap: gap,
      duplicate: dup ?? null,
      /** Belgenin para birimi (bilinmiyorsa null) ve işletmeninkinden farklı mı: farklıysa aktarırken kur ya da onay istenir. */
      currency: draft?.currency ?? null,
      currencyMismatch: currencyDiffers(draft?.currency, businessCurrency),
      suggestedRate: rateHint(draft?.exchangeRate, businessCurrency),
      /** Güvenle okunamayan alanlar (form işaretler). */
      uncertainFields: draft?.uncertainFields ?? [],
      invoiceId: i.invoiceId,
      /** Belgeye özel depo seçildiyse (boş seçim "stoğa işleme" demektir); seçilmediyse partinin varsayılanı geçer. */
      warehouseSet: i.warehouseSet,
      warehouseId: i.warehouseId,
      confirmedAt: i.confirmedAt,
      confirmedByName: i.confirmedByName,
      readAt: i.readAt,
    };
  }

  async detail(access: Access, id: string) {
    requireAny(access, EINVOICE_READERS);
    const out = await this.db.run(access, async (tx) => {
      const batch = await this.batchRow(tx, access, id, EINVOICE_READERS);
      // Sunucu yeniden başladıysa yarım kalan okuma sıraya döner.
      await tx.invoiceReadItem.updateMany({ where: { batchId: id, status: 'READING', updatedAt: { lt: new Date(Date.now() - STALE_READING_MS) } }, data: { status: 'QUEUED' } });
      const items = await tx.invoiceReadItem.findMany({ where: { batchId: id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], });
      const dups = await this.duplicates(tx, items as ItemRow[]);
      const currency = await this.currencyOf(tx, batch.businessId);
      const counts: Record<ReadItemStatus, number> = { QUEUED: 0, READING: 0, READ: 0, FAILED: 0, CONFIRMED: 0, DISMISSED: 0 };
      for (const i of items) counts[i.status as ReadItemStatus] += 1;
      return {
        id: batch.id,
        businessId: batch.businessId,
        name: batch.name,
        createdAt: batch.createdAt,
        createdByName: batch.createdByName,
        defaultWarehouseId: batch.defaultWarehouseId,
        counts,
        busy: counts.QUEUED + counts.READING > 0,
        /** Okunmadan atlanan belge sayısı ("Kalanları oku"). Alan yoksa sunucu durdurmayı bilmez. */
        stopped: items.filter((i) => i.status === UNREAD.status && !i.readAt && i.error === null).length,
        items: (items as ItemRow[]).map((i) => this.view(i, dups.get(i.id), currency)),
      };
    });
    if (out.counts.QUEUED && access.has('INVOICE_CREATE')) this.kick(access, id);
    return out;
  }

  /** Okunan belgenin taslağı, tedarikçi kartı ve kalem eşleşmeleri. */
  async item(access: Access, id: string, partyId?: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, EINVOICE_READERS);
      const dups = await this.duplicates(tx, [i]);
      const draft = i.draft as unknown as InvoiceDraft | null;
      const stockOn = access.moduleEnabled('STOCK');
      // Vergi numarası okunamadıysa seçilen ya da adı birebir tutan cari kart öğrenilmiş eşleşmeleri getirir.
      const chosen = partyId ? await tx.ledgerParty.findFirst({ where: { id: partyId, businessId: i.businessId, isSupplier: true }, select: { id: true, name: true } }) : null;
      if (partyId && !chosen) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
      const byName = !chosen && !i.supplierTaxId && i.supplierName ? await supplierByName(tx, i.businessId, i.supplierName) : null;
      const resolved: ResolvedLine[] | null =
        draft && stockOn ? await resolveLines(tx, i.businessId, { taxId: i.supplierTaxId, partyId: (chosen ?? byName)?.id }, draft.lines.map((l) => ({ name: l.productName, barcode: l.barcode ?? null, code: l.sellerCode ?? null }))) : null;
      const party = i.supplierTaxId
        ? await tx.ledgerParty.findFirst({ where: { businessId: i.businessId, taxId: i.supplierTaxId }, select: { id: true, name: true, isSupplier: true, archivedAt: true } })
        : null;
      return {
        ...this.view(i, dups.get(i.id), await this.currencyOf(tx, i.businessId)),
        stockEnabled: stockOn,
        warnings: (draft?.warnings ?? []).map((w) => translateText(currentLanguage(), w)),
        dueDate: draft?.dueDate ?? null,
        isReturn: draft?.isReturn ?? false,
        supplier: party ? { id: party.id, name: party.name, isSupplier: party.isSupplier, archived: !!party.archivedAt } : null,
        /** Vergi numarası yokken adı birebir tutan tedarikçi kartı: ekran seçili önerir, aktarırken `partyId` gönderilir. */
        suggestedSupplier: byName,
        lines: (draft?.lines ?? []).map((l, idx) => ({
          index: idx,
          productName: l.productName,
          quantity: l.quantity,
          unit: l.unit,
          unitPrice: l.unitPrice,
          vatRate: l.vatRate,
          vatIncluded: l.vatIncluded,
          withholdingCode: l.withholdingCode ?? null,
          withholdingRate: l.withholdingRate ?? null,
          exemptionCode: l.exemptionCode ?? null,
          discount: l.discount,
          barcode: l.barcode ?? null,
          sellerCode: l.sellerCode ?? null,
          match: resolved?.[idx]?.match ?? null,
          suggestion: resolved?.[idx]?.suggestion ?? null,
        })),
      };
    });
  }

  /**
   * Formun beklediği sonuç: tek belge okumanın (`EInvoiceService.readDocument`)
   * yanıtıyla aynı alanlar, artı belgenin durumu.
   */
  async formItem(access: Access, id: string) {
    requireAny(access, CONVERTERS);
    const out = await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      const currency = await this.currencyOf(tx, i.businessId);
      const draft = i.draft as unknown as InvoiceDraft | null;
      const party = i.supplierTaxId ? await tx.ledgerParty.findFirst({ where: { businessId: i.businessId, taxId: i.supplierTaxId, isSupplier: true, archivedAt: null }, select: { id: true, name: true } }) : null;
      const lang = currentLanguage();
      const dup = (await this.duplicates(tx, [i])).get(i.id);
      return {
        batchId: i.batchId,
        id: i.id,
        businessId: i.businessId,
        fileName: i.fileName,
        mimeType: i.mimeType,
        hasFile: !!i.storageKey,
        status: i.status as ReadItemStatus,
        error: i.error ? translateText(lang, i.error) : null,
        ...(i.error === CREDITS_OUT || i.error === MONTHLY_CREDITS_OUT ? { code: 'AI_CREDITS_EXHAUSTED' } : {}),
        invoiceId: i.invoiceId,
        duplicate: dup ? translateText(lang, dup) : null,
        model: i.readModel,
        result: i.status === 'READ' && draft
          ? { via: i.via, draft: { ...draft, warnings: draft.warnings.map((w) => translateText(lang, w)) }, party, businessCurrency: currency, currencyMismatch: currencyDiffers(draft.currency, currency), suggestedRate: rateHint(draft.exchangeRate, currency) }
          : null,
      };
    });
    if (out.status === 'QUEUED') this.kick(access, out.batchId);
    return out;
  }

  /** Form sonucu aldı: ayrıca bildirim gönderilmez. */
  async formSeen(access: Access, id: string) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.status === 'QUEUED' || i.status === 'READING') return;
      await tx.invoiceReadBatch.updateMany({ where: { id: i.batchId, fromForm: true, readNotifiedAt: null }, data: { readNotifiedAt: new Date() } });
    });
    return { ok: true };
  }

  /** Kişinin formdan okutup henüz faturaya kaydetmediği belgeler (en yenisi önce). */
  async formPending(access: Access, businessId: string) {
    requireAny(access, CONVERTERS);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId, CONVERTERS);
      const rows = await tx.invoiceReadItem.findMany({
        where: { businessId, status: { in: ['QUEUED', 'READING', 'READ', 'FAILED'] }, createdAt: { gte: new Date(Date.now() - FORM_PENDING_MS) }, batch: { fromForm: true, createdById: access.membershipId } },
        select: { id: true, fileName: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      return { items: rows };
    });
  }

  /** Formdan kaydedilen faturayı okunan belgeye bağlar; belge "onay bekliyor" görünmez, ikinci kez aktarılmaz. */
  async linkInvoice(access: Access, id: string, invoiceId: string) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.invoiceId === invoiceId) return;
      if (i.status === 'CONFIRMED') throw new ConflictException('Bu belge zaten bir faturaya aktarıldı.');
      const invoice = await tx.ledgerInvoice.findUnique({ where: { id: invoiceId }, select: { businessId: true, branchId: true, kind: true, deletedAt: true, documentNo: true, grandTotal: true } });
      if (!invoice || invoice.deletedAt || invoice.businessId !== i.businessId || invoice.kind !== 'PURCHASE') throw new BadRequestException('Fatura bu belgeye bağlanamaz.');
      await coveredBranch(tx, access, invoice.branchId, CONVERTERS);
      const { count } = await tx.invoiceReadItem.updateMany({ where: { id, status: { notIn: ['CONFIRMED', 'QUEUED', 'READING'] } }, data: { status: 'CONFIRMED', invoiceId, confirmedAt: new Date(), confirmedByName: await actorName(tx, access) } });
      if (!count) throw new ConflictException('Belge zaten okuma sırasında.');
      await audit(tx, access, { action: 'invoice_read.item_confirmed', entityType: 'INVOICE_READ_ITEM', entityId: id, meta: { fileName: i.fileName, documentNo: invoice.documentNo, grandTotal: invoice.grandTotal } });
    });
    return { ok: true };
  }

  async file(access: Access, id: string): Promise<{ data: Buffer; mime: string; name: string }> {
    requireAny(access, EINVOICE_READERS);
    const i = await this.db.run(access, (tx) => this.itemRow(tx, access, id, EINVOICE_READERS));
    if (i.xml !== null) return { data: Buffer.from(i.xml, 'utf8'), mime: i.mimeType.startsWith('text/') ? `${i.mimeType}; charset=utf-8` : 'application/xml', name: i.fileName };
    if (!i.storageKey) throw new NotFoundException('Belgenin dosyası yok.');
    return { data: await this.storage.read(i.storageKey), mime: i.mimeType, name: i.fileName };
  }

  // -------------------------------------------------------------------------
  // Sıra, yeniden okuma, atlama
  // -------------------------------------------------------------------------

  async reorder(access: Access, id: string, itemIds: string[]) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      await this.batchRow(tx, access, id, CONVERTERS);
      const items = await tx.invoiceReadItem.findMany({ where: { batchId: id }, select: { id: true }, orderBy: { position: 'asc' } });
      const known = new Set(items.map((i) => i.id));
      if (itemIds.length !== items.length || new Set(itemIds).size !== itemIds.length || itemIds.some((x) => !known.has(x))) {
        throw new BadRequestException('Sıra partideki bütün belgeleri bir kez içermeli.');
      }
      for (const [position, itemId] of itemIds.entries()) await tx.invoiceReadItem.update({ where: { id: itemId }, data: { position } });
      await audit(tx, access, { action: 'invoice_read.batch_reordered', entityType: 'INVOICE_READ_BATCH', entityId: id, meta: { items: itemIds.length } });
    });
    return this.detail(access, id);
  }

  async reread(access: Access, id: string, model?: string | null) {
    requireAny(access, CONVERTERS);
    const batchId = await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.status === 'CONFIRMED') throw new ConflictException('Faturaya aktarılan belge yeniden okunmaz.');
      if (i.status === 'QUEUED' || i.status === 'READING') throw new ConflictException('Belge zaten okuma sırasında.');
      if (!i.storageKey && i.xml === null) throw new ConflictException('Bu dosya okunabilen bir türde değil; yeniden okunamaz.');
      await tx.invoiceReadItem.update({ where: { id }, data: { status: 'QUEUED', error: null, ...(model !== undefined ? { readModel: model } : {}) } });
      // Formdan okunan belge yeniden okunurken de sayfadan çıkılabilir; sonuç yine bildirilir.
      await tx.invoiceReadBatch.updateMany({ where: { id: i.batchId, fromForm: true }, data: { readNotifiedAt: null } });
      await audit(tx, access, { action: 'invoice_read.item_reread', entityType: 'INVOICE_READ_ITEM', entityId: id, meta: { fileName: i.fileName, attempts: i.attempts } });
      return i.batchId;
    });
    this.kick(access, batchId);
    return this.detail(access, batchId);
  }

  async dismiss(access: Access, id: string, dismissed: boolean) {
    requireAny(access, CONVERTERS);
    const batchId = await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.status === 'CONFIRMED') throw new ConflictException('Faturaya aktarılan belge atlanamaz.');
      if (dismissed) {
        if (i.status === 'QUEUED' || i.status === 'READING') throw new ConflictException('Okunmakta olan belge atlanamaz.');
        await tx.invoiceReadItem.update({ where: { id }, data: { status: 'DISMISSED' } });
      } else {
        if (i.status !== 'DISMISSED') throw new ConflictException('Belge atlanmış değil.');
        const unread = !i.readAt && i.error === null;
        await tx.invoiceReadItem.update({ where: { id }, data: { status: i.draft ? 'READ' : unread ? 'QUEUED' : 'FAILED' } });
      }
      await audit(tx, access, { action: 'invoice_read.item_dismissed', entityType: 'INVOICE_READ_ITEM', entityId: id, meta: { fileName: i.fileName, dismissed } });
      return i.batchId;
    });
    return this.detail(access, batchId);
  }

  /** Depo bu işletmenin, arşivde olmayan bir deposu mu. */
  private async checkWarehouse(tx: Tx, businessId: string, warehouseId: string | null, branchId?: string) {
    if (!warehouseId) return null;
    const w = await tx.stockWarehouse.findUnique({ where: { id: warehouseId }, select: { businessId: true, branchId: true, archivedAt: true, name: true } });
    if (!w || w.businessId !== businessId) throw new BadRequestException('Depo bu işletmeye ait değil.');
    if (branchId && w.branchId !== branchId) throw new BadRequestException('Depo belgenin şubesine ait değil. Belgenin şubesindeki bir depoyu seçin.');
    if (w.archivedAt) throw new BadRequestException(tmsg('{name} deposu arşivde.', { name: w.name }));
    return w.name;
  }

  /** Partinin varsayılan stoğa giriş deposu (boş: stoğa işleme). */
  async setBatchWarehouse(access: Access, batchId: string, warehouseId: string | null) {
    requireAny(access, CONVERTERS);
    await this.db.run(access, async (tx) => {
      const b = await this.batchRow(tx, access, batchId, CONVERTERS);
      const name = await this.checkWarehouse(tx, b.businessId, warehouseId);
      await tx.invoiceReadBatch.update({ where: { id: batchId }, data: { defaultWarehouseId: warehouseId } });
      await audit(tx, access, { action: 'invoice_read.warehouse_changed', entityType: 'INVOICE_READ_BATCH', entityId: batchId, meta: { warehouse: name } });
    });
    return this.detail(access, batchId);
  }

  /** Belgeye özel depo; `inherit` partinin varsayılanına döndürür. */
  async setItemWarehouse(access: Access, id: string, warehouseId: string | null, inherit: boolean) {
    requireAny(access, CONVERTERS);
    const batchId = await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.status === 'CONFIRMED') throw new ConflictException('Faturaya aktarılan belgenin deposu buradan değişmez; faturadan değiştirin.');
      const name = inherit ? null : await this.checkWarehouse(tx, i.businessId, warehouseId);
      await tx.invoiceReadItem.update({ where: { id }, data: { warehouseId: inherit ? null : warehouseId, warehouseSet: !inherit } });
      await audit(tx, access, { action: 'invoice_read.warehouse_changed', entityType: 'INVOICE_READ_ITEM', entityId: id, meta: { fileName: i.fileName, warehouse: name, inherit } });
      return i.batchId;
    });
    return this.detail(access, batchId);
  }

  // -------------------------------------------------------------------------
  // Eşleşme onayı → taslak alış faturası
  // -------------------------------------------------------------------------

  /**
   * Belgeyi onaylar: tedarikçi (VKN'den bulunan, seçilen ya da açılan kart) ve
   * kalem eşleşmeleriyle taslak alış faturası açar. Fatura onaylanınca stoğa
   * ve bakiyeye işler; eşleşmeler o zaman öğrenilir (mevcut kural).
   */
  async confirm(access: Access, id: string, dto: ConfirmInput) {
    requireAny(access, CONVERTERS);
    const r = await this.confirmOne(access, id, dto);
    return { invoiceId: r.invoiceId, batch: await this.detail(access, r.batchId) };
  }

  private async confirmOne(access: Access, id: string, dto: ConfirmInput): Promise<{ invoiceId: string; batchId: string }> {
    const prep = await this.db.run(access, async (tx) => {
      const i = await this.itemRow(tx, access, id, CONVERTERS);
      if (i.status === 'CONFIRMED') throw new ConflictException({ statusCode: 409, code: 'ALREADY_CONFIRMED', message: 'Bu belge zaten faturaya aktarıldı.', invoiceId: i.invoiceId });
      if (i.status !== 'READ') throw new ConflictException('Yalnız okunmuş ve onay bekleyen belge aktarılır.');
      const read = i.draft as unknown as InvoiceDraft;
      const draft = convertDraft(read, documentRate(read.currency, await this.currencyOf(tx, i.businessId), dto, read.exchangeRate ?? null));
      const branch = await coveredBranch(tx, access, dto.branchId, CONVERTERS, { active: true });
      if (branch.businessId !== i.businessId) throw new BadRequestException('Şube bu belgenin işletmesinde değil.');
      const documentNo = (dto.documentNo ?? draft.documentNo ?? '').trim();
      const documentDate = dto.documentDate ?? draft.documentDate;
      if (!documentDate || !DAY_RE.test(documentDate)) throw new BadRequestException({ statusCode: 400, code: 'DATE_REQUIRED', message: 'Belgede fatura tarihi okunamadı; tarihi yazın.' });
      let partyId: string | null = null;
      if (dto.partyId) {
        const p = await tx.ledgerParty.findUnique({ where: { id: dto.partyId }, select: { businessId: true, isSupplier: true, archivedAt: true } });
        if (!p || p.businessId !== i.businessId) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
        if (!p.isSupplier) throw new BadRequestException('Seçilen kart tedarikçi değil.');
        if (p.archivedAt) throw new BadRequestException('Seçilen tedarikçi arşivde.');
        partyId = dto.partyId;
      } else if (i.supplierTaxId) {
        const p = await tx.ledgerParty.findFirst({ where: { businessId: i.businessId, taxId: i.supplierTaxId }, select: { id: true, isSupplier: true, archivedAt: true, name: true } });
        if (p && (!p.isSupplier || p.archivedAt)) throw new ConflictException((p.archivedAt ? tmsg('{taxId} vergi numaralı {name} kartı arşivde; kartı düzeltin ya da başka bir tedarikçi seçin.', { taxId: i.supplierTaxId, name: p.name }) : tmsg('{taxId} vergi numaralı {name} kartı tedarikçi olarak işaretli değil; kartı düzeltin ya da başka bir tedarikçi seçin.', { taxId: i.supplierTaxId, name: p.name })));
        if (p) partyId = p.id;
        else if (!dto.createParty) throw new ConflictException({ statusCode: 409, code: 'SUPPLIER_NOT_FOUND', message: tmsg('{taxId} vergi numaralı tedarikçi kartı yok. Kartı açarak aktarın ya da bir tedarikçi seçin.', { taxId: i.supplierTaxId }) });
      } else if (!dto.createParty || !i.supplierName) {
        throw new ConflictException({ statusCode: 409, code: 'SUPPLIER_REQUIRED', message: 'Belgede tedarikçinin vergi numarası okunamadı; bir tedarikçi seçin.' });
      }
      const stockOn = access.moduleEnabled('STOCK');
      const resolved: ResolvedLine[] = stockOn
        ? await resolveLines(tx, i.businessId, { taxId: i.supplierTaxId, partyId }, draft.lines.map((l) => ({ name: l.productName, barcode: l.barcode ?? null, code: l.sellerCode ?? null })))
        : draft.lines.map(() => ({ match: null, suggestion: null }));
      // Aynı anda iki kişi onaylamasın: belge önce ayrılır, fatura yazılamazsa geri bırakılır.
      const claimed = await tx.invoiceReadItem.updateMany({ where: { id, status: 'READ' }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
      if (!claimed.count) throw new ConflictException('Bu belge az önce aktarıldı.');
      // Depo: istekte verilen > belgeye özel > partinin varsayılanı.
      let warehouseId: string | null = null;
      if (stockOn) {
        if (dto.stockWarehouseId !== undefined) warehouseId = dto.stockWarehouseId;
        else if (i.warehouseSet) warehouseId = i.warehouseId;
        else warehouseId = (await tx.invoiceReadBatch.findUnique({ where: { id: i.batchId }, select: { defaultWarehouseId: true } }))?.defaultWarehouseId ?? null;
        await this.checkWarehouse(tx, i.businessId, warehouseId, branch.id);
      }
      return { i, draft, partyId, stockOn, resolved, documentNo, documentDate, branchName: branch.name, warehouseId };
    });
    const release = () => this.db.run(access, (tx) => tx.invoiceReadItem.updateMany({ where: { id, invoiceId: null }, data: { status: 'READ', confirmedAt: null } }));
    try {
      const { i, draft, stockOn, resolved } = prep;
      let partyId = prep.partyId;
      if (!partyId) {
        const created = await this.parties.create(access, { businessId: i.businessId, name: (i.supplierName ?? 'Tedarikçi').slice(0, 120), isSupplier: true, taxId: i.supplierTaxId } as never);
        partyId = (created as { id: string }).id;
      }
      const overrides = new Map((dto.lines ?? []).map((l) => [l.index, l]));
      const lines: InvoiceLineDto[] = draft.lines.slice(0, 200).map((l, idx) => {
        const base = { productName: l.productName.slice(0, 160), quantity: l.quantity > 0 ? l.quantity : 1, unit: (l.unit || 'Adet').slice(0, 20), unitPrice: l.unitPrice, vatRate: l.vatRate, vatIncluded: l.vatIncluded, discount: l.discount, withholdingCode: l.withholdingCode, withholdingRate: l.withholdingRate, exemptionCode: l.exemptionCode };
        if (!stockOn) return base;
        const o = overrides.get(idx);
        let r = resolved[idx];
        if (!r.match && r.suggestion && dto.acceptSuggestions) {
          r = { match: { id: '', basis: 'TEXT', productId: r.suggestion.productId, productName: r.suggestion.productName, productCode: r.suggestion.productCode, unitId: r.suggestion.unitId, unitName: r.suggestion.unitName, multiplier: 1 }, suggestion: null };
        }
        if (o) {
          if (o.stockProductId === null) r = { match: null, suggestion: null };
          else if (o.stockProductId) r = { match: { id: '', basis: 'TEXT', productId: o.stockProductId, productName: '', productCode: '', unitId: o.stockUnitId ?? '', unitName: '', multiplier: o.multiplier ?? 1 }, suggestion: null };
          else if (o.multiplier && r.match) r = { ...r, match: { ...r.match, multiplier: o.multiplier } };
        }
        const applied = applyResolved(base, r);
        if (applied.stockUnitId === '') delete applied.stockUnitId;
        return applied;
      });
      const invoiceDto = {
        branchId: dto.branchId,
        kind: 'PURCHASE',
        partyType: 'SUPPLIER',
        partyId,
        documentNo: prep.documentNo || undefined,
        documentDate: prep.documentDate,
        dueDate: draft.dueDate && DAY_RE.test(draft.dueDate) ? draft.dueDate : undefined,
        description: `Toplu okuma · ${i.fileName}`.slice(0, 300),
        isReturn: draft.isReturn,
        discount: draft.discount || undefined,
        rounding: draft.rounding || undefined,
        stockWarehouseId: stockOn ? (prep.warehouseId ?? undefined) : undefined,
        lines,
      } as unknown as CreateInvoiceDto;
      const invoice = (await this.invoices.create(access, invoiceDto)) as { id: string; grandTotal: number };
      await this.db.run(access, async (tx) => {
        await tx.invoiceReadItem.update({ where: { id }, data: { invoiceId: invoice.id, confirmedByName: await actorName(tx, access) } });
        await audit(tx, access, {
          action: 'invoice_read.item_confirmed',
          entityType: 'INVOICE_READ_ITEM',
          entityId: id,
          meta: { fileName: i.fileName, documentNo: prep.documentNo, branchName: prep.branchName, grandTotal: invoice.grandTotal, ...(dto.exchangeRate || dto.acknowledgeCurrency ? { currency: draft.currency, exchangeRate: dto.exchangeRate } : {}), matchedLines: lines.filter((l) => (l as { stockProductId?: string }).stockProductId).length, lines: lines.length },
        });
      });
      return { invoiceId: invoice.id, batchId: i.batchId };
    } catch (e) {
      await release();
      throw e;
    }
  }

  /**
   * Toplu onay: okunmuş belgelerden tedarikçisi VKN'den bulunan (ya da açılması
   * istenen), mükerrer olmayanları aktarır. Atlanan her belgenin nedeni döner.
   */
  async confirmAll(access: Access, batchId: string, dto: { branchId: string; createParties?: boolean; acceptSuggestions?: boolean; stockWarehouseId?: string | null }) {
    requireAny(access, CONVERTERS);
    const items = await this.db.run(access, async (tx) => {
      const b = await this.batchRow(tx, access, batchId, CONVERTERS);
      if (dto.stockWarehouseId !== undefined && dto.stockWarehouseId !== b.defaultWarehouseId) {
        await this.checkWarehouse(tx, b.businessId, dto.stockWarehouseId, dto.branchId);
        await tx.invoiceReadBatch.update({ where: { id: batchId }, data: { defaultWarehouseId: dto.stockWarehouseId } });
      }
      const rows = await tx.invoiceReadItem.findMany({ where: { batchId, status: 'READ' }, orderBy: { position: 'asc' } });
      const dups = await this.duplicates(tx, rows);
      return rows.map((r) => ({ id: r.id, fileName: r.fileName, duplicate: dups.get(r.id) ?? null }));
    });
    const confirmed: { id: string; fileName: string; invoiceId: string }[] = [];
    const skipped: { id: string; fileName: string; reason: string }[] = [];
    for (const it of items) {
      if (it.duplicate) {
        skipped.push({ id: it.id, fileName: it.fileName, reason: `Olası mükerrer: ${it.duplicate}` });
        continue;
      }
      try {
        const r = await this.confirmOne(access, it.id, { branchId: dto.branchId, createParty: dto.createParties === true, acceptSuggestions: dto.acceptSuggestions === true });
        confirmed.push({ id: it.id, fileName: it.fileName, invoiceId: r.invoiceId });
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() === 403) throw e;
        skipped.push({ id: it.id, fileName: it.fileName, reason: errorText(e) });
      }
    }
    return { confirmed, skipped, batch: await this.detail(access, batchId) };
  }
}
