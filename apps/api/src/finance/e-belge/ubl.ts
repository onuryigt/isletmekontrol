/**
 * UBL-TR e-Fatura okuyucu (55. aşama). Saf mantık, dış bağımlılık yok.
 *
 * Entegratör bağlı olmasa da e-Fatura XML'i her zaman bununla okunur:
 * elle yüklenen dosya, entegratörden gelen belge ve fatura formundaki
 * "XML'den aktar" aynı yoldan geçer.
 *
 * Yalnızca iyi biçimli XML okunur. DOCTYPE ve dış varlık (entity) kabul
 * edilmez: XML üzerinden dosya okuma ya da bellek şişirme denemelerine
 * kapalıdır. Ad alanı önekleri (cbc:, cac:) eşlemede yok sayılır.
 */
import { currencyWarning } from './document-currency';

export interface XmlNode {
  /** Önek atılmış ad (ör. "InvoiceLine"). */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export class UblError extends Error {}

const MAX_DEPTH = 200;

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const localName = (qname: string) => {
  const i = qname.indexOf(':');
  return i >= 0 ? qname.slice(i + 1) : qname;
};

/** Küçük, kuralcı bir XML ayrıştırıcı. Hatalı belgede `UblError` fırlatır. */
export function parseXml(input: string): XmlNode {
  const src = input.replace(/^﻿/, '');
  let i = 0;
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const fail = (msg: string): never => {
    throw new UblError(msg);
  };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      stack[stack.length - 1].text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end < 0) fail('XML bildirimi kapanmamış.');
      i = end + 2;
    } else if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end < 0) fail('XML yorumu kapanmamış.');
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end < 0) fail('CDATA bölümü kapanmamış.');
      stack[stack.length - 1].text += src.slice(lt + 9, end);
      i = end + 3;
    } else if (src.startsWith('<!', lt)) {
      fail('DOCTYPE ya da varlık tanımı içeren XML kabul edilmez.');
    } else if (src.startsWith('</', lt)) {
      const end = src.indexOf('>', lt + 2);
      if (end < 0) fail('Kapanış etiketi bitmemiş.');
      const name = localName(src.slice(lt + 2, end).trim());
      const top = stack.pop();
      if (!top || top === root || top.name !== name) fail(`Etiketler eşleşmiyor (${name}).`);
      i = end + 1;
    } else {
      // Açılış etiketi: tırnak içindeki ">" etiketi bitirmez.
      let j = lt + 1;
      let quote: string | null = null;
      for (; j < src.length; j++) {
        const c = src[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      if (j >= src.length) fail('Etiket bitmemiş.');
      let body = src.slice(lt + 1, j);
      const selfClosing = body.endsWith('/');
      if (selfClosing) body = body.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) fail('Etiket adı okunamadı.');
      const node: XmlNode = { name: localName(m![1]), attrs: {}, children: [], text: '' };
      const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      const rest = body.slice(m![1].length);
      while ((a = attrRe.exec(rest))) node.attrs[localName(a[1])] = decodeEntities(a[3] ?? a[4] ?? '');
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) {
        stack.push(node);
        if (stack.length > MAX_DEPTH) fail('XML çok derin.');
      }
      i = j + 1;
    }
  }
  if (stack.length !== 1) fail('XML eksik: kapanmamış etiket var.');
  const top = root.children[0];
  if (!top) fail('XML boş.');
  return top!;
}

const child = (n: XmlNode | undefined, ...path: string[]): XmlNode | undefined => {
  let cur = n;
  for (const p of path) {
    cur = cur?.children.find((c) => c.name === p);
    if (!cur) return undefined;
  }
  return cur;
};
const children = (n: XmlNode | undefined, name: string) => (n ? n.children.filter((c) => c.name === name) : []);
const text = (n: XmlNode | undefined, ...path: string[]) => {
  const v = child(n, ...path)?.text.trim();
  return v ? v : null;
};

/** "1234.5" (TL) -> 123450 (kuruş). Ondalık kayan sayı kullanmadan, yarım yukarı yuvarlar. */
export function amountToKurus(value: string | null | undefined, decimals = 0): number | null {
  if (value === null || value === undefined) return null;
  const v = value.trim().replace(',', '.');
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(v);
  if (!m) return null;
  const neg = m[1] === '-';
  const frac = (m[3] ?? '').padEnd(2 + decimals + 1, '0');
  const keep = BigInt(m[2] + frac.slice(0, 2 + decimals));
  const roundUp = Number(frac[2 + decimals]) >= 5 ? 1n : 0n;
  const scaled = Number(keep + roundUp) / 10 ** decimals;
  return neg ? -scaled : scaled;
}

