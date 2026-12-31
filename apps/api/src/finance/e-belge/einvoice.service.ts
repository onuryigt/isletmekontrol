import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';

import { Access } from '../../access/access';
import { PermissionKey } from '../../access/permissions';
import { IMAGE_MAX_PIXELS } from '../../ai/file-question';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { memberAccesses } from '../../notifications/recipients';
import { detectDocument } from '../finance-document-storage';
import { actorName, coveredBranch, dbDate, requireAny } from '../finance-common';
import { InvoicesService } from '../invoices.service';
import { computeInvoice, normalizeTaxId } from '../ledger';
import { coversAnyBranch, openRange, dateWhere } from '../ledger-common';
import { CreateInvoiceDto, InvoiceLineDto } from '../ledger.dto';
import { applyResolved, resolveLines, ResolvedLine } from '../line-matches.service';
import { PartiesService } from '../parties.service';
import { ConvertAmountsDto, ConvertDto, EInvoicePaymentType, EInvoiceSettingsDto, IncomingQueryDto, LinkInvoiceDto, PAYMENT_TYPES, RespondDto } from './einvoice.dto';
import { EINVOICE_PROVIDERS, EInvoiceCredentials, EInvoiceProvider, EInvoiceProviderError } from './einvoice-provider';
import { DECISION_STATUS, isCommercial, remainingMs, RESPONSE_WINDOW_DAYS, respondBlock, responseDeadline, revertBlock } from './einvoice-response';
import { INVOICE_READER, InvoiceReader, InvoiceReaderError } from './invoice-reader';
import { CsvColumn } from '../../reports/csv';
import { localDay } from '../../reports/local-stamp';
import { ExportFile, exportFile, XLSX_MIME } from '../../stock/stock-products.service';
import { buildXlsx, XlsxCell } from '../../timesheet/xlsx';
import { einvoiceSecretHint, openEInvoiceSecret, sealEInvoiceSecret } from './secret';
import { convertDraft, convertLineAmounts, currencyDiffers, documentRate, rateHint } from './document-currency';
import { draftFromFile, isHtml, textOf } from './structured-invoice';
import { refusedKind, TextInvoiceError } from './text-invoice';
import { draftFromEInvoice, InvoiceDraft, InvoiceDraftLine, ParsedEInvoice, parseUblInvoice, UblError } from './ubl';
import { t, translateText, type Lang } from '../../i18n/dictionary';
import { currentLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { trContains } from '../../db/tr-search';
import { labelText } from '../../i18n/label-text';

/** Gelen e-Faturaları görmek: fatura giren, onaylayan ya da gider yöneten. */
export const EINVOICE_READERS = ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'] as const satisfies readonly PermissionKey[];
const CONVERTERS = ['INVOICE_CREATE'] as const satisfies readonly PermissionKey[];
/** Ticari faturaya kabul / ret yanıtı vermek ve geri almak: faturayı onaylayan ya da gider yöneten. */
export const EINVOICE_RESPONDERS = ['INVOICE_APPROVE', 'FINANCE_MANAGE'] as const satisfies readonly PermissionKey[];
const DAY_MS = 86_400_000;
/** e-Fatura XML: HTML sayfası da `<` ile başlar, o metin yolundan okunur. */
export const isXml = (buf: Buffer) => buf.subarray(0, 200).toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('<') && !isHtml(buf);

/** GIF'i okuyucu almaz; ilk karesi PNG'ye çevrilir. Çevrilemeyen dosya olduğu gibi döner ve türüyle reddedilir. */
export async function readableImage(buf: Buffer): Promise<Buffer> {
  if (refusedKind(buf) !== 'GIF') return buf;
  try {
    return await sharp(buf, { limitInputPixels: IMAGE_MAX_PIXELS }).png().toBuffer();
  } catch {
    return buf;
  }
}

/** Metin, CSV, JSON ya da HTML fatura; tanınan ama okunmayan türde ve faturaya benzemeyen metinde nedeni söyler. */
export function textDraft(buf: Buffer): InvoiceDraft {
  const refused = refusedKind(buf);
  if (refused) throw new BadRequestException({ statusCode: 400, code: 'UNSUPPORTED_DOCUMENT', message: tmsg('{tur} dosyası okunmaz. Fotoğraf (JPEG, PNG, WebP), PDF, e-Fatura XML, CSV, JSON, HTML ya da düz metin yükleyin.', { tur: refused }) });
  if (textOf(buf) === null) throw new BadRequestException({ statusCode: 400, code: 'UNSUPPORTED_DOCUMENT', message: 'Dosya türü tanınmadı. Fotoğraf (JPEG, PNG, WebP), PDF, e-Fatura XML, CSV, JSON, HTML ya da düz metin yükleyin.' });
  try {
    return draftFromFile(buf);
  } catch (e) {
    if (e instanceof TextInvoiceError) throw new BadRequestException({ statusCode: 400, code: 'NO_INVOICE_IN_TEXT', message: e.message });
    throw e;
  }
}

/** Gelen belgenin kendi yazdığı kur (öneri olarak döner). */
const documentRateOf = (xml: string | null): number | null => {
  if (!xml) return null;
  try {
    return parseUblInvoice(xml).exchangeRate ?? null;
  } catch {
    return null;
  }
};

const REJECTED_CONVERT_MSG = tmsg('Reddettiğiniz e-Fatura alış faturasına aktarılamaz. Ret yanlışsa önce yanıtı geri alın (yalnız GİB\'e ulaşmamış yanıt geri alınır).');

const MAX_XML_STORED = 2 * 1024 * 1024;
const MAX_SYNC = 200;
const PROVIDER_TIMEOUT_MS = 30_000;

export const PAYMENT_TYPE_LABEL: Record<EInvoicePaymentType, string> = {
  CASH: 'Nakit',
  CARD: 'Kart',
  MEAL_CARD: 'Yemek kartı',
  BANK_TRANSFER: 'Havale / EFT',
  OPEN_ACCOUNT: 'Açık hesap',
};
const PAYMENT_METHOD_OF: Record<EInvoicePaymentType, 'CASH' | 'CARD' | 'OTHER' | 'BANK_TRANSFER' | null> = {
  CASH: 'CASH',
  CARD: 'CARD',
  MEAL_CARD: 'OTHER',
  BANK_TRANSFER: 'BANK_TRANSFER',
  OPEN_ACCOUNT: null,
};

export interface PaymentMapping {
  method: string;
  type: EInvoicePaymentType;
}

export function readMappings(json: unknown): PaymentMapping[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((m): m is PaymentMapping => !!m && typeof m === 'object' && typeof (m as PaymentMapping).method === 'string' && (PAYMENT_TYPES as readonly string[]).includes((m as PaymentMapping).type))
    .map((m) => ({ method: m.method, type: m.type }));
}

const methodKey = (v: string) => v.trim().toLocaleLowerCase('tr-TR');

/** Faturadaki ödeme şeklinin eşlemedeki türü (yoksa null). */
export function mappedType(mappings: PaymentMapping[], means: string | null): EInvoicePaymentType | null {
  if (!means) return null;
  const k = methodKey(means);
  return mappings.find((m) => methodKey(m.method) === k)?.type ?? null;
}

export interface UploadedXml {
  buffer: Buffer;
  size: number;
  originalname?: string;
  mimetype?: string;
}

type IncomingRow = Prisma.IncomingEInvoiceGetPayload<{ include: { lines: true } }>;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new EInvoiceProviderError('Entegratör zamanında yanıt vermedi.')), ms);
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '') || null;

/** Taslak kalemlerin genel toplamı (yuvarlama önerisi için). */
/** Taslağın uyarıları isteğin dilinde; saklanan ve denetime yazılan metin Türkçe kalır. */
const warningsShown = (draft: InvoiceDraft): InvoiceDraft => ({ ...draft, warnings: draft.warnings.map((w) => translateText(currentLanguage(), w)) });

function draftTotal(lines: InvoiceDraftLine[], discount: number) {
  return computeInvoice(
    lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, vatRate: l.vatRate, vatIncluded: l.vatIncluded, discount: l.discount, withholdingRate: l.withholdingRate })),
    { discount },
  ).grandTotal;
}

