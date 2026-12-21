/**
 * Seçili adisyonların e-Adisyon XML arşivi (u-muhasebe A1).
 *
 * Kasada kapanmış adisyonlar GİB e-Adisyon (UBL-TR 2.1, profil EADISYON)
 * düzeninde XML olarak indirilir. Bu bir arşiv kopyasıdır: hiçbir yere
 * iletilmez, imzasızdır ve paketteki BENIOKU.txt bunu açıkça yazar.
 * İletim, ÖKC/e-Adisyon entegratörü üzerinden ayrı yürür (kodla kapanmaz).
 */
import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Injectable, NotFoundException, Post, Res } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, Tx } from '../db/prisma.service';
import { buildZip } from '../pos-hub/zip';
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

  private async build(tx: Tx, access: Access, ids: string[]) {
    const sales = await tx.sale.findMany({
      where: { id: { in: ids } },
      include: {
        items: { select: { name: true, quantity: true, unitPrice: true, total: true, taxRateBp: true, discountTotal: true, treat: true } },
        payments: { select: { method: true, amount: true } },
        branch: { select: { id: true, name: true, businessId: true, business: { select: { name: true, legalName: true, taxNumber: true, taxOffice: true, address: true } } } },
      },
      orderBy: { soldAt: 'asc' },
    });
    if (sales.length !== ids.length) throw new NotFoundException('Seçilen adisyonlardan biri bulunamadı.');
    for (const s of sales) {
      if (!access.coversBranch('SALES_VIEW', { id: s.branch.id, businessId: s.branch.businessId })) throw new ForbiddenException('Seçilen adisyonlardan biri yetki alanınızda değil.');
    }
    const usable = sales.filter((s) => s.status === 'COMPLETED');
    if (!usable.length) throw new BadRequestException('Seçilenler arasında kapanmış adisyon yok (iptal ve açık adisyonlar alınmaz).');
    const used = new Set<string>();
    const entries = usable.map((s) => {
      const no = s.receiptNo || s.externalId;
      let name = adisyonFileName(no, s.id);
      if (used.has(name)) name = adisyonFileName(`${no}_${s.id.slice(0, 8)}`, s.id);
      used.add(name);
      const b = s.branch.business;
      const xml = eAdisyonXml({
        id: s.id,
        no,
        issuedAt: s.closedAt ?? s.soldAt,
        type: s.type as 'SALE' | 'RETURN',
        tableName: s.tableName,
        guestCount: s.guestCount,
        staffName: s.staffName,
        seller: { name: b.legalName || b.name, taxNumber: b.taxNumber, taxOffice: b.taxOffice, address: b.address, branchName: s.branch.name },
        items: s.items.map((i) => ({ ...i, quantity: Number(i.quantity) })),
        payments: s.payments,
      });
      return { name, data: Buffer.from(xml, 'utf8') };
    });
    const skipped = sales.length - usable.length;
    const body = buildZip([{ name: 'BENIOKU.txt', data: Buffer.from(README, 'utf8') }, ...entries]);
    return { filename: `e-adisyon-arsiv-${new Date().toISOString().slice(0, 10)}.zip`, body, meta: { count: entries.length, skipped, transmitted: false } };
  }
}

export class EAdisyonDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(E_ADISYON_MAX) @IsUUID('all', { each: true }) ids!: string[];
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
}
