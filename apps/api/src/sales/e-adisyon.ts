/**
 * Seçili adisyonların e-Adisyon XML arşivi (u-muhasebe A1).
 *
 * Kasada kapanmış adisyonlar GİB e-Adisyon (UBL-TR 2.1, profil EADISYON)
 * düzeninde XML olarak indirilir. Bu bir arşiv kopyasıdır: hiçbir yere
 * iletilmez, imzasızdır ve paketteki BENIOKU.txt bunu açıkça yazar.
 * İletim, ÖKC/e-Adisyon entegratörü üzerinden ayrı yürür (kodla kapanmaz).
 */
import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Injectable, NotFoundException, Post, Res } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../access/access';
import { entryTotals, flatten, JournalEntry, mapKey, sapCheck, sapColumns, systemAccount, trialBalance } from '../accounting/accounting';
import { loadMaps } from '../accounting/journal';
import { ticketEntry } from '../accounting/ticket-journal';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, Tx } from '../db/prisma.service';
import { fileSlug, PDF_MIME, pdfMoney, PdfReport } from '../pdf/pdf';
import { buildZip } from '../pos-hub/zip';
import { XLSX_MIME } from '../stock/stock-products.service';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { tmsg } from '../i18n/msg';

export const E_ADISYON_MAX = 200;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] as string);
const amt = (kurus: number) => (kurus / 100).toFixed(2);
const qty = (q: number) => (Math.round(q * 1000) / 1000).toString();

export interface AdisyonInput {
  id: string;
  no: string;
  issuedAt: Date;
  type: 'SALE' | 'RETURN';
  tableName: string | null;
  guestCount: number | null;
  staffName: string | null;
  seller: { name: string; taxNumber: string | null; taxOffice: string | null; address: string | null; branchName: string };
  items: { name: string; quantity: number; unitPrice: number; total: number; taxRateBp: number | null; discountTotal: number; treat: boolean }[];
  payments: { method: string; amount: number }[];
}

const PAYMENT_CODE: Record<string, string> = { CASH: '10', CARD: '48', MEAL_CARD: '48', MOBILE: '42', ONLINE: '48', ACCOUNT: '1', OTHER: 'ZZZ' };