const INCOMING_EXPORT_LIMIT = 5000;
const STATUS_LABEL: Record<string, string> = { NEW: 'Aktarılmadı', CONVERTED: 'Aktarıldı', IGNORED: 'Yok sayıldı' };
const RESPONSE_LABEL: Record<string, string> = { NONE: 'Yanıt yok', ACCEPTED: 'Kabul', REJECTED: 'Ret' };
const INVOICE_STATUS_LABEL: Record<string, string> = { DRAFT: 'Taslak', PENDING: 'Onay bekliyor', APPROVED: 'Onaylı', REJECTED: 'Reddedildi', CANCELLED: 'İptal' };
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '');
/** Bir anın Türkiye'deki günü: e-fatura süreleri Türkiye saatiyle işler. */
const trDay = (d: Date | null | undefined) => (d ? localDay(d, 'Europe/Istanbul') : '');

/** Gelen kutusu dökümünün sütunları (yanıt son günü ve kalan gün dahil). */
export function incomingExportColumns(now: Date, lang: Lang = 'tr'): CsvColumn<{ r: Omit<IncomingRow, 'xml' | 'lines'>; v: { partyName?: string | null; invoiceStatus?: string | null } }>[] {
  return [
    { header: t(lang, 'Fatura tarihi'), value: ({ r }) => ymd(r.issueDate) },
    { header: t(lang, 'Belge no'), value: ({ r }) => r.documentNo },
    { header: t(lang, 'ETTN'), value: ({ r }) => r.uuid },
    { header: t(lang, 'Gönderen'), value: ({ r }) => r.senderName },
    { header: t(lang, 'Gönderen VKN'), value: ({ r }) => r.senderTaxId },
    { header: t(lang, 'Senaryo'), value: ({ r }) => r.profile ?? '' },
    { header: t(lang, 'Tür'), value: ({ r }) => r.typeCode ?? '' },
    { header: t(lang, 'KDV hariç (TL)'), value: ({ r }) => r.lineTotal / 100 },
    { header: t(lang, 'KDV (TL)'), value: ({ r }) => r.taxTotal / 100 },
    { header: t(lang, 'Ödenecek (TL)'), value: ({ r }) => r.payableAmount / 100 },
    { header: t(lang, 'Para birimi'), value: ({ r }) => r.currency },
    { header: t(lang, 'Ödeme şekli'), value: ({ r }) => r.paymentMeans ?? '' },
    { header: t(lang, 'Durum'), value: ({ r }) => STATUS_LABEL[r.status] ?? r.status },
    { header: t(lang, 'Tedarikçi kartı'), value: ({ v }) => v.partyName ?? '' },
    { header: t(lang, 'Alış faturası'), value: ({ v }) => (v.invoiceStatus ? (INVOICE_STATUS_LABEL[v.invoiceStatus] ?? v.invoiceStatus) : '') },
    { header: t(lang, 'Yanıt'), value: ({ r }) => RESPONSE_LABEL[r.responseStatus] ?? r.responseStatus },
    { header: t(lang, 'Yanıt son günü'), value: ({ r }) => trDay(responseDeadline(r.profile, r.createdAt)) },
    {
      header: t(lang, 'Yanıta kalan gün'),
      value: ({ r }) => {
        const ms = remainingMs(r.profile, r.createdAt, r.responseStatus, now);
        return ms === null ? '' : Math.max(0, Math.ceil(ms / DAY_MS));
      },
    },
    { header: t(lang, 'Gelen kutusuna giriş'), value: ({ r }) => trDay(r.createdAt) },
    { header: t(lang, 'Kaynak'), value: ({ r }) => (r.source === 'UPLOAD' ? t(lang, 'Elle XML') : (r.provider ?? t(lang, 'Entegratör'))) },
  ];
}

@Injectable()
export class EInvoiceService {
  constructor(
    private readonly db: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly parties: PartiesService,
    private readonly notifications: NotificationsService,
    @Inject(EINVOICE_PROVIDERS) private readonly providers: EInvoiceProvider[],
    @Inject(INVOICE_READER) private readonly reader: InvoiceReader,
  ) {}

  private provider(key: string): EInvoiceProvider | undefined {
    return this.providers.find((p) => p.key === key);
  }

  /** Ayarlarda seçili ve sunucuda açık entegratör (yoksa undefined). */
  private liveProvider(key: string): EInvoiceProvider | undefined {
    return key === 'NONE' ? undefined : this.provider(key);
  }