const qty = (value: string | null): number => {
  if (!value) return 0;
  const n = Number(value.trim().replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
};

/** UBL (UN/ECE Rec 20) birim kodları için okunur ad. */
export const UNIT_CODE_LABEL: Record<string, string> = {
  C62: 'Adet',
  NIU: 'Adet',
  H87: 'Adet',
  EA: 'Adet',
  KGM: 'Kg',
  GRM: 'Gr',
  LTR: 'Lt',
  MLT: 'Ml',
  MTR: 'Metre',
  MTK: 'm²',
  MTQ: 'm³',
  BX: 'Kutu',
  PA: 'Paket',
  PK: 'Paket',
  CS: 'Koli',
  CT: 'Karton',
  SET: 'Takım',
  PR: 'Çift',
  BO: 'Şişe',
  CA: 'Teneke',
  TNE: 'Ton',
  DAY: 'Gün',
  MON: 'Ay',
  HUR: 'Saat',
};

export interface ParsedLine {
  name: string;
  sellerCode: string | null;
  barcode: string | null;
  quantity: number;
  unitCode: string | null;
  unit: string;
  /** Kuruş, iki ondalık, KDV hariç. */
  unitPrice: number;
  vatRate: number;
  /** Belgedeki oran kesirliydi (ör. %5,5); fatura satırı tam oran tutar. */
  vatRounded?: boolean;
  /** Satır iskontosu (kuruş). */
  discount: number;
  /** KDV hariç satır tutarı (kuruş). */
  lineTotal: number;
  withholdingCode?: string | null;
  withholdingRate?: number | null;
  exemptionCode?: string | null;
}

export interface ParsedEInvoice {
  uuid: string;
  documentNo: string;
  issueDate: string;
  dueDate: string | null;
  profile: string | null;
  typeCode: string | null;
  isReturn: boolean;
  currency: string;
  /** Belgede yazan kur (1 birim belge parası = ? TL). */
  exchangeRate?: number | null;
  senderTaxId: string;
  senderName: string;
  senderTaxOffice: string | null;
  senderAddress: string | null;
  senderCity: string | null;
  senderEmail: string | null;
  senderPhone: string | null;
  receiverTaxId: string | null;
  lineTotal: number;
  taxTotal: number;
  payableAmount: number;
  /** Fatura geneli iskonto (kuruş). */
  allowanceTotal: number;
  paymentMeans: string | null;
  note: string | null;
  lines: ParsedLine[];
}

function partyTaxId(party: XmlNode | undefined): string | null {
  for (const pid of children(party, 'PartyIdentification')) {
    const idNode = child(pid, 'ID');
    const scheme = (idNode?.attrs.schemeID ?? '').toUpperCase();
    const v = idNode?.text.trim().replace(/\s/g, '');
    if (v && (scheme === 'VKN' || scheme === 'TCKN')) return v;
  }
  return null;
}

function partyName(party: XmlNode | undefined): string | null {
  const name = text(party, 'PartyName', 'Name');
  if (name) return name;
  const first = text(party, 'Person', 'FirstName');
  const family = text(party, 'Person', 'FamilyName');
  const person = [first, family].filter(Boolean).join(' ');
  return person || null;
}

const PAYMENT_CODE_LABEL: Record<string, string> = {
  '1': 'Belirtilmemiş',
  '10': 'Nakit',
  '20': 'Çek',
  '23': 'Banka çeki',
  '30': 'Havale',
  '31': 'Havale',
  '42': 'Banka hesabına ödeme',
  '48': 'Kredi kartı',
  '49': 'Otomatik ödeme',
  '54': 'Kredi kartı',
  '55': 'Banka kartı',
  '60': 'Senet',
  '97': 'Açık hesap',
  ZZZ: 'Diğer',
};

/** Ödeme şekli kodunun okunur adı (eşleme tablosunda bu ad görünür). */
export function paymentMeansLabel(code: string | null): string | null {
  if (!code) return null;
  return PAYMENT_CODE_LABEL[code] ? `${PAYMENT_CODE_LABEL[code]} (${code})` : code;
}

/** UBL-TR faturasını okur. Fatura olmayan ya da eksik belgede `UblError`. */
const rateOf = (v: string | null): number | null => {
  const n = v ? Number(v.replace(',', '.')) : 0;
  return Number.isFinite(n) && n > 0 && n <= 100_000 ? n : null;
};

interface Withholding { code: string; tenths: number; amount: number }

function withholdingsOf(node: XmlNode): Withholding[] {
  return children(node, 'WithholdingTaxTotal').flatMap((t) => children(t, 'TaxSubtotal')).flatMap((s) => {
    const code = text(s, 'TaxCategory', 'TaxScheme', 'TaxTypeCode')?.trim() ?? '';
    const tenths = Number((text(s, 'Percent') ?? '').replace(',', '.')) / 10;
    const amount = amountToKurus(text(s, 'TaxAmount'));
    return /^[68]\d{2}$/.test(code) && Number.isInteger(tenths) && tenths >= 1 && tenths <= 10 && (tenths === 10) === code.startsWith('8') && amount ? [{ code, tenths, amount }] : [];
  });
}

const exemptionOf = (node: XmlNode | undefined): string | null => {
  const codes = children(node, 'TaxTotal').flatMap((t) => children(t, 'TaxSubtotal')).map((s) => text(s, 'TaxCategory', 'TaxExemptionReasonCode')?.trim()).filter((c): c is string => !!c && /^[23]\d{2}$/.test(c));
  return new Set(codes).size === 1 ? codes[0] : null;
};

/**
 * Kalemlerin tevkifat ve istisna kodunu yazar. Kod kalemde değil yalnız belge toplamında yazıyorsa,
 * tevkifat tutarı tek bir kalem kümesiyle tutuyorsa ona yazılır; tutmuyorsa tahmin edilmez, taslakta tutar farkı uyarısı çıkar.
 */
function readVatCodes(doc: XmlNode, lines: ParsedLine[]) {
  const nodes = children(doc, 'InvoiceLine');
  const set = (l: ParsedLine, w: Withholding) => Object.assign(l, { withholdingCode: w.code, withholdingRate: w.tenths });
  lines.forEach((l, i) => {
    const own = withholdingsOf(nodes[i]);
    if (own.length === 1 && l.vatRate) set(l, own[0]);
  });
  const vatOf = (l: ParsedLine) => Math.round((l.lineTotal * l.vatRate) / 100);
  if (!lines.some((l) => l.withholdingCode))
    for (const w of withholdingsOf(doc)) {
      const free = lines.filter((l) => l.vatRate && !l.withholdingCode);
      const groups = [free, ...[...new Set(free.map((l) => l.vatRate))].map((r) => free.filter((l) => l.vatRate === r)), ...free.map((l) => [l])];
      const fits = new Map(groups.filter((g) => g.length && Math.abs((g.reduce((a, l) => a + vatOf(l), 0) * w.tenths) / 10 - w.amount) <= g.length).map((g) => [g.map((l) => lines.indexOf(l)).join(), g]));
      if (fits.size === 1) for (const l of [...fits.values()][0]) set(l, w);
    }
  const common = exemptionOf(doc);
  lines.forEach((l, i) => {
    if (!l.vatRate) l.exemptionCode = exemptionOf(nodes[i]) ?? common;
  });
}

export function parseUblInvoice(xml: string): ParsedEInvoice {
  const doc = parseXml(xml);
  if (doc.name !== 'Invoice') throw new UblError('Dosya bir UBL-TR e-Fatura değil (Invoice kökü bulunamadı).');
  const uuid = text(doc, 'UUID');
  const documentNo = text(doc, 'ID');
  const issueDate = text(doc, 'IssueDate');
  if (!uuid) throw new UblError('Faturanın ETTN (UUID) alanı boş.');
  if (!documentNo) throw new UblError('Faturanın numarası (ID) boş.');
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new UblError('Faturanın tarihi (IssueDate) okunamadı.');
  const supplier = child(doc, 'AccountingSupplierParty', 'Party');
  const customer = child(doc, 'AccountingCustomerParty', 'Party');
  const senderTaxId = partyTaxId(supplier);
  if (!senderTaxId) throw new UblError('Gönderenin VKN/TCKN bilgisi bulunamadı.');
  const senderName = partyName(supplier) ?? senderTaxId;
  const monetary = child(doc, 'LegalMonetaryTotal');
  const typeCode = text(doc, 'InvoiceTypeCode');
  const meansCode = text(doc, 'PaymentMeans', 'PaymentMeansCode');
  const dueDate = text(doc, 'PaymentMeans', 'PaymentDueDate');
  const notes = children(doc, 'Note')
    .map((n) => n.text.trim())
    .filter(Boolean);

  const lines: ParsedLine[] = children(doc, 'InvoiceLine').map((ln, idx) => {
    const item = child(ln, 'Item');
    const q = child(ln, 'InvoicedQuantity');
    const unitCode = q?.attrs.unitCode?.trim() || null;
    const quantity = qty(q?.text ?? null);
    const lineTotal = amountToKurus(text(ln, 'LineExtensionAmount')) ?? 0;
    const discount = children(ln, 'AllowanceCharge')
      .filter((ac) => text(ac, 'ChargeIndicator') === 'false')
      .reduce((s, ac) => s + (amountToKurus(text(ac, 'Amount')) ?? 0), 0);
    const priced = amountToKurus(text(ln, 'Price', 'PriceAmount'), 2);
    // Fiyat yoksa satır tutarından bulunur.
    const unitPrice = priced ?? (quantity > 0 ? Math.round(((lineTotal + discount) / quantity) * 100) / 100 : 0);
    const percent = text(ln, 'TaxTotal', 'TaxSubtotal', 'Percent');
    const exactVat = percent ? Number(percent.replace(',', '.')) : 0;
    const vatRate = Math.round(exactVat);
    const name = text(item, 'Name') ?? text(item, 'Description') ?? `${idx + 1}. kalem`;
    return {
      name: name.slice(0, 160),
      sellerCode: text(item, 'SellersItemIdentification', 'ID'),
      barcode: text(item, 'StandardItemIdentification', 'ID'),
      quantity,
      unitCode,
      unit: (unitCode && UNIT_CODE_LABEL[unitCode]) || unitCode || 'Adet',
      unitPrice,
      vatRate: Number.isFinite(vatRate) && vatRate >= 0 && vatRate <= 100 ? vatRate : 0,
      ...(Number.isFinite(exactVat) && vatRate !== exactVat ? { vatRounded: true } : {}),
      discount,
      lineTotal,
    };
  });

  readVatCodes(doc, lines);

  const lineTotal = amountToKurus(text(monetary, 'LineExtensionAmount')) ?? lines.reduce((s, l) => s + l.lineTotal, 0);
  const payable = amountToKurus(text(monetary, 'PayableAmount')) ?? amountToKurus(text(monetary, 'TaxInclusiveAmount')) ?? 0;
  const taxTotal = children(doc, 'TaxTotal').reduce((s, t) => s + (amountToKurus(text(t, 'TaxAmount')) ?? 0), 0);
  const address = child(supplier, 'PostalAddress');
  return {
    uuid: uuid.toLowerCase(),
    documentNo: documentNo.slice(0, 40),
    issueDate,
    dueDate: dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
    profile: text(doc, 'ProfileID'),
    typeCode,
    isReturn: (typeCode ?? '').toUpperCase() === 'IADE',
    currency: text(doc, 'DocumentCurrencyCode')?.trim().toUpperCase() || 'TRY',
    exchangeRate: rateOf(text(doc, 'PricingExchangeRate', 'CalculationRate')),
    senderTaxId,
    senderName: senderName.slice(0, 200),
    senderTaxOffice: text(supplier, 'PartyTaxScheme', 'TaxScheme', 'Name'),
    senderAddress: [text(address, 'StreetName'), text(address, 'BuildingNumber'), text(address, 'CitySubdivisionName')].filter(Boolean).join(' ') || null,
    senderCity: text(address, 'CityName'),
    senderEmail: text(supplier, 'Contact', 'ElectronicMail'),
    senderPhone: text(supplier, 'Contact', 'Telephone'),
    receiverTaxId: partyTaxId(customer),
    lineTotal,
    taxTotal,
    payableAmount: payable,
    // Belge geneli iskonto: yalnızca faturanın kendi indirim satırları (satır iskontoları satır tutarına zaten dahil).
    allowanceTotal: children(doc, 'AllowanceCharge')
      .filter((ac) => text(ac, 'ChargeIndicator') === 'false')
      .reduce((s, ac) => s + (amountToKurus(text(ac, 'Amount')) ?? 0), 0),
    paymentMeans: paymentMeansLabel(meansCode),
    note: notes.length ? notes.join('\n').slice(0, 1000) : null,
    lines,
  };
}

/** Okunan belgenin fatura formuna dönüşü (kayıt yapılmaz). */
export interface InvoiceDraftLine {
  productName: string;
  quantity: number;
  unit: string;
  /** Kuruş, iki ondalık. */
  unitPrice: number;
  vatRate: number;
  vatIncluded: boolean;
  discount: number;
  barcode?: string | null;
  sellerCode?: string | null;
  /** Belgede tevkifat ya da istisna varsa: kod ve KDV'nin onda kaçı. */
  withholdingCode?: string | null;
  withholdingRate?: number | null;
  exemptionCode?: string | null;
}

export interface InvoiceDraft {
  documentNo: string | null;
  documentDate: string | null;
  dueDate: string | null;
  supplierName: string | null;
  supplierTaxId: string | null;
  isReturn: boolean;
  lines: InvoiceDraftLine[];
  /** Belgedeki ödenecek tutar (kuruş); hesapla tutsun diye yuvarlama önerisi. */
  expectedTotal: number | null;
  rounding: number;
  /** Fatura geneli iskonto (kuruş, KDV hariç). */
  discount: number;
  warnings: string[];
  /** Belgenin para birimi (üç harf); okunamadıysa null. */
  currency?: string | null;
  /** Belgede yazan kur. */
  exchangeRate?: number | null;
  /**
   * Güvenle okunamayan alanlar: `documentNo`, `documentDate`, `supplierName`, `supplierTaxId`, `currency`,
   * `expectedTotal` ve kalemlerde `lines.<sıra>.<alan>` (sıra bu taslaktaki sıradır). Form bunları işaretler.
   */
  uncertainFields?: string[];
  /** Belgeyi okuyan model (yalnız yapay zekâ okuyucusunda). */
  readerModel?: string | null;
  /** Okuyan sağlayıcı ve okumanın süresi; model karşılaştırması bunlardan ölçer. */
  readerProvider?: string | null;
  readerMs?: number | null;
}

const MAX_LINES = 200;
/** Yurt dışı faturalarında görülen kesirli oran (ör. Fransa %5,5) tam sayıya yuvarlanır. */
export const VAT_ROUNDED = 'Kesirli KDV oranı en yakın tam orana yuvarlandı; işaretli satırların KDV oranını ve tutarını kontrol edin.';

/**
 * Okunan e-Faturayı taslak forma çevirir. Belgenin genel toplamı hesapla
 * en çok 1 TL farklıysa fark yuvarlama olarak önerilir; daha büyük farkta
 * uyarı verilir (kullanıcı kalemleri kontrol eder).
 */
export function draftFromEInvoice(p: ParsedEInvoice, compute: (lines: InvoiceDraftLine[], discount: number) => number): InvoiceDraft {
  const warnings: string[] = [];
  if (p.currency !== 'TRY') warnings.push(currencyWarning(p.currency));
  let lines: InvoiceDraftLine[] = p.lines.map((l) => ({
    productName: l.name,
    quantity: l.quantity > 0 ? l.quantity : 1,
    unit: l.unit.slice(0, 20),
    unitPrice: Math.max(0, l.unitPrice),
    vatRate: l.vatRate,
    vatIncluded: false,
    discount: Math.max(0, l.discount),
    barcode: l.barcode,
    sellerCode: l.sellerCode,
    ...(l.withholdingCode ? { withholdingCode: l.withholdingCode, withholdingRate: l.withholdingRate } : {}),
    ...(l.exemptionCode ? { exemptionCode: l.exemptionCode } : {}),
  }));
  if (lines.length > MAX_LINES) {
    warnings.push(`Belgede ${lines.length} kalem var; ilk ${MAX_LINES} kalem aktarıldı.`);
    lines = lines.slice(0, MAX_LINES);
  }
  const rounded = p.lines.slice(0, MAX_LINES).flatMap((l, n) => (l.vatRounded ? [`lines.${n}.vatRate`] : []));
  if (rounded.length) warnings.push(VAT_ROUNDED);
  const discount = Math.max(0, p.allowanceTotal);
  const computed = compute(lines, discount);
  let rounding = 0;
  const diff = p.payableAmount - computed;
  if (diff !== 0) {
    if (Math.abs(diff) <= 100) rounding = diff;
    else warnings.push('Kalemlerden hesaplanan toplam belgedeki ödenecek tutardan farklı; kalemleri kontrol edin.');
  }
  return {
    documentNo: p.documentNo,
    documentDate: p.issueDate,
    dueDate: p.dueDate,
    supplierName: p.senderName,
    supplierTaxId: p.senderTaxId,
    isReturn: p.isReturn,
    lines,
    expectedTotal: p.payableAmount,
    rounding,
    discount,
    warnings,
    currency: p.currency,
    exchangeRate: p.exchangeRate ?? null,
    uncertainFields: rounded,
  };
}