/** Türkiye saatiyle tarih ve saat. */
function trParts(d: Date) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
  const g = (t: string) => f.find((p) => p.type === t)?.value ?? '00';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}:${g('second')}` };
}

/** Bir adisyonun e-Adisyon XML'i (UBL-TR, imzasız arşiv kopyası). */
export function eAdisyonXml(a: AdisyonInput): string {
  const { date, time } = trParts(a.issuedAt);
  const lines = a.items.filter((i) => !i.treat && i.total > 0);
  const taxes = new Map<number, { base: number; vat: number }>();
  const lineXml = lines.map((l, i) => {
    const bp = l.taxRateBp ?? 0;
    const net = Math.round((l.total * 10_000) / (10_000 + bp));
    const vat = l.total - net;
    const t = taxes.get(bp) ?? { base: 0, vat: 0 };
    t.base += net;
    t.vat += vat;
    taxes.set(bp, t);
    return [
      '  <cac:InvoiceLine>',
      `    <cbc:ID>${i + 1}</cbc:ID>`,
      `    <cbc:InvoicedQuantity unitCode="C62">${qty(l.quantity)}</cbc:InvoicedQuantity>`,
      `    <cbc:LineExtensionAmount currencyID="TRY">${amt(net)}</cbc:LineExtensionAmount>`,
      ...(l.discountTotal > 0 ? [`    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount currencyID="TRY">${amt(l.discountTotal)}</cbc:Amount></cac:AllowanceCharge>`] : []),
      `    <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${amt(vat)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${amt(net)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${amt(vat)}</cbc:TaxAmount><cbc:Percent>${bp / 100}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>`,
      `    <cac:Item><cbc:Name>${esc(l.name)}</cbc:Name></cac:Item>`,
      `    <cac:Price><cbc:PriceAmount currencyID="TRY">${amt(l.unitPrice)}</cbc:PriceAmount></cac:Price>`,
      '  </cac:InvoiceLine>',
    ].join('\n');
  });
  const base = [...taxes.values()].reduce((s, t) => s + t.base, 0);
  const vat = [...taxes.values()].reduce((s, t) => s + t.vat, 0);
  const notes = [
    'Arşiv kopyası: GİB’e iletilmedi, imzasızdır.',
    ...(a.tableName ? [`Masa: ${a.tableName}`] : []),
    ...(a.guestCount ? [`Kişi: ${a.guestCount}`] : []),
    ...(a.staffName ? [`Garson: ${a.staffName}`] : []),
  ];
  const s = a.seller;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
    '  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>',
    '  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>',
    '  <cbc:ProfileID>EADISYON</cbc:ProfileID>',
    `  <cbc:ID>${esc(a.no)}</cbc:ID>`,
    '  <cbc:CopyIndicator>true</cbc:CopyIndicator>',
    `  <cbc:UUID>${a.id}</cbc:UUID>`,
    `  <cbc:IssueDate>${date}</cbc:IssueDate>`,
    `  <cbc:IssueTime>${time}</cbc:IssueTime>`,
    `  <cbc:InvoiceTypeCode>${a.type === 'RETURN' ? 'IADE' : 'SATIS'}</cbc:InvoiceTypeCode>`,
    ...notes.map((n) => `  <cbc:Note>${esc(n)}</cbc:Note>`),
    '  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>',
    `  <cbc:LineCountNumeric>${lines.length}</cbc:LineCountNumeric>`,
    '  <cac:AccountingSupplierParty><cac:Party>',
    ...(s.taxNumber ? [`    <cac:PartyIdentification><cbc:ID schemeID="${s.taxNumber.length === 11 ? 'TCKN' : 'VKN'}">${esc(s.taxNumber)}</cbc:ID></cac:PartyIdentification>`] : []),
    `    <cac:PartyName><cbc:Name>${esc(s.name)}</cbc:Name></cac:PartyName>`,
    `    <cac:PostalAddress><cbc:StreetName>${esc(s.address ?? '')}</cbc:StreetName><cbc:BuildingName>${esc(s.branchName)}</cbc:BuildingName><cac:Country><cbc:Name>Türkiye</cbc:Name></cac:Country></cac:PostalAddress>`,
    ...(s.taxOffice ? [`    <cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>${esc(s.taxOffice)}</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme>`] : []),
    '  </cac:Party></cac:AccountingSupplierParty>',
    ...a.payments.filter((p) => p.amount > 0).map((p) => `  <cac:PaymentMeans><cbc:PaymentMeansCode>${PAYMENT_CODE[p.method] ?? 'ZZZ'}</cbc:PaymentMeansCode><cbc:InstructionNote>${esc(p.method)} ${amt(p.amount)}</cbc:InstructionNote></cac:PaymentMeans>`),
    `  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${amt(vat)}</cbc:TaxAmount>${[...taxes.entries()].sort((x, y) => x[0] - y[0]).map(([bp, t]) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${amt(t.base)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${amt(t.vat)}</cbc:TaxAmount><cbc:Percent>${bp / 100}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join('')}</cac:TaxTotal>`,
    '  <cac:LegalMonetaryTotal>',
    `    <cbc:LineExtensionAmount currencyID="TRY">${amt(base)}</cbc:LineExtensionAmount>`,
    `    <cbc:TaxExclusiveAmount currencyID="TRY">${amt(base)}</cbc:TaxExclusiveAmount>`,
    `    <cbc:TaxInclusiveAmount currencyID="TRY">${amt(base + vat)}</cbc:TaxInclusiveAmount>`,
    `    <cbc:PayableAmount currencyID="TRY">${amt(base + vat)}</cbc:PayableAmount>`,
    '  </cac:LegalMonetaryTotal>',
    ...lineXml,
    '</Invoice>',
    '',
  ].join('\n');
}

/** Dosya adı: güvenli karakterler. */
export const adisyonFileName = (no: string, id: string) => `${(no || id).replace(/[^0-9A-Za-z._-]+/g, '_').slice(0, 60) || id}.xml`;

// --- k5-kapanis 6: e-Adisyon PDF'i ve SAP Excel'i ---

const PDF_NOTE = 'Arşiv kopyası: GİB’e iletilmedi, imzasızdır';
const PAYMENT_TEXT: Record<string, string> = { CASH: 'Nakit', CARD: 'Kart', MEAL_CARD: 'Yemek kartı', MOBILE: 'Mobil ödeme', ONLINE: 'Çevrim içi', ACCOUNT: 'Cari', OTHER: 'Diğer' };

/** XML ile aynı hesap: ikramsız, sıfırdan büyük kalemlerin KDV'si orana göre. */
export function adisyonTotals(a: Pick<AdisyonInput, 'items'>) {
  const lines = a.items.filter((i) => !i.treat && i.total > 0);
  const taxes = new Map<number, { base: number; vat: number }>();
  for (const l of lines) {
    const bp = l.taxRateBp ?? 0;
    const net = Math.round((l.total * 10_000) / (10_000 + bp));
    const t = taxes.get(bp) ?? { base: 0, vat: 0 };
    t.base += net;
    t.vat += l.total - net;
    taxes.set(bp, t);
  }
  const base = [...taxes.values()].reduce((s, t) => s + t.base, 0);
  const vat = [...taxes.values()].reduce((s, t) => s + t.vat, 0);
  return { lines, taxes: [...taxes.entries()].sort((x, y) => x[0] - y[0]).map(([bp, t]) => ({ bp, ...t })), base, vat, total: base + vat };
}

/** Bir adisyonun PDF sayfası (birleşik PDF'te her adisyon yeni sayfadan başlar). */
function writeAdisyonPage(pdf: PdfReport, a: AdisyonInput) {
  const { date, time } = trParts(a.issuedAt);
  const t = adisyonTotals(a);
  pdf.heading(`${a.type === 'RETURN' ? 'İade e-Adisyon' : 'e-Adisyon'} ${a.no}`);
  pdf.keyValues([
    ['Satıcı', a.seller.name],
    ['Şube', a.seller.branchName],
    ['VKN/TCKN', a.seller.taxNumber ?? '–'],
    ['Vergi dairesi', a.seller.taxOffice ?? '–'],
    ['Tarih', `${date.split('-').reverse().join('.')} ${time}`],
    ['Belge türü', a.type === 'RETURN' ? 'İade' : 'Satış'],
    ['Masa', a.tableName ?? '–'],
    ['Kişi', a.guestCount ? String(a.guestCount) : '–'],
    ['Garson', a.staffName ?? '–'],
    ['Belge kimliği', a.id],
  ]);
  if (a.seller.address) pdf.paragraph(a.seller.address, { muted: true });
  type Line = (typeof t.lines)[number];
  pdf.table<Line>(
    [
      { header: 'Ürün', width: 150, value: (l) => l.name },
      { header: 'Miktar', width: 40, align: 'right', value: (l) => qty(l.quantity) },
      { header: 'Birim fiyat', width: 60, align: 'right', value: (l) => pdfMoney(l.unitPrice) },
      { header: 'İndirim', width: 50, align: 'right', value: (l) => (l.discountTotal ? pdfMoney(l.discountTotal) : '') },
      { header: 'KDV', width: 32, align: 'right', value: (l) => `%${(l.taxRateBp ?? 0) / 100}` },
      { header: 'Tutar', width: 60, align: 'right', value: (l) => pdfMoney(l.total) },
    ],
    t.lines,
    { empty: 'Ücretli kalem yok.' },
  );
  pdf.table<(typeof t.taxes)[number]>(
    [
      { header: 'KDV oranı', width: 60, value: (x) => `%${x.bp / 100}` },
      { header: 'Matrah', width: 80, align: 'right', value: (x) => pdfMoney(x.base) },
      { header: 'KDV', width: 80, align: 'right', value: (x) => pdfMoney(x.vat) },
    ],
    t.taxes,
    { totals: ['Toplam', pdfMoney(t.base), pdfMoney(t.vat)] },
  );
  pdf.keyValues([
    ['Ödenecek tutar (KDV dahil)', pdfMoney(t.total)],
    ['Ödemeler', a.payments.filter((p) => p.amount > 0).map((p) => `${PAYMENT_TEXT[p.method] ?? p.method} ${pdfMoney(p.amount)}`).join(', ') || '–'],
  ]);
  pdf.paragraph(`${PDF_NOTE}. Resmî belge yerine geçmez; iletim ÖKC/e-Adisyon entegratörü üzerinden ayrıca yapılır.`, { muted: true, size: 7.5 });
}

/** Adisyonları tek PDF'e yazar (her biri ayrı sayfa). */
export async function eAdisyonPdf(list: AdisyonInput[], now = new Date()): Promise<Buffer> {
  const pdf = new PdfReport({
    title: list.length === 1 ? `e-Adisyon ${list[0].no}` : `e-Adisyon arşiv kopyaları (${list.length})`,
    subtitle: 'Seçilen kapanmış adisyonlar',
    meta: [['Satıcı', [...new Set(list.map((a) => a.seller.name))].join(', ')]],
    footerNote: PDF_NOTE,
    generatedAt: now,
    timeZone: 'Europe/Istanbul',
  });
  list.forEach((a, i) => {
    if (i > 0) pdf.addPage();
    writeAdisyonPage(pdf, a);
  });
  return pdf.toBuffer();
}

export const EADISYON_PDF_MODES = ['merged', 'zip'] as const;
export type EAdisyonPdfMode = (typeof EADISYON_PDF_MODES)[number];

const README = [
  'Bu paket işletmekontrol panelinden seçilen adisyonların e-Adisyon (UBL-TR, EADISYON profili) XML arşiv kopyalarıdır.',
  'Dosyalar GİB’e iletilmemiştir ve mali mühür ya da imza taşımaz; resmî belge yerine geçmez.',
  'İptal edilmiş ve açık adisyonlar pakete alınmaz.',
  '',
].join('\r\n');

@Injectable()
export class EAdisyonService {
  constructor(private readonly db: PrismaService) {}

  /** Seçili adisyonların arşiv paketi. Kapsam dışı adisyon 403; iptal ve açık adisyon pakete alınmaz, sayısı yanıtta döner. */
  archive(access: Access, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) throw new BadRequestException('En az bir adisyon seçin.');
    if (unique.length > E_ADISYON_MAX) throw new BadRequestException(tmsg('Bir pakette en çok {sayi} adisyon olabilir.', { sayi: E_ADISYON_MAX }));
    return this.db.run(access, async (tx) => this.build(tx, access, unique));
  }

  /** Seçili adisyonları yükler ve kapsamı denetler; kapanmış olanları döndürür (k5: XML, PDF ve SAP aynı denetimi kullanır). */
  private async load(tx: Tx, access: Access, ids: string[], extraPermission?: string) {
    const sales = await tx.sale.findMany({
      where: { id: { in: ids } },
      include: {
        items: { orderBy: { lineNo: 'asc' }, select: { name: true, quantity: true, unitPrice: true, total: true, taxRateBp: true, discountTotal: true, treat: true, nonRevenue: true } },
        payments: { select: { method: true, amount: true } },
        branch: { select: { id: true, name: true, businessId: true, business: { select: { name: true, legalName: true, taxNumber: true, taxOffice: true, address: true } } } },
      },
      orderBy: { soldAt: 'asc' },
    });
    if (sales.length !== ids.length) throw new NotFoundException('Seçilen adisyonlardan biri bulunamadı.');
    for (const s of sales) {
      const ref = { id: s.branch.id, businessId: s.branch.businessId };
      if (!access.coversBranch('SALES_VIEW', ref)) throw new ForbiddenException('Seçilen adisyonlardan biri yetki alanınızda değil.');
      if (extraPermission && !access.coversBranch(extraPermission, ref)) throw new ForbiddenException('Muhasebe aktarımı için seçilen adisyonların şubesinde finans görme yetkiniz olmalı.');
    }
    const usable = sales.filter((s) => s.status === 'COMPLETED');
    if (!usable.length) throw new BadRequestException('Seçilenler arasında kapanmış adisyon yok (iptal ve açık adisyonlar alınmaz).');
    return { usable, skipped: sales.length - usable.length };
  }

  private static input(s: Awaited<ReturnType<EAdisyonService['load']>>['usable'][number]): AdisyonInput {
    const b = s.branch.business;
    return {
      id: s.id,
      no: s.receiptNo || s.externalId,
      issuedAt: s.closedAt ?? s.soldAt,
      type: s.type as 'SALE' | 'RETURN',
      tableName: s.tableName,
      guestCount: s.guestCount,
      staffName: s.staffName,
      seller: { name: b.legalName || b.name, taxNumber: b.taxNumber, taxOffice: b.taxOffice, address: b.address, branchName: s.branch.name },
      items: s.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), unitPrice: i.unitPrice, total: i.total, taxRateBp: i.taxRateBp, discountTotal: i.discountTotal, treat: i.treat })),
      payments: s.payments,
    };
  }

  /** Aynı adlı dosyaları ayırır. */
  private static names(list: AdisyonInput[], ext: 'xml' | 'pdf') {
    const used = new Set<string>();
    return list.map((a) => {
      let name = adisyonFileName(a.no, a.id);
      if (used.has(name)) name = adisyonFileName(`${a.no}_${a.id.slice(0, 8)}`, a.id);
      used.add(name);
      return ext === 'xml' ? name : name.replace(/\.xml$/, '.pdf');
    });
  }

  private async build(tx: Tx, access: Access, ids: string[]) {
    const { usable, skipped } = await this.load(tx, access, ids);
    const list = usable.map((s) => EAdisyonService.input(s));
    const names = EAdisyonService.names(list, 'xml');
    const entries = list.map((a, i) => ({ name: names[i], data: Buffer.from(eAdisyonXml(a), 'utf8') }));
    const body = buildZip([{ name: 'BENIOKU.txt', data: Buffer.from(README, 'utf8') }, ...entries]);
    return { filename: `e-adisyon-arsiv-${new Date().toISOString().slice(0, 10)}.zip`, body, meta: { count: entries.length, skipped, transmitted: false } };
  }

  private static check(ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) throw new BadRequestException('En az bir adisyon seçin.');
    if (unique.length > E_ADISYON_MAX) throw new BadRequestException(tmsg('Bir pakette en çok {sayi} adisyon olabilir.', { sayi: E_ADISYON_MAX }));
    return unique;
  }

  /**
   * k5-kapanis 6a: seçili kapanmış adisyonların PDF'i. Tek adisyon tek PDF;
   * birden çoksa `merged` (varsayılan) her adisyonu ayrı sayfada tek PDF'te,
   * `zip` her adisyonu ayrı PDF olarak BENIOKU.txt ile paketler.
   */
  async pdf(access: Access, ids: string[], mode: EAdisyonPdfMode = 'merged') {
    const unique = EAdisyonService.check(ids);
    const { usable, skipped } = await this.db.run(access, (tx) => this.load(tx, access, unique));
    const list = usable.map((s) => EAdisyonService.input(s));
    const day = new Date().toISOString().slice(0, 10);
    const meta = { count: list.length, skipped, transmitted: false, format: 'pdf', mode: list.length === 1 ? 'single' : mode };
    if (list.length === 1) {
      return { filename: EAdisyonService.names(list, 'pdf')[0], mime: PDF_MIME, body: await eAdisyonPdf(list), meta };
    }
    if (mode === 'zip') {
      const names = EAdisyonService.names(list, 'pdf');
      const files = [];
      for (let i = 0; i < list.length; i++) files.push({ name: names[i], data: await eAdisyonPdf([list[i]]) });
      const body = buildZip([{ name: 'BENIOKU.txt', data: Buffer.from(README.replace('XML arşiv kopyalarıdır', 'PDF arşiv kopyalarıdır'), 'utf8') }, ...files]);
      return { filename: `e-adisyon-pdf-${day}.zip`, mime: 'application/zip', body, meta };
    }
    return { filename: `e-adisyon-${day}.pdf`, mime: PDF_MIME, body: await eAdisyonPdf(list), meta };
  }

  /**
   * k5-kapanis 6b: seçili kapanmış adisyonların SAP toplu kayıt yükleme
   * şablonu (Excel). Muhasebe aktarımındaki SAP düzeni ve adisyon fişi
   * (ticketEntry) aynen kullanılır; hesap kodları işletmenin hesap planı
   * eşlemesinden gelir. Yevmiye aktarımı gibi FINANCE_VIEW de ister.
   */
  async sap(access: Access, ids: string[], companyCode?: string) {
    const unique = EAdisyonService.check(ids);
    const { entries, skipped, noRevenue } = await this.db.run(access, async (tx) => {
      const { usable, skipped } = await this.load(tx, access, unique, 'FINANCE_VIEW');
      const maps = new Map<string, Awaited<ReturnType<typeof loadMaps>>>();
      const out: JournalEntry[] = [];
      let noRevenue = 0;
      for (const s of usable) {
        const businessId = s.branch.businessId;
        if (!maps.has(businessId)) maps.set(businessId, await loadMaps(tx, businessId));
        const m = maps.get(businessId)!;
        const vatAccount = (rate: number) => {
          const v = m.get(mapKey('VAT_OUT', String(rate)));
          if (v) return { code: v.code, name: v.name ?? `KDV %${rate}` };
          const sys = systemAccount(m, 'VAT_OUTPUT');
          return { code: sys.code, name: `${sys.name} %${rate}` };
        };
        const day = s.businessDate ? s.businessDate.toISOString().slice(0, 10) : trParts(s.closedAt ?? s.soldAt).date;
        const e = ticketEntry(
          { id: s.id, receiptNo: s.receiptNo, externalId: s.externalId, day, type: s.type as 'SALE' | 'RETURN', branchName: s.branch.name, tableName: s.tableName, items: s.items, payments: s.payments },
          m,
          vatAccount,
        );
        if (e) out.push({ ...e, no: out.length + 1 });
        else noRevenue++;
      }
      return { entries: out, skipped, noRevenue };
    });
    if (!entries.length) throw new BadRequestException('Seçilen adisyonlarda muhasebeye yazılacak tahsilat yok.');
    const columns = sapColumns(companyCode);
    const rows = flatten(entries);
    const check = sapCheck(entries);
    const trial = trialBalance(entries);
    const totals = entries.reduce((s, e) => {
      const t = entryTotals(e);
      return { debit: s.debit + t.debit, credit: s.credit + t.credit };
    }, { debit: 0, credit: 0 });
    const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
    const checkSheet: XlsxCell[][] = [
      ['Belge no (geçici)', 'Referans', 'Tarih', 'Kalem sayısı', 'Borç (TL)', 'Alacak (TL)', 'Dengeli', '999 kalem sınırı', 'Kırpılan alanlar'],
      ...check.rows.map((r) => [r.no, r.documentNo, r.date, r.items, r.debit / 100, r.credit / 100, r.balanced ? 'Evet' : 'Hayır', r.overItemLimit ? 'Aşıyor' : 'Uygun', r.truncated.join(', ')]),
      [],
      ...(check.warnings.length ? check.warnings.map((w) => [w]) : [['Bütün belgeler dengeli, kalem sınırı içinde ve alan uzunluklarına uygun.']]),
      ...(skipped ? [[`${skipped} iptal ya da açık adisyon alınmadı.`]] : []),
      ...(noRevenue ? [[`${noRevenue} adisyonda ciroya giren tahsilat yok (ödenmedi, personel ya da sadakat puanı); fiş yazılmadı.`]] : []),
    ];
    const trialSheet: XlsxCell[][] = [['Hesap kodu', 'Hesap adı', 'Borç (TL)', 'Alacak (TL)', 'Bakiye (TL)'], ...trial.map((t) => [t.code, t.name, t.debit / 100, t.credit / 100, t.balance / 100]), ['Toplam', '', totals.debit / 100, totals.credit / 100, (totals.debit - totals.credit) / 100]];
    const body = buildXlsx([
      { name: 'SAP', rows: sheet, widths: columns.map((c) => Math.max(12, c.header.length + 4)) },
      { name: 'SAP denetimi', rows: checkSheet, widths: [16, 18, 12, 12, 14, 14, 10, 16, 20] },
      { name: 'Hesap özeti', rows: trialSheet, widths: [14, 34, 16, 16, 16] },
    ]);
    return {
      filename: `e-adisyon-sap-${new Date().toISOString().slice(0, 10)}.xlsx`,
      mime: XLSX_MIME,
      body,
      meta: { count: entries.length, skipped: skipped + noRevenue, layout: 'SAP', rows: rows.length, sapWarnings: check.warnings.length, format: 'xlsx' },
    };
  }
}

export class EAdisyonDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(E_ADISYON_MAX) @IsUUID('all', { each: true }) ids!: string[];
}

export class EAdisyonPdfDto extends EAdisyonDto {
  /** Birden çok adisyonda: tek birleşik PDF (merged, varsayılan) ya da her biri ayrı PDF olan zip. */
  @IsOptional() @IsIn(EADISYON_PDF_MODES) mode?: EAdisyonPdfMode;
}

export class EAdisyonSapDto extends EAdisyonDto {
  /** SAP şirket kodu (BUKRS, en çok 4 karakter; varsayılan 1000). */
  @IsOptional() @Matches(/^[A-Za-z0-9]{1,4}$/, { message: 'SAP şirket kodu en çok 4 harf ya da rakam olmalı.' }) companyCode?: string;
}

/** Fiş listesinden seçili adisyonları e-Adisyon XML arşivi olarak indirme. */
@Controller('sales')
@RequirePermission('SALES_VIEW')
export class EAdisyonController {
  constructor(
    private readonly svc: EAdisyonService,
    private readonly audit: AuditService,
  ) {}

  @Post('receipts/e-adisyon')
  @HttpCode(200)
  async archive(@CurrentAccess() access: Access, @Body() dto: EAdisyonDto, @Res() res: Response) {
    const file = await this.svc.archive(access, dto.ids);
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'sales-e-adisyon', meta: file.meta });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Skipped', String(file.meta.skipped));
    res.send(file.body);
  }

  /** k5-kapanis 6a: e-Adisyon PDF'i (tek, birleşik ya da zip). */
  @Post('receipts/e-adisyon/pdf')
  @HttpCode(200)
  async pdf(@CurrentAccess() access: Access, @Body() dto: EAdisyonPdfDto, @Res() res: Response) {
    const file = await this.svc.pdf(access, dto.ids, dto.mode);
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'sales-e-adisyon-pdf', meta: file.meta });
    this.send(res, file);
  }

  /** k5-kapanis 6b: SAP toplu kayıt şablonu (Excel). */
  @Post('receipts/e-adisyon/sap')
  @HttpCode(200)
  async sap(@CurrentAccess() access: Access, @Body() dto: EAdisyonSapDto, @Res() res: Response) {
    const file = await this.svc.sap(access, dto.ids, dto.companyCode);
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'sales-e-adisyon-sap', meta: file.meta });
    this.send(res, file);
  }

  private send(res: Response, file: { filename: string; mime: string; body: Buffer; meta: { skipped: number } }) {
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Skipped', String(file.meta.skipped));
    res.send(file.body);
  }
}