  private async assertBusiness(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[] = EINVOICE_READERS) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, taxNumber: true, archivedAt: true, currency: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, perms))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    return b;
  }

  // -------------------------------------------------------------------------
  // Ayarlar
  // -------------------------------------------------------------------------

  private settingsView(access: Access, businessId: string, row: Prisma.EInvoiceSettingsGetPayload<object> | null) {
    const provider = row?.provider ?? 'NONE';
    return {
      businessId,
      provider,
      providerAvailable: provider === 'NONE' || !!this.provider(provider),
      providers: [{ key: 'NONE', label: labelText('Entegratör yok (yalnızca XML yükleme)') }, ...this.providers.map((p) => ({ key: p.key, label: p.label }))],
      username: row?.username ?? null,
      hasSecret: !!row?.secretSealed,
      secretHint: row?.secretHint ?? null,
      paymentMappings: readMappings(row?.paymentMappings).map((m) => ({ ...m, typeLabel: labelText(PAYMENT_TYPE_LABEL[m.type]) })),
      paymentTypes: PAYMENT_TYPES.map((t) => ({ key: t, label: labelText(PAYMENT_TYPE_LABEL[t]) })),
      lastTestAt: row?.lastTestAt?.toISOString() ?? null,
      lastTestOk: row?.lastTestOk ?? null,
      lastTestMessage: row?.lastTestMessage ?? null,
      lastSyncAt: row?.lastSyncAt?.toISOString() ?? null,
      lastSyncMessage: row?.lastSyncMessage ?? null,
      updatedByName: row?.updatedByName ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      canManage: access.coversBusiness('FINANCE_MANAGE', businessId),
      readerEnabled: this.reader.enabled,
    };
  }

  settings(access: Access, businessId: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, businessId);
      return this.settingsView(access, businessId, await tx.eInvoiceSettings.findUnique({ where: { businessId } }));
    });
  }

  private assertManage(access: Access, businessId: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    if (!access.coversBusiness('FINANCE_MANAGE', businessId)) {
      throw new ForbiddenException('e-Belge ayarlarını işletmenin tamamında gider ve kasa yönetme yetkisi olan kişi değiştirir.');
    }
  }

  saveSettings(access: Access, dto: EInvoiceSettingsDto) {
    this.assertManage(access, dto.businessId);
    const provider = dto.provider.trim().toUpperCase();
    if (provider !== 'NONE' && !this.provider(provider)) throw new BadRequestException('Bu entegratör bu sunucuda kullanılamıyor.');
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId, ['FINANCE_MANAGE']);
      const actor = await actorName(tx, access);
      let row = await tx.eInvoiceSettings.findUnique({ where: { businessId: dto.businessId } });
      if (!row) row = await tx.eInvoiceSettings.create({ data: { accountId: access.accountId, businessId: dto.businessId } });
      const mappings = new Map<string, PaymentMapping>();
      for (const m of dto.paymentMappings ?? readMappings(row.paymentMappings)) {
        const method = m.method.trim();
        if (method) mappings.set(methodKey(method), { method, type: m.type });
      }
      const data: Prisma.EInvoiceSettingsUncheckedUpdateInput = {
        provider,
        paymentMappings: [...mappings.values()] as unknown as Prisma.InputJsonValue,
        updatedById: access.membershipId,
        updatedByName: actor,
      };
      if (dto.username !== undefined) data.username = dto.username?.trim() || null;
      let secretChanged = false;
      if (dto.secret === null) {
        data.secretSealed = null;
        data.secretHint = null;
        secretChanged = !!row.secretSealed;
      } else if (dto.secret !== undefined) {
        data.secretSealed = sealEInvoiceSecret(row.id, dto.secret);
        data.secretHint = einvoiceSecretHint(dto.secret);
        secretChanged = true;
      }
      if (provider !== row.provider || secretChanged || (dto.username !== undefined && (dto.username?.trim() || null) !== row.username)) {
        data.lastTestAt = null;
        data.lastTestOk = null;
        data.lastTestMessage = null;
      }
      const saved = await tx.eInvoiceSettings.update({ where: { id: row.id }, data });
      await audit(tx, access, {
        action: 'einvoice.settings_saved',
        entityType: 'EINVOICE_SETTINGS',
        entityId: saved.id,
        // Parola hiçbir zaman kayda yazılmaz; yalnızca değişip değişmediği.
        meta: { provider, username: saved.username, secretChanged, paymentMappings: mappings.size },
      });
      return this.settingsView(access, dto.businessId, saved);
    });
  }

  private credentials(row: Prisma.EInvoiceSettingsGetPayload<object>, taxNumber: string | null): EInvoiceCredentials {
    let secret: string | null = null;
    if (row.secretSealed) {
      try {
        secret = openEInvoiceSecret(row.id, row.secretSealed);
      } catch {
        throw new ConflictException('Kayıtlı entegratör parolası açılamadı (sunucu anahtarı değişmiş olabilir). Parolayı yeniden girin.');
      }
    }
    return { username: row.username, secret, taxId: digits(taxNumber) };
  }

  /** Entegratör bağlantısını dener; sonuç ve açık bir neden kaydedilir. */
  async testConnection(access: Access, businessId: string) {
    this.assertManage(access, businessId);
    const { row, provider, creds } = await this.db.run(access, async (tx) => {
      const b = await this.assertBusiness(tx, access, businessId, ['FINANCE_MANAGE']);
      const row = await tx.eInvoiceSettings.findUnique({ where: { businessId } });
      if (!row || row.provider === 'NONE') throw new BadRequestException('Entegratör seçilmedi. Gelen e-Faturaları XML dosyası olarak yükleyebilirsiniz.');
      const provider = this.provider(row.provider);
      if (!provider) throw new BadRequestException('Seçili entegratör bu sunucuda kapalı.');
      return { row, provider, creds: this.credentials(row, b.taxNumber) };
    });
    let result: { ok: boolean; message: string };
    try {
      result = await withTimeout(provider.testConnection(creds), PROVIDER_TIMEOUT_MS);
    } catch (e) {
      result = { ok: false, message: e instanceof EInvoiceProviderError ? e.message : 'Entegratöre ulaşılamadı.' };
    }
    return this.db.run(access, async (tx) => {
      const saved = await tx.eInvoiceSettings.update({ where: { id: row.id }, data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message.slice(0, 300) } });
      await audit(tx, access, { action: 'einvoice.connection_tested', entityType: 'EINVOICE_SETTINGS', entityId: row.id, meta: { provider: row.provider, ok: result.ok, message: result.message } });
      return { ok: result.ok, message: result.message, testedAt: saved.lastTestAt?.toISOString() ?? null };
    });
  }

  // -------------------------------------------------------------------------
  // Gelen e-Faturalar
  // -------------------------------------------------------------------------

  private async insertParsed(
    tx: Tx,
    access: Access,
    businessId: string,
    p: ParsedEInvoice,
    xml: string,
    source: 'PROVIDER' | 'UPLOAD',
    provider: string | null,
    actor: string,
  ) {
    const party = await tx.ledgerParty.findFirst({ where: { businessId, taxId: p.senderTaxId, isSupplier: true }, select: { id: true } });
    return tx.incomingEInvoice.create({
      data: {
        accountId: access.accountId,
        businessId,
        source,
        provider,
        uuid: p.uuid,
        documentNo: p.documentNo,
        issueDate: dbDate(p.issueDate),
        dueDate: p.dueDate ? dbDate(p.dueDate) : null,
        profile: p.profile,
        typeCode: p.typeCode,
        senderTaxId: p.senderTaxId,
        senderName: p.senderName,
        receiverTaxId: p.receiverTaxId,
        currency: p.currency,
        lineTotal: p.lineTotal,
        taxTotal: p.taxTotal,
        payableAmount: p.payableAmount,
        paymentMeans: p.paymentMeans,
        note: p.note,
        partyId: party?.id ?? null,
        xml: Buffer.byteLength(xml, 'utf8') <= MAX_XML_STORED ? xml : null,
        createdById: access.membershipId,
        createdByName: actor,
        lines: {
          create: p.lines.slice(0, 500).map((l, i) => ({
            sortOrder: i,
            name: l.name,
            sellerCode: l.sellerCode,
            barcode: l.barcode,
            quantity: l.quantity,
            unitCode: l.unitCode,
            unit: l.unit.slice(0, 20),
            unitPrice: l.unitPrice,
            vatRate: l.vatRate,
            discount: l.discount,
            lineTotal: l.lineTotal,
            withholdingCode: l.withholdingCode ?? null,
            withholdingRate: l.withholdingRate ?? null,
            exemptionCode: l.exemptionCode ?? null,
          })),
        },
      },
      include: { lines: true },
    });
  }

  /** Belgenin alıcısı bu işletme mi (işletmenin VKN'si girilmişse)? */
  private receiverMismatch(p: ParsedEInvoice, taxNumber: string | null) {
    const own = digits(taxNumber);
    return !!own && !!p.receiverTaxId && digits(p.receiverTaxId) !== own;
  }

  private async notifyIncoming(tx: Tx, access: Access, businessId: string, added: number, first: { id: string; senderName: string } | null) {
    if (!added) return;
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
    const people = (await memberAccesses(tx, access.accountId))
      .filter((a) => a.coversBusiness('INVOICE_CREATE', businessId) || branches.some((b) => a.coversBranch('INVOICE_CREATE', b)))
      .map((a) => a.membershipId);
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'FINANCE_EINVOICE_INCOMING',
      title: (lang) => (added === 1 && first ? t(lang, 'Yeni e-Fatura: {sender}', { sender: first.senderName }) : t(lang, '{count} yeni e-Fatura geldi', { count: added })),
      body: (lang) => t(lang, 'Gelen e-Faturalar aktarılmayı bekliyor.'),
      link: `/panel/finans/e-belge?businessId=${businessId}`,
      recipients: people,
      exclude: access.membershipId,
    });
  }

  /** "Yenile": entegratördeki yeni e-Faturaları alır. */
  async sync(access: Access, businessId: string) {
    requireAny(access, EINVOICE_READERS);
    const { row, provider, creds } = await this.db.run(access, async (tx) => {
      const b = await this.assertBusiness(tx, access, businessId);
      const row = await tx.eInvoiceSettings.findUnique({ where: { businessId } });
      if (!row || row.provider === 'NONE') throw new BadRequestException('Entegratör bağlı değil. Gelen e-Faturaları XML dosyası olarak yükleyebilirsiniz.');
      const provider = this.provider(row.provider);
      if (!provider) throw new BadRequestException('Seçili entegratör bu sunucuda kapalı.');
      return { row, provider, creds: this.credentials(row, b.taxNumber) };
    });
    let docs: { uuid: string; xml: string }[];
    try {
      docs = await withTimeout(provider.listIncoming(creds, row.lastSyncAt, MAX_SYNC), PROVIDER_TIMEOUT_MS);
    } catch (e) {
      const message = e instanceof EInvoiceProviderError ? e.message : 'Entegratöre ulaşılamadı.';
      await this.db.run(access, (tx) => tx.eInvoiceSettings.update({ where: { id: row.id }, data: { lastSyncMessage: message.slice(0, 300) } }));
      return { ok: false, added: 0, skipped: 0, failed: 0, message };
    }
    return this.db.run(access, async (tx) => {
      const b = await this.assertBusiness(tx, access, businessId);
      const actor = await actorName(tx, access);
      const known = new Set((await tx.incomingEInvoice.findMany({ where: { businessId, uuid: { in: docs.map((d) => d.uuid.toLowerCase()) } }, select: { uuid: true } })).map((r) => r.uuid));
      let added = 0;
      let skipped = 0;
      let failed = 0;
      let first: { id: string; senderName: string } | null = null;
      for (const d of docs) {
        if (known.has(d.uuid.toLowerCase())) {
          skipped += 1;
          continue;
        }
        let parsed: ParsedEInvoice;
        try {
          parsed = parseUblInvoice(d.xml);
        } catch {
          failed += 1;
          continue;
        }
        if (known.has(parsed.uuid) || this.receiverMismatch(parsed, b.taxNumber)) {
          if (known.has(parsed.uuid)) skipped += 1;
          else failed += 1;
          continue;
        }
        const created = await this.insertParsed(tx, access, businessId, parsed, d.xml, 'PROVIDER', provider.key, actor);
        known.add(parsed.uuid);
        first ??= { id: created.id, senderName: created.senderName };
        added += 1;
      }
      const message = `${added} yeni e-Fatura alındı${skipped ? `, ${skipped} tanesi zaten vardı` : ''}${failed ? `, ${failed} tanesi okunamadı` : ''}.`;
      await tx.eInvoiceSettings.update({ where: { id: row.id }, data: { lastSyncAt: new Date(), lastSyncMessage: message } });
      await audit(tx, access, { action: 'einvoice.synced', entityType: 'EINVOICE_SETTINGS', entityId: row.id, meta: { provider: provider.key, added, skipped, failed } });
      await this.notifyIncoming(tx, access, businessId, added, first);
      return { ok: true, added, skipped, failed, message };
    });
  }

  private parseOrThrow(buf: Buffer | undefined): { parsed: ParsedEInvoice; xml: string } {
    if (!buf || !buf.length) throw new BadRequestException('Dosya seçilmedi.');
    const xml = buf.toString('utf8');
    if (!xml.trimStart().startsWith('<')) throw new BadRequestException('Dosya bir XML belgesi değil.');
    try {
      return { parsed: parseUblInvoice(xml), xml };
    } catch (e) {
      if (e instanceof UblError) throw new BadRequestException(tmsg('e-Fatura okunamadı: {reason}', { reason: e.message }));
      throw e;
    }
  }

  private draftOf(p: ParsedEInvoice): InvoiceDraft {
    return draftFromEInvoice(p, draftTotal);
  }

  /**
   * UBL-TR XML yükler (entegratör olmadan da çalışır). Aynı ETTN daha önce
   * geldiyse yenisi yazılmaz, var olan döner. Formdan çağrıldığında dönen
   * taslak forma doldurulur.
   */
  upload(access: Access, businessId: string, file: UploadedXml | undefined) {
    requireAny(access, CONVERTERS);
    const { parsed, xml } = this.parseOrThrow(file?.buffer);
    return this.db.run(access, async (tx) => {
      const b = await this.assertBusiness(tx, access, businessId, CONVERTERS);
      if (this.receiverMismatch(parsed, b.taxNumber)) throw new BadRequestException(tmsg('Bu e-Fatura başka bir vergi numarasına ({taxId}) kesilmiş.', { taxId: parsed.receiverTaxId }));
      const existing = await tx.incomingEInvoice.findUnique({ where: { businessId_uuid: { businessId, uuid: parsed.uuid } }, include: { lines: true } });
      let row: IncomingRow;
      if (existing) row = existing;
      else {
        const actor = await actorName(tx, access);
        row = await this.insertParsed(tx, access, businessId, parsed, xml, 'UPLOAD', null, actor);
        await audit(tx, access, { action: 'einvoice.uploaded', entityType: 'INCOMING_EINVOICE', entityId: row.id, meta: { uuid: row.uuid, documentNo: row.documentNo, senderName: row.senderName, payableAmount: row.payableAmount } });
      }
      const party = await tx.ledgerParty.findFirst({ where: { businessId, taxId: parsed.senderTaxId }, select: { id: true, name: true, isSupplier: true, archivedAt: true } });
      return {
        duplicate: !!existing,
        incoming: (await this.views(tx, [row]))[0],
        draft: warningsShown(this.draftOf(parsed)),
        party: party && party.isSupplier && !party.archivedAt ? { id: party.id, name: party.name } : null,
      };
    });
  }

  private async views(tx: Tx, rows: (IncomingRow | Prisma.IncomingEInvoiceGetPayload<{ include: { _count: { select: { lines: true } } } }>)[]) {
    const partyIds = [...new Set(rows.map((r) => r.partyId).filter((p): p is string => !!p))];
    const invoiceIds = [...new Set(rows.flatMap((r) => [r.invoiceId, r.paymentId]).filter((p): p is string => !!p))];
    const parties = partyIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : [];
    const invoices = invoiceIds.length ? await tx.ledgerInvoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, status: true, grandTotal: true } }) : [];
    const settings = rows.length ? await tx.eInvoiceSettings.findMany({ where: { businessId: { in: [...new Set(rows.map((r) => r.businessId))] } } }) : [];
    const mappingsOf = new Map(settings.map((s) => [s.businessId, readMappings(s.paymentMappings)]));
    const partyOf = new Map(parties.map((p) => [p.id, p.name]));
    const invOf = new Map(invoices.map((i) => [i.id, i]));
    const providerOf = new Map(settings.map((s) => [s.businessId, s.provider]));
    const now = new Date();
    return rows.map((r) => {
      const type = mappedType(mappingsOf.get(r.businessId) ?? [], r.paymentMeans);
      const invoiceStatus = r.invoiceId ? (invOf.get(r.invoiceId)?.status ?? null) : null;
      const state = { profile: r.profile, receivedAt: r.createdAt, status: r.status, invoiceStatus, responseStatus: r.responseStatus, responseSent: r.responseSent };
      const deadline = responseDeadline(r.profile, r.createdAt);
      const liveProvider = this.liveProvider(providerOf.get(r.businessId) ?? 'NONE');
      const response = {
        responseStatus: r.responseStatus,
        respondedAt: r.respondedAt?.toISOString() ?? null,
        respondedByName: r.respondedByName,
        responseNote: r.responseNote,
        responseSent: r.responseSent,
        responseSentAt: r.responseSentAt?.toISOString() ?? null,
        responseProvider: r.responseProvider,
        responseReference: r.responseReference,
        responseError: r.responseError,
        /** Ticari fatura mı (kabul / ret verilir mi)? */
        responseApplicable: isCommercial(r.profile),
        responseDeadline: deadline?.toISOString() ?? null,
        responseRemainingMs: remainingMs(r.profile, r.createdAt, r.responseStatus, now),
        /** Kabul ve ret düğmelerinin neden kapalı olduğu (izinden bağımsız). */
        acceptBlockedReason: respondBlock(state, now, 'ACCEPT'),
        rejectBlockedReason: respondBlock(state, now, 'REJECT'),
        revertBlockedReason: r.responseStatus === 'NONE' ? null : revertBlock(state, !!(liveProvider?.withdrawResponse && r.responseProvider === liveProvider.key)),
        /** Yanıt kaydedilince entegratöre iletilecek mi (yoksa yalnız yerel kayıt)? */
        responseChannel: liveProvider ? ('PROVIDER' as const) : ('LOCAL' as const),
      };
      return {
        id: r.id,
        businessId: r.businessId,
        source: r.source,
        uuid: r.uuid,
        documentNo: r.documentNo,
        issueDate: r.issueDate.toISOString().slice(0, 10),
        dueDate: r.dueDate?.toISOString().slice(0, 10) ?? null,
        profile: r.profile,
        typeCode: r.typeCode,
        senderTaxId: r.senderTaxId,
        senderName: r.senderName,
        currency: r.currency,
        lineTotal: r.lineTotal,
        taxTotal: r.taxTotal,
        payableAmount: r.payableAmount,
        paymentMeans: r.paymentMeans,
        paymentType: type,
        paymentTypeLabel: type ? labelText(PAYMENT_TYPE_LABEL[type]) : null,
        status: r.status,
        partyId: r.partyId,
        partyName: r.partyId ? (partyOf.get(r.partyId) ?? null) : null,
        invoiceId: r.invoiceId,
        invoiceStatus,
        paymentId: r.paymentId,
        convertedAt: r.convertedAt?.toISOString() ?? null,
        convertedByName: r.convertedByName,
        ignoredAt: r.ignoredAt?.toISOString() ?? null,
        ignoredByName: r.ignoredByName,
        lineCount: 'lines' in r ? r.lines.length : r._count.lines,
        receivedAt: r.createdAt.toISOString(),
        ...response,
      };
    });
  }

  list(access: Access, q: IncomingQueryDto) {
    return this.listOrWhere(access, q, false);
  }

  private listOrWhere(access: Access, q: IncomingQueryDto, exportOnly: boolean) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, q.businessId);
      const range = openRange(q.from, q.to);
      const term = q.q?.trim();
      const base: Prisma.IncomingEInvoiceWhereInput = {
        businessId: q.businessId,
        ...(term ? { OR: [trContains('senderName', term), trContains('documentNo', term)] } : {}),
        ...(q.senderTaxId ? { senderTaxId: { contains: normalizeTaxId(q.senderTaxId) ?? '' } } : {}),
        ...(q.partyId ? { partyId: q.partyId } : {}),
        ...(dateWhere(range) ? { issueDate: dateWhere(range) } : {}),
      };
      const status = q.status ?? 'NEW';
      const windowStart = new Date(Date.now() - RESPONSE_WINDOW_DAYS * DAY_MS);
      const awaiting: Prisma.IncomingEInvoiceWhereInput = { profile: { equals: 'TICARIFATURA', mode: 'insensitive' }, responseStatus: 'NONE', createdAt: { gte: windowStart } };
      const responseWhere: Record<NonNullable<IncomingQueryDto['response']>, Prisma.IncomingEInvoiceWhereInput> = {
        NONE: { responseStatus: 'NONE' },
        ACCEPTED: { responseStatus: 'ACCEPTED' },
        REJECTED: { responseStatus: 'REJECTED' },
        AWAITING: awaiting,
        UNSENT: { responseStatus: { not: 'NONE' }, responseSent: false },
      };
      const byStatus: Prisma.IncomingEInvoiceWhereInput = status === 'ALL' ? base : { ...base, status };
      const where: Prisma.IncomingEInvoiceWhereInput = q.response ? { AND: [byStatus, responseWhere[q.response]] } : byStatus;
      if (exportOnly) return { where } as never;
      const [total, rows, groups, responseGroups, awaitingCount] = await Promise.all([
        tx.incomingEInvoice.count({ where }),
        tx.incomingEInvoice.findMany({
          where,
          orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
          take: q.limit ?? 50,
          skip: q.offset ?? 0,
          omit: { xml: true },
          include: { _count: { select: { lines: true } } },
        }),
        tx.incomingEInvoice.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
        tx.incomingEInvoice.groupBy({ by: ['responseStatus'], where: byStatus, _count: { _all: true } }),
        tx.incomingEInvoice.count({ where: { AND: [base, awaiting] } }),
      ]);
      const counts = { NEW: 0, CONVERTED: 0, IGNORED: 0 } as Record<'NEW' | 'CONVERTED' | 'IGNORED', number>;
      for (const g of groups) counts[g.status] = g._count._all;
      // Yanıt sayıları seçili durum sekmesine göre; "yanıt bekleyen" bütün sekmelerde.
      const responseCounts = { NONE: 0, ACCEPTED: 0, REJECTED: 0, AWAITING: awaitingCount };
      for (const g of responseGroups) responseCounts[g.responseStatus] = g._count._all;
      const items = await this.views(tx, rows as never);
      return { total, counts, responseCounts, items };
    });
  }

  private async load(tx: Tx, id: string): Promise<IncomingRow> {
    const row = await tx.incomingEInvoice.findUnique({ where: { id }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
    if (!row) throw new NotFoundException('e-Fatura bulunamadı.');
    return row;
  }

  detail(access: Access, id: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      await this.assertBusiness(tx, access, row.businessId);
      const stockOn = access.moduleEnabled('STOCK');
      const resolved = stockOn ? await resolveLines(tx, row.businessId, row.senderTaxId, row.lines.map((l) => ({ name: l.name, barcode: l.barcode, code: l.sellerCode }))) : null;
      const party = await tx.ledgerParty.findFirst({ where: { businessId: row.businessId, taxId: row.senderTaxId }, select: { id: true, name: true, isSupplier: true, archivedAt: true } });
      const view = (await this.views(tx, [row]))[0];
      return {
        ...view,
        hasXml: row.xml !== null,
        note: row.note,
        stockEnabled: stockOn,
        supplier: party ? { id: party.id, name: party.name, isSupplier: party.isSupplier, archived: !!party.archivedAt } : null,
        lines: row.lines.map((l, i) => ({
          index: i,
          name: l.name,
          sellerCode: l.sellerCode,
          barcode: l.barcode,
          quantity: Number(l.quantity),
          unit: l.unit,
          unitCode: l.unitCode,
          unitPrice: Number(l.unitPrice),
          vatRate: l.vatRate,
          discount: l.discount,
          lineTotal: l.lineTotal,
          withholdingCode: l.withholdingCode,
          withholdingRate: l.withholdingRate,
          exemptionCode: l.exemptionCode,
          match: resolved?.[i].match ?? null,
          suggestion: resolved?.[i].suggestion ?? null,
        })),
      };
    });
  }

  xml(access: Access, id: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      const row = await tx.incomingEInvoice.findUnique({ where: { id }, select: { businessId: true, xml: true, documentNo: true } });
      if (!row) throw new NotFoundException('e-Fatura bulunamadı.');
      await this.assertBusiness(tx, access, row.businessId);
      if (!row.xml) throw new NotFoundException('Bu e-Faturanın XML dosyası saklanmamış.');
      return { xml: row.xml, fileName: `${row.documentNo.replace(/[^\w.-]+/g, '_')}.xml` };
    });
  }

  /** Taslak alış faturasından gelen e-Faturayı bulur (fatura ekranındaki XML bağlantısı için). */
  byInvoice(access: Access, invoiceId: string) {
    requireAny(access, EINVOICE_READERS);
    return this.db.run(access, async (tx) => {
      const row = await tx.incomingEInvoice.findFirst({ where: { invoiceId }, select: { id: true, uuid: true, documentNo: true, businessId: true, xml: false } });
      if (!row) return { incoming: null };
      if (!(await coversAnyBranch(tx, access, row.businessId, EINVOICE_READERS))) return { incoming: null };
      return { incoming: { id: row.id, uuid: row.uuid, documentNo: row.documentNo } };
    });
  }

  setIgnored(access: Access, id: string, ignored: boolean) {
    requireAny(access, CONVERTERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      await this.assertBusiness(tx, access, row.businessId, CONVERTERS);
      if (row.status === 'CONVERTED') throw new ConflictException('Aktarılmış e-Fatura yok sayılamaz.');
      if (ignored && row.status === 'IGNORED') throw new ConflictException('e-Fatura zaten yok sayıldı.');
      if (!ignored && row.status === 'NEW') throw new ConflictException('e-Fatura zaten aktarılmayı bekliyor.');
      const actor = await actorName(tx, access);
      await tx.incomingEInvoice.update({
        where: { id },
        data: ignored ? { status: 'IGNORED', ignoredAt: new Date(), ignoredByName: actor } : { status: 'NEW', ignoredAt: null, ignoredByName: null },
      });
      await audit(tx, access, { action: 'einvoice.ignored', entityType: 'INCOMING_EINVOICE', entityId: id, meta: { documentNo: row.documentNo, senderName: row.senderName, ignored } });
      return (await this.views(tx, [await this.load(tx, id)]))[0];
    });
  }

  /**
   * Gelen e-Faturayı taslak alış faturasına aktarır. Taslak stoğa, maliyete
   * ve bakiyeye dokunmaz; etkisi onayda doğar. Tedarikçi VKN ile bulunur,
   * yoksa istenirse kart açılır. Satır eşleşmeleri (Stok açıksa) uygulanır.
   */
  async convert(access: Access, id: string, dto: ConvertDto) {
    requireAny(access, CONVERTERS);
    const prep = await this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, dto.branchId, CONVERTERS, { active: true });
      if (branch.businessId !== row.businessId) throw new BadRequestException('Şube bu e-Faturanın işletmesinde değil.');
      if (row.status === 'CONVERTED') throw new ConflictException({ statusCode: 409, code: 'ALREADY_CONVERTED', message: 'Bu e-Fatura zaten aktarıldı.', invoiceId: row.invoiceId });
      if (row.status === 'IGNORED') throw new ConflictException('Yok sayılan e-Fatura aktarılamaz; önce geri alın.');
      if (row.responseStatus === 'REJECTED') throw new ConflictException({ statusCode: 409, code: 'EINVOICE_REJECTED', message: REJECTED_CONVERT_MSG });
      const { currency } = await tx.business.findUniqueOrThrow({ where: { id: row.businessId }, select: { currency: true } });
      const rate = documentRate(row.currency, currency, dto, documentRateOf(row.xml));
      let partyId: string | null = null;
      if (dto.partyId) {
        const p = await tx.ledgerParty.findUnique({ where: { id: dto.partyId }, select: { businessId: true, isSupplier: true, archivedAt: true } });
        if (!p || p.businessId !== row.businessId) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
        if (!p.isSupplier) throw new BadRequestException('Seçilen kart tedarikçi değil.');
        if (p.archivedAt) throw new BadRequestException('Seçilen tedarikçi arşivde.');
        partyId = dto.partyId;
      } else {
        const p = await tx.ledgerParty.findFirst({ where: { businessId: row.businessId, taxId: row.senderTaxId }, select: { id: true, isSupplier: true, archivedAt: true, name: true } });
        if (p && (!p.isSupplier || p.archivedAt)) {
          throw new ConflictException((p.archivedAt ? tmsg('{taxId} vergi numaralı {name} kartı arşivde; kartı düzeltin ya da başka bir tedarikçi seçin.', { taxId: row.senderTaxId, name: p.name }) : tmsg('{taxId} vergi numaralı {name} kartı tedarikçi olarak işaretli değil; kartı düzeltin ya da başka bir tedarikçi seçin.', { taxId: row.senderTaxId, name: p.name })));
        }
        if (p) partyId = p.id;
        else if (!dto.createParty) throw new ConflictException({ statusCode: 409, code: 'SUPPLIER_NOT_FOUND', message: tmsg('{taxId} vergi numaralı tedarikçi kartı yok. Kartı açarak aktarın ya da bir tedarikçi seçin.', { taxId: row.senderTaxId }) });
      }
      const stockOn = access.moduleEnabled('STOCK');
      const resolved: ResolvedLine[] = stockOn
        ? await resolveLines(tx, row.businessId, { taxId: row.senderTaxId, partyId }, row.lines.map((l) => ({ name: l.name, barcode: l.barcode, code: l.sellerCode })))
        : row.lines.map(() => ({ match: null, suggestion: null }));
      const settings = await tx.eInvoiceSettings.findUnique({ where: { businessId: row.businessId } });
      const type = mappedType(readMappings(settings?.paymentMappings), row.paymentMeans);
      // Aynı anda iki kişi aktarmasın: satır önce ayrılır, fatura yazılamazsa geri bırakılır.
      const claimed = await tx.incomingEInvoice.updateMany({ where: { id, status: 'NEW' }, data: { status: 'CONVERTED', convertedAt: new Date() } });
      if (!claimed.count) throw new ConflictException('Bu e-Fatura az önce aktarıldı.');
      return { row, partyId, stockOn, resolved, type, rate, branchName: branch.name };
    });
    const release = () => this.db.run(access, (tx) => tx.incomingEInvoice.updateMany({ where: { id, invoiceId: null }, data: { status: 'NEW', convertedAt: null } }));
    try {
      const { row, stockOn, resolved, type, rate } = prep;
      let partyId = prep.partyId;
      if (!partyId) {
        const parsed = row.xml ? (() => { try { return parseUblInvoice(row.xml as string); } catch { return null; } })() : null;
        const created = await this.parties.create(access, {
          businessId: row.businessId,
          name: row.senderName.slice(0, 120),
          isSupplier: true,
          taxId: row.senderTaxId,
          taxOffice: parsed?.senderTaxOffice?.slice(0, 80) ?? null,
          address: parsed?.senderAddress?.slice(0, 300) ?? null,
          city: parsed?.senderCity?.slice(0, 60) ?? null,
          phone: parsed?.senderPhone?.slice(0, 30) ?? null,
          email: parsed?.senderEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parsed.senderEmail) ? parsed.senderEmail.slice(0, 120) : null,
        });
        partyId = (created as { id: string }).id;
      }
      const overrides = new Map((dto.lines ?? []).map((l) => [l.index, l]));
      const lines: InvoiceLineDto[] = row.lines.slice(0, 200).map((l, i) => {
        const base = convertLineAmounts({ productName: l.name.slice(0, 160), quantity: Number(l.quantity) > 0 ? Number(l.quantity) : 1, unit: l.unit.slice(0, 20), unitPrice: Number(l.unitPrice), vatRate: l.vatRate, vatIncluded: false, discount: l.discount, withholdingCode: l.withholdingCode, withholdingRate: l.withholdingRate, exemptionCode: l.exemptionCode }, rate);
        if (!stockOn) return base;
        const o = overrides.get(i);
        let r = resolved[i];
        if (o) {
          if (o.stockProductId === null) r = { match: null, suggestion: null };
          else if (o.stockProductId) {
            r = {
              match: { id: '', basis: 'TEXT', productId: o.stockProductId, productName: '', productCode: '', unitId: o.stockUnitId ?? '', unitName: '', multiplier: o.multiplier ?? 1 },
              suggestion: null,
            };
          } else if (o.multiplier && r.match) r = { ...r, match: { ...r.match, multiplier: o.multiplier } };
        }
        const applied = applyResolved(base, r);
        if (applied.stockUnitId === '') delete applied.stockUnitId;
        return applied;
      });
      const parsedDraft = this.draftOf({
        // Yuvarlama önerisi için yalnızca toplamlar gerekir.
        uuid: row.uuid,
        documentNo: row.documentNo,
        issueDate: row.issueDate.toISOString().slice(0, 10),
        dueDate: null,
        profile: null,
        typeCode: row.typeCode,
        isReturn: (row.typeCode ?? '').toUpperCase() === 'IADE',
        currency: row.currency,
        senderTaxId: row.senderTaxId,
        senderName: row.senderName,
        senderTaxOffice: null,
        senderAddress: null,
        senderCity: null,
        senderEmail: null,
        senderPhone: null,
        receiverTaxId: null,
        lineTotal: row.lineTotal,
        taxTotal: row.taxTotal,
        payableAmount: row.payableAmount,
        allowanceTotal: 0,
        paymentMeans: row.paymentMeans,
        note: null,
        lines: row.lines.map((l) => ({ name: l.name, sellerCode: null, barcode: null, quantity: Number(l.quantity), unitCode: null, unit: l.unit, unitPrice: Number(l.unitPrice), vatRate: l.vatRate, discount: l.discount, lineTotal: l.lineTotal, withholdingCode: l.withholdingCode, withholdingRate: l.withholdingRate, exemptionCode: l.exemptionCode })),
      });
      const xmlDraft = row.xml ? (() => { try { return this.draftOf(parseUblInvoice(row.xml as string)); } catch { return null; } })() : null;
      const draft = convertDraft(xmlDraft ?? parsedDraft, rate);
      const invoiceDto: CreateInvoiceDto = {
        branchId: dto.branchId,
        kind: 'PURCHASE',
        partyType: 'SUPPLIER',
        partyId,
        documentNo: row.documentNo,
        documentDate: row.issueDate.toISOString().slice(0, 10),
        dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : undefined,
        description: `e-Fatura ${row.uuid}`,
        isReturn: draft.isReturn,
        discount: draft.discount || undefined,
        rounding: draft.rounding || undefined,
        stockWarehouseId: stockOn ? (dto.stockWarehouseId ?? undefined) : undefined,
        lines,
      } as CreateInvoiceDto;
      const invoice = (await this.invoices.create(access, invoiceDto)) as { id: string; grandTotal: number };
      let paymentId: string | null = null;
      const method = type ? PAYMENT_METHOD_OF[type] : null;
      if (dto.createPayment && method) {
        const payment = (await this.invoices.create(access, {
          branchId: dto.branchId,
          kind: 'PAYMENT',
          partyType: 'SUPPLIER',
          partyId,
          documentDate: row.issueDate.toISOString().slice(0, 10),
          description: `${row.documentNo} numaralı e-Faturanın ödemesi (${PAYMENT_TYPE_LABEL[type as EInvoicePaymentType]})`,
          paymentMethod: method,
          amount: invoice.grandTotal,
        } as CreateInvoiceDto)) as { id: string };
        paymentId = payment.id;
      }
      return await this.db.run(access, async (tx) => {
        const actor = await actorName(tx, access);
        await tx.incomingEInvoice.update({ where: { id }, data: { invoiceId: invoice.id, paymentId, partyId, convertedByName: actor } });
        await audit(tx, access, {
          action: 'einvoice.converted',
          entityType: 'INCOMING_EINVOICE',
          entityId: id,
          meta: {
            documentNo: row.documentNo,
            senderName: row.senderName,
            branchName: prep.branchName,
            payableAmount: row.payableAmount,
            ...(rate !== 1 || dto.acknowledgeCurrency ? { currency: row.currency, exchangeRate: rate } : {}),
            grandTotal: invoice.grandTotal,
            matchedLines: lines.filter((l) => l.stockProductId).length,
            createdParty: !prep.partyId,
            payment: !!paymentId,
          },
        });
        return { incoming: (await this.views(tx, [await this.load(tx, id)]))[0], invoiceId: invoice.id, paymentId, partyId, difference: Math.round(row.payableAmount * rate) - invoice.grandTotal };
      });
    } catch (e) {
      await release();
      throw e;
    }
  }

  /** Formda XML'den doldurulup kaydedilen faturayı gelen e-Faturaya bağlar. */
  linkInvoice(access: Access, id: string, dto: LinkInvoiceDto) {
    requireAny(access, CONVERTERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      await this.assertBusiness(tx, access, row.businessId, CONVERTERS);
      if (row.status !== 'NEW') throw new ConflictException('Bu e-Fatura zaten aktarıldı ya da yok sayıldı.');
      if (row.responseStatus === 'REJECTED') throw new ConflictException({ statusCode: 409, code: 'EINVOICE_REJECTED', message: REJECTED_CONVERT_MSG });
      const inv = await tx.ledgerInvoice.findUnique({ where: { id: dto.invoiceId }, select: { businessId: true, kind: true, branchId: true, partyId: true, status: true } });
      if (!inv || inv.businessId !== row.businessId || inv.kind !== 'PURCHASE') throw new BadRequestException('Fatura bu işletmenin alış faturası değil.');
      if (inv.status === 'CANCELLED' || inv.status === 'REJECTED') throw new BadRequestException('İptal edilmiş ya da reddedilmiş faturaya bağlanamaz.');
      await coveredBranch(tx, access, inv.branchId, CONVERTERS);
      if (await tx.incomingEInvoice.findFirst({ where: { invoiceId: dto.invoiceId }, select: { id: true } })) throw new ConflictException('Bu fatura başka bir e-Faturaya bağlı.');
      const actor = await actorName(tx, access);
      await tx.incomingEInvoice.update({ where: { id }, data: { status: 'CONVERTED', invoiceId: dto.invoiceId, partyId: inv.partyId ?? row.partyId, convertedAt: new Date(), convertedByName: actor } });
      await audit(tx, access, { action: 'einvoice.converted', entityType: 'INCOMING_EINVOICE', entityId: id, meta: { documentNo: row.documentNo, senderName: row.senderName, viaForm: true } });
      return (await this.views(tx, [await this.load(tx, id)]))[0];
    });
  }

  // -------------------------------------------------------------------------
  // Kabul / ret yanıtı
  // -------------------------------------------------------------------------

  /** Yanıt için satır, işletme, entegratör ve kimlik bilgilerini hazırlar. */
  private async responseContext(tx: Tx, access: Access, id: string) {
    const row = await this.load(tx, id);
    const b = await this.assertBusiness(tx, access, row.businessId, EINVOICE_RESPONDERS);
    const settings = await tx.eInvoiceSettings.findUnique({ where: { businessId: row.businessId } });
    const provider = settings ? this.liveProvider(settings.provider) : undefined;
    const invoiceStatus = row.invoiceId ? ((await tx.ledgerInvoice.findUnique({ where: { id: row.invoiceId }, select: { status: true } }))?.status ?? null) : null;
    return { row, provider, creds: provider && settings ? this.credentials(settings, b.taxNumber) : null, invoiceStatus };
  }

  /**
   * Ticari faturaya kabul ya da ret yanıtı verir. Entegratör bağlıysa yanıt
   * ona iletilir; iletilemezse yanıt yerelde kalır, hata yazılır ve aynı
   * kararla yeniden denenebilir. Entegratör yoksa yanıt yalnız burada
   * kaydedilir ve "iletilmedi" olarak işaretlenir (GİB'e gitmez).
   */
  async respond(access: Access, id: string, dto: RespondDto) {
    requireAny(access, EINVOICE_RESPONDERS);
    const note = dto.note?.trim() || null;
    if (dto.decision === 'REJECT' && !note) throw new BadRequestException('Ret gerekçesi yazılmalı.');
    const ctx = await this.db.run(access, async (tx) => {
      const c = await this.responseContext(tx, access, id);
      const block = respondBlock({ ...c.row, receivedAt: c.row.createdAt, invoiceStatus: c.invoiceStatus }, new Date(), dto.decision);
      if (block) throw new ConflictException({ statusCode: 409, code: 'EINVOICE_RESPONSE_BLOCKED', message: block });
      return c;
    });
    const { row, provider, creds } = ctx;
    const retry = row.responseStatus !== 'NONE';
    let sent = false;
    let reference: string | null = null;
    let error: string | null = null;
    if (provider && creds) {
      try {
        reference = (await withTimeout(provider.respondIncoming(creds, row.uuid, dto.decision, note), PROVIDER_TIMEOUT_MS)).reference;
        sent = true;
      } catch (e) {
        error = (e instanceof EInvoiceProviderError ? e.message : 'Entegratöre ulaşılamadı.').slice(0, 300);
      }
    } else if (retry) {
      throw new ConflictException('Yanıt zaten kaydedildi. Entegratör bağlı olmadığı için yeniden iletilemez.');
    }
    return this.db.run(access, async (tx) => {
      const actor = await actorName(tx, access);
      const now = new Date();
      // Arada başka biri yanıt verdiyse üstüne yazılmaz.
      const updated = await tx.incomingEInvoice.updateMany({
        where: { id, responseStatus: row.responseStatus, responseSent: false },
        data: {
          responseStatus: DECISION_STATUS[dto.decision],
          respondedAt: retry ? row.respondedAt : now,
          respondedById: retry ? row.respondedById : access.membershipId,
          respondedByName: retry ? row.respondedByName : actor,
          responseNote: note,
          responseSent: sent,
          responseSentAt: sent ? now : null,
          responseProvider: provider?.key ?? null,
          responseReference: reference,
          responseError: error,
        },
      });
      if (!updated.count) throw new ConflictException('Bu e-Faturanın yanıtı az önce değişti; sayfayı yenileyin.');
      await audit(tx, access, {
        action: 'einvoice.responded',
        entityType: 'INCOMING_EINVOICE',
        entityId: id,
        meta: {
          documentNo: row.documentNo,
          senderName: row.senderName,
          decision: dto.decision,
          note,
          retry,
          provider: provider?.key ?? null,
          sent,
          reference,
          error,
        },
      });
      const view = (await this.views(tx, [await this.load(tx, id)]))[0];
      const message = sent
        ? `${dto.decision === 'ACCEPT' ? 'Kabul' : 'Ret'} yanıtı entegratöre iletildi.`
        : error
          ? `Yanıt kaydedildi ama entegratöre iletilemedi: ${error}`
          : "Entegratör bağlı değil: yanıt yalnız burada kaydedildi, GİB'e iletilmedi. Yanıtı entegratörünüzün ya da GİB'in portalından ayrıca verin.";
      return { incoming: view, sent, message };
    });
  }

  /**
   * Yanıtı geri alır. Yalnız yerelde kalan (iletilmemiş) yanıt ya da
   * entegratörün kuyruğunda bekleyen ve geri çekilebilen yanıt geri alınır;
   * GİB'e ulaşan kabul / ret geri alınamaz.
   */
  async revertResponse(access: Access, id: string) {
    requireAny(access, EINVOICE_RESPONDERS);
    const ctx = await this.db.run(access, (tx) => this.responseContext(tx, access, id));
    const { row, provider, creds } = ctx;
    const canWithdraw = !!(provider?.withdrawResponse && creds && row.responseProvider === provider.key);
    const block = revertBlock(row, canWithdraw);
    if (block) throw new ConflictException({ statusCode: 409, code: 'EINVOICE_REVERT_BLOCKED', message: block });
    if (row.responseSent && provider?.withdrawResponse && creds) {
      try {
        await withTimeout(provider.withdrawResponse(creds, row.uuid), PROVIDER_TIMEOUT_MS);
      } catch (e) {
        const message = e instanceof EInvoiceProviderError ? e.message : 'Entegratöre ulaşılamadı; yanıt geri alınmadı.';
        throw new ConflictException({ statusCode: 409, code: 'EINVOICE_REVERT_BLOCKED', message });
      }
    }
    return this.db.run(access, async (tx) => {
      const updated = await tx.incomingEInvoice.updateMany({
        where: { id, responseStatus: row.responseStatus, responseSent: row.responseSent },
        data: {
          responseStatus: 'NONE',
          respondedAt: null,
          respondedById: null,
          respondedByName: null,
          responseNote: null,
          responseSent: false,
          responseSentAt: null,
          responseProvider: null,
          responseReference: null,
          responseError: null,
        },
      });
      if (!updated.count) throw new ConflictException('Bu e-Faturanın yanıtı az önce değişti; sayfayı yenileyin.');
      await audit(tx, access, {
        action: 'einvoice.response_reverted',
        entityType: 'INCOMING_EINVOICE',
        entityId: id,
        meta: {
          documentNo: row.documentNo,
          senderName: row.senderName,
          previous: row.responseStatus,
          note: row.responseNote,
          respondedByName: row.respondedByName,
          wasSent: row.responseSent,
          withdrawnFromProvider: row.responseSent,
        },
      });
      return (await this.views(tx, [await this.load(tx, id)]))[0];
    });
  }

  // -------------------------------------------------------------------------
  // Gelen kutusunu dışa aktarma
  // -------------------------------------------------------------------------

  /**
   * Gelen kutusunu listedeki süzgeçlerle Excel ya da CSV olarak verir. Excel
   * dosyasında ikinci sayfa kalemlerdir; her belgede yanıt son günü ve kalan
   * gün, aktarılan faturanın durumu yazılır.
   */
  async exportIncoming(access: Access, q: IncomingQueryDto, format: 'csv' | 'xlsx' = 'xlsx', lang: Lang = 'tr'): Promise<ExportFile> {
    const { where } = (await this.listOrWhere(access, q, true)) as unknown as { where: Prisma.IncomingEInvoiceWhereInput };
    return this.db.run(access, async (tx) => {
      const rows = await tx.incomingEInvoice.findMany({
        where,
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
        take: INCOMING_EXPORT_LIMIT + 1,
        omit: { xml: true },
        include: { lines: { orderBy: { sortOrder: 'asc' } } },
      });
      const truncated = rows.length > INCOMING_EXPORT_LIMIT;
      const list = rows.slice(0, INCOMING_EXPORT_LIMIT);
      const views = await this.views(tx, list as never);
      const now = new Date();
      const data = list.map((r, i) => ({ r, v: views[i] as { supplierName?: string | null; partyName?: string | null; invoiceStatus?: string | null } & Record<string, unknown> }));
      const columns: CsvColumn<(typeof data)[number]>[] = incomingExportColumns(now, lang);
      await audit(tx, access, { action: 'einvoice.incoming_exported', entityType: 'BUSINESS', entityId: q.businessId, meta: { rows: list.length, status: q.status ?? 'NEW', response: q.response ?? null, format, truncated } });
      const base = `gelen-e-faturalar-${now.toISOString().slice(0, 10)}`;
      if (format === 'csv') return exportFile(base, t(lang, 'Gelen e-Faturalar'), 'csv', columns, data, { businessId: q.businessId, truncated });
      const lineRows: XlsxCell[][] = [
        [
          t(lang, 'Belge no'),
          t(lang, 'Gönderen'),
          t(lang, 'Sıra'),
          t(lang, 'Kalem'),
          t(lang, 'Satıcı kodu'),
          t(lang, 'Barkod'),
          t(lang, 'Miktar'),
          t(lang, 'Birim'),
          t(lang, 'Birim fiyat (TL)'),
          t(lang, 'İskonto (TL)'),
          t(lang, 'KDV %'),
          t(lang, 'Tutar (TL)'),
        ],
        ...list.flatMap((r) =>
          r.lines.map((l, i) => [r.documentNo, r.senderName, i + 1, l.name, l.sellerCode ?? '', l.barcode ?? '', Number(l.quantity), l.unit, Number(l.unitPrice) / 100, l.discount / 100, l.vatRate, l.lineTotal / 100] as XlsxCell[]),
        ),
      ];
      const head: XlsxCell[][] = [columns.map((c) => c.header), ...data.map((d) => columns.map((c) => c.value(d) as XlsxCell))];
      if (truncated) head.push([], [t(lang, 'Süzgece uyan {limit} belgeden fazlası var; yalnız en yeni {limit} belge alındı. Tarih aralığını daraltın.', { limit: INCOMING_EXPORT_LIMIT })]);
      return {
        filename: `${base}.xlsx`,
        mime: XLSX_MIME,
        body: buildXlsx([
          { name: t(lang, 'Gelen e-Faturalar'), rows: head, widths: columns.map((c) => Math.max(12, c.header.length + 4)) },
          { name: t(lang, 'Kalemler'), rows: lineRows, widths: [18, 28, 6, 34, 14, 16, 10, 10, 14, 12, 8, 14] },
        ]),
        meta: { businessId: q.businessId, rows: list.length, lines: lineRows.length - 1, format: 'xlsx', truncated },
      };
    });
  }

  // -------------------------------------------------------------------------
  // Belgeden okuma
  // -------------------------------------------------------------------------

  async readerStatus(access: Access) {
    requireAny(access, EINVOICE_READERS);
    // Okuma sayfadan çıkınca da sürer (`invoice-reader/batches?form=1`). Alan yoksa sunucu bunu bilmez.
    const background = true;
    if (!this.reader.enabled || !this.reader.statusFor) return { enabled: this.reader.enabled, driver: this.reader.driver, background };
    // 56. aşama: yapay zekâ okuyucusu hesaba göre kapalı olabilir (modül, ayar, kredi).
    const st = await this.reader.statusFor(access);
    return { enabled: st.enabled, driver: this.reader.driver, background, ...(st.reason ? { reason: translateText(currentLanguage(), st.reason) } : {}), ...(st.code ? { code: st.code } : {}), ...(st.ownKey ? { ownKey: true } : {}), ...(st.models ? { models: st.models, balance: st.balance } : {}) };
  }

  /**
   * Fotoğraf ya da PDF faturayı okuyucuyla okur; XML ise yerel okuyucuyla.
   * Hiçbir şey kaydedilmez: dönen taslak forma doldurulur, kullanıcı
   * onaylayınca kaydedilir.
   */
  async readDocument(access: Access, businessId: string, file: UploadedXml | undefined, chosen?: string) {
    requireAny(access, CONVERTERS);
    if (!file?.buffer?.length) throw new BadRequestException('Dosya seçilmedi.');
    // Okuyucu dış bir servis olabilir: yetki alanı dışındaki işletme için çağrılmaz.
    await this.db.run(access, (tx) => this.assertBusiness(tx, access, businessId, CONVERTERS));
    const bytes = await readableImage(file.buffer);
    let draft: InvoiceDraft;
    let via: 'XML' | 'READER' | 'TEXT';
    let model: string | null = null;
    const startedAt = performance.now();
    if (isXml(bytes)) {
      draft = this.draftOf(this.parseOrThrow(file.buffer).parsed);
      via = 'XML';
    } else if (!detectDocument(bytes)) {
      // CSV, metin, JSON ve HTML burada, dışarı gitmeden okunur; kredi harcanmaz.
      draft = textDraft(bytes);
      via = 'TEXT';
    } else {
      const kind = detectDocument(bytes)!;
      if (!this.reader.enabled) throw new ConflictException({ statusCode: 409, code: 'READER_DISABLED', message: 'Belge okuyucu bağlı değil. Faturayı elle girebilir ya da e-Fatura XML dosyasını yükleyebilirsiniz.' });
      try {
        const { readerModel, ...read } = await this.reader.read({ fileName: file.originalname ?? `belge.${kind.ext}`, mimeType: kind.mime, bytes, access, ...(chosen ? { model: chosen } : {}) });
        draft = read;
        model = readerModel ?? null;
      } catch (e) {
        if (e instanceof InvoiceReaderError) throw new BadRequestException(tmsg('Belge okunamadı: {reason}', { reason: e.message }));
        throw e;
      }
      via = 'READER';
    }
    const durationMs = Math.round(performance.now() - startedAt);
    return this.db.run(access, async (tx) => {
      const { currency } = await this.assertBusiness(tx, access, businessId, CONVERTERS);
      const taxId = normalizeTaxId(draft.supplierTaxId);
      const party = taxId ? await tx.ledgerParty.findFirst({ where: { businessId, taxId, isSupplier: true, archivedAt: null }, select: { id: true, name: true } }) : null;
      await audit(tx, access, { action: 'einvoice.document_read', entityType: 'BUSINESS', entityId: businessId, meta: { via, lines: draft.lines.length, documentNo: draft.documentNo } });
      return { via, model, durationMs, draft: warningsShown(draft), party, businessCurrency: currency, currencyMismatch: currencyDiffers(draft.currency, currency), suggestedRate: rateHint(draft.exchangeRate, currency) };
    });
  }

  /** Formdaki dövizli belgenin tutarları; toplu aktarmayla aynı kur ve yuvarlama. */
  convertAmounts(access: Access, dto: ConvertAmountsDto) {
    requireAny(access, CONVERTERS);
    return this.db.run(access, async (tx) => {
      const { currency } = await this.assertBusiness(tx, access, dto.businessId, CONVERTERS);
      const rate = documentRate(dto.currency, currency, dto);
      return {
        businessCurrency: currency,
        exchangeRate: rate,
        lines: dto.lines.map((l) => convertLineAmounts({ unitPrice: l.unitPrice, discount: l.discount ?? 0 }, rate)),
        discount: Math.round((dto.discount ?? 0) * rate),
        expectedTotal: dto.expectedTotal == null ? null : Math.round(dto.expectedTotal * rate),
      };
    });
  }
}
