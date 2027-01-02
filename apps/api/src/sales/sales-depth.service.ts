/**
 * Derin satış raporları (38. aşama). Kasadan gelen ek alanlarla (masa, kişi
 * sayısı, kanal, ikram, bahşiş, servis ücreti, silinen kalem, cihaz, banka
 * künyesi, iş günü) çalışan raporlar tek bir biçimde döner:
 *
 *   { columns, rows, totals, cards, sections, chart, notes, count }
 *
 * Böylece arayüz her raporu aynı kabukla gösterir, dışa aktarma (CSV, Excel)
 * aynı sütun tanımlarından üretilir ve yeni rapor eklemek tek bir işlev
 * yazmaktır.
 *
 * Tanımlar (tutarlar kuruş):
 *  - Günler iş günüdür: şubenin kesim saatine kadar yapılan satış önceki güne yazılır.
 *  - Ciro rakamları yalnızca tamamlanmış fişlerden hesaplanır; iptal ve açık
 *    adisyonlar ayrı gösterilir.
 *  - İkram satırının tutarı 0'dır; liste değeri ayrı sütundadır.
 *  - Silinen kalemler satış değildir: ciroya ve adetlere katılmaz.
 *  - Bahşiş fiş toplamına dahil değildir; servis ücreti dahildir.
 * Reçeteden maliyet ve brüt kâr yalnız ürün satışında (`cost=yes`) ve ikram
 * raporundadır; ikisi aynı hesabı kullanır (product-cost.ts). Atıkta satış
 * tarafındaki tutar gösterilir.
 */
import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { COST_PERMISSION_NOTE, seesCost } from '../stock/cost-access';
import type { XlsxCell } from '../timesheet/xlsx';
import { dayIn } from '../workforce/dates';
import { deliveryPlatform, discountKey, isPackage, kitchenLabel, platformIs, receiptLines, withDraftTickets } from './receipt-integrity';
import { comparable, CurrencyInfo, moneyHead, moneyUnit, MixedCurrencyException, NO_CURRENCY, resolve, settingDiffers, storedCurrencies } from './currency';
import { latestBusinessDay } from './business-day';
import { campaignRows, MAX_CAMPAIGNS } from './campaign-report';
import { DepthQueryDto, DepthReport, NETWORK_REPORTS, NetworkReport, REPORT_FORMATS, type ReportFormat } from './dto';
import { columnKeys, pickColumns } from './report-columns';
import { renderReport } from './report-export';
import { type AppliedUnits, narrowScope, NO_UNITS, unitNotes, unitOptions } from './report-units';
import { reportPeriod } from '../reports/period';
import { businessModelOf } from '../accounts/business-model';
import { BRANCH_ONLY, buildNetwork, EXTRA_PERMISSION, extraPermissionError, NETWORK_CATALOG, reportBranches, requireBranchModel } from './network-reports';
import { OPTION_REPORT_MAX_DAYS, OptionReportCtx, optionGroups, optionSales, productOptions, setComponents } from './option-reports';
import { classifyMenu, MENU_CLASS, MenuClass } from './menu-engineering';
import { CostInfo, costRow, CostState, type CostTotals, noCostInfo, productCosts, recipeLink } from './product-cost';
import { ITEM_BASE, ITEM_REVENUE, loadCostParts, signed } from './product-cost-data';
import { labelKeyOf, ORDER_TYPE_LABEL, PAYMENT_LABEL, productKeyOf } from './normalized';
import { COMMISSION_PLATFORMS, ORDER_RATE, OWN_CHANNEL } from '../pos/delivery/commission';
import { readLayer } from '../pos/settings';
import { DELIVERY_CHANNEL_LABEL } from '../finance/closings.service';
import { CUSTOM_KEY_LIKE } from '../pos/custom-item';
import { FEE_KEY } from '../pos/delivery-fee';
import { saleDays } from './day-sql';
import { RECEIPT_VAT, vatFigures, type VatFigure } from './vat-figures';
import { BUNDLE_EXTRA, BUNDLE_EXTRA_SUM, ITEM_UNITS } from './item-units';
import { DayRange, NO_STAFF, SalesReportsService, SalesScope, SNAPSHOT } from './sales-reports.service';
import { discountAlert, feeOf, loadThresholds, netCollection, type PaymentFee } from './sales-report-settings';
import { FREE_ITEM, LINE_TREAT_VALUE, TREAT_VALUE, TREATED, TREATED_QTY, TREATED_VALUE } from './treat-sql';
import { tmsg } from '../i18n/msg';
import { t, translateText } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { trMatch } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

type Sql = Prisma.Sql;
const PARTIAL_TREAT_NOTE = 'Hesabın bir kısmı ödenip kalanı "Ödenmez" kapandıysa kalemin yalnız ödenmeyen kısmı ikram değerine yazılır; adede ve maliyete girmez.';
const sql = Prisma.sql;

export type ColKind = 'text' | 'money' | 'number' | 'percent' | 'minutes' | 'bool' | 'rowkind';
export interface Col {
  key: string;
  label: string;
  kind: ColKind;
}
export type Row = Record<string, unknown>;
export interface Card {
  key: string;
  label: string;
  value: number | string | null;
  kind: ColKind;
  hint?: string;
}
export interface Section {
  title: string;
  columns: Col[];
  rows: Row[];
}
export interface Chart {
  labels: string[];
  /** Bilinmeyen değer boştur (null). */
  series: { name: string; values: (number | null)[] }[];
  kind: ColKind;
  /** Seriler üst üste (yığılmış) çizilsin. */
  stacked?: boolean;
}
export interface ReportResult {
  columns: Col[];
  rows: Row[];
  totals?: Row | null;
  cards?: Card[];
  sections?: Section[];
  chart?: Chart;
  notes?: string[];
  /** Sayfalanan raporlarda süzgece uyan toplam satır. */
  count?: number;
  range?: DayRange;
  /** Sabit durum adlarının istek dilindeki karşılığı; satırda Türkçesi kalır, ekran gösterirken çevirir. */
  valueLabels?: Record<string, string>;
  /** Zaman ekseni olan raporda kullanılan kırılım; istekte verilmediyse sunucunun seçtiği. */
  bucket?: DepthQueryDto['bucket'];
  /** u-rapor-satis (37): raporun ortalama hesabının tabanı; başlıkta gösterilir. */
  basis?: string;
  /** Kapatma turu (37): ortalamadan hariç tutulan ödeme türleri ve fişler (ayar açıksa); başlıkta ve dışa aktarımda. */
  averageExcluded?: string[];
  /** Ürün satışında maliyet istendiyse (`cost=yes`): durumu, kapsaması ve maliyeti eksik ürünler. */
  costInfo?: CostInfo;
}

export interface CatalogEntry {
  slug: DepthReport;
  title: string;
  group: string;
  description: string;
  /** Arayüzde gösterilecek süzgeçler. */
  filters: string[];
  paged?: boolean;
  /** Menüde gösterilmez; başka bir rapordan inilerek açılır. */
  hidden?: boolean;
  /** `allTime=yes` kabul eder: seçilen masanın ilk adisyonundan bugüne. */
  allTime?: boolean;
}

const GROUPS = { records: 'Kayıtlar', products: 'Ürün ve kategori', compare: 'Karşılaştırma', floor: 'Masa ve misafir', audit: 'Denetim', staff: 'Personel', options: 'Seçenek ve menü' };

export const DEPTH_CATALOG: CatalogEntry[] = [
  { slug: 'ledger', title: 'Gün defteri', group: GROUPS.records, description: 'Her iş gününün hesabı: ciro, KDV dökümü, indirim, ikram, iptal, silinen ve atık tutarları, ödeme tipleri. Güne tıklayınca o günün fişleri açılır.', filters: ['range', 'amount', 'marks'] },
  { slug: 'ledger-day', title: 'Günün fişleri', group: GROUPS.records, description: 'Seçilen iş gününün bütün fişleri, KDV ve ödeme dökümü.', filters: ['day', 'amount', 'marks'], paged: true, hidden: true },
  { slug: 'ledger-receipts', title: 'Fiş dökümü', group: GROUPS.records, description: 'Her fiş bir satırda: KDV oranı başına matrah ve vergi, ödeme tipi başına tutar. Muhasebeciye gönderilecek döküm; toplamı gün defteriyle aynıdır.', filters: ['range', 'channel', 'device', 'amount', 'marks'], paged: true },
  { slug: 'items', title: 'Kalem dökümü', group: GROUPS.records, description: 'Satılan her kalem tek tek: fiş, masa, ürün, adet, tutar, indirim, ikram, garson.', filters: ['range', 'state', 'line', 'staff', 'category', 'products', 'group', 'channel', 'device', 'q'], paged: true },
  { slug: 'payments', title: 'Ödemeler', group: GROUPS.records, description: 'Alınan her ödeme banka künyesiyle: banka, yetki kodu, referans, terminal. Başarısız ve silinen ödemeler de görünür.', filters: ['range', 'method', 'payState', 'q'], paged: true },
  { slug: 'branches', title: 'Şube gelir raporu (ciro)', group: GROUPS.records, description: 'Şubeler yan yana: ciro, fiş, kişi, ortalama hesap, servis ücreti, zayi, ödeme tipleri ve önceki döneme göre değişim.', filters: ['range'] },
  { slug: 'register', title: 'Kasa özeti', group: GROUPS.records, description: 'Dönemin kasası tek bakışta: KDV oranı dökümü, sebebe göre iptal ve iade; ödeme tipine, kanala, satış türüne, cihaza, kasiyere ya da bankaya göre kırılım.', filters: ['range', 'groupBy'] },
  { slug: 'open-checks', title: 'Açık adisyonlar', group: GROUPS.records, description: 'Henüz kapanmamış adisyonlar: masa, kişi, garson, tutar ve ne kadar süredir açık olduğu.', filters: ['range'], paged: true },
  { slug: 'sell-counts', title: 'Satış sayıları', group: GROUPS.products, description: 'Ürün ürün kaç adet satıldı: ikram ve menü içi adetler, indirim, ortalama fiyat, payı. Kategoriye ya da rapor grubuna göre de toplanır.', filters: ['range', 'groupBy', 'staffs', 'categories', 'group', 'channel', 'devices', 'minQty', 'q', 'cost', 'costMethod', 'costScope'] },
  { slug: 'channels', title: 'Kanal payları', group: GROUPS.records, description: 'Salon, gel-al, self servis ve paket servisin cirodaki payı; paket siparişlerde pazaryeri ile komisyonsuz kanal ayrımı, tahmini komisyon ve günlük yığılmış kanal grafiği.', filters: ['range'] },
  { slug: 'campaigns', title: 'Kampanyalar', group: GROUPS.compare, description: 'Kampanyanın kullanıldığı fiş, verdiği indirim ve kapsamındaki ürünlerin aynı uzunluktaki önceki döneme göre adet ve ciro farkı.', filters: ['range'] },
  { slug: 'menu-engineering', title: 'Menü kârlılığı', group: GROUPS.products, description: 'Her ürün kendi kategorisinde ne kadar satıyor, adedinden ne kazandırıyor: öne çıkarılacak, fiyatı gözden geçirilecek ve menüden çıkarılabilecek ürünler.', filters: ['range', 'categories', 'group', 'channel'] },
  { slug: 'matrix', title: 'Zaman kırılımı', group: GROUPS.products, description: 'Ürün, kategori, garson, ödeme tipi ya da kanal; saat, haftanın günü, gün, hafta, ay ya da yıl sütunlarında. Yıllık görünüm beş yıla kadar geri gider.', filters: ['range', 'dim', 'bucket', 'measure', 'category', 'group', 'products', 'staffs', 'devices', 'minQty'] },
  { slug: 'category-compare', title: 'Kategori karşılaştırma', group: GROUPS.compare, description: 'İki serbest tarih aralığını kategori ya da ürün bazında yan yana koyar: adet, tutar, fark.', filters: ['range', 'range2', 'groupBy'] },
  { slug: 'day-compare', title: 'Gün karşılaştırma', group: GROUPS.compare, description: 'İki günü aynı saate kadar karşılaştırır: toplam, ödeme tipleri ve kanallar.', filters: ['day', 'day2', 'until'] },
  { slug: 'days-side', title: 'Günler yan yana', group: GROUPS.compare, description: 'Seçtiğiniz en fazla 10 günü tek tabloda yan yana gösterir; kategori ya da ürün satırlarıyla da.', filters: ['days', 'until', 'groupBy', 'measure', 'category', 'products'] },
  { slug: 'covers', title: 'Kuver (kişi sayısı)', group: GROUPS.floor, description: 'Kaç kişi ağırlandı, kişi başı ciro ne: günlük, haftalık, aylık ya da yıllık.', filters: ['range', 'bucket'] },
  { slug: 'tables', title: 'Masa raporu', group: GROUPS.floor, description: 'Masa masa ciro, fiş, kişi, ortalama hesap, oturma süresi ve devir. Masaya tıklayınca geçmişi açılır.', filters: ['range'] },
  { slug: 'tables-none', title: 'Masasız satışlar', group: GROUPS.floor, description: 'Masası olmayan fişler: gel-al, paket servis ve masa bilgisi gelmeyen satışlar; satış türüne ve kanala göre.', filters: ['range', 'orderType', 'channel', 'q'], paged: true, hidden: true },
  { slug: 'table-history', title: 'Masa geçmişi', group: GROUPS.floor, description: 'Bir masanın adisyonları: açılış, kapanış, süre, kişi, garson, tutar.', filters: ['range', 'table'], paged: true, allTime: true },
  { slug: 'removed', title: 'Silinen ürünler', group: GROUPS.audit, description: 'Adisyondan silinen kalemler: kim, ne zaman, neden sildi; mutfağa gitmiş miydi, atık mı. Personel × gün tablosuyla.', filters: ['range', 'groupBy', 'line', 'category', 'q'], paged: true },
  { slug: 'price-changes', title: 'Fiyat değişiklikleri', group: GROUPS.audit, description: 'Kasada değiştirilen fiyatlar: eski ve yeni fiyat, fark, değiştiren kişi.', filters: ['range', 'q'], paged: true },
  { slug: 'discounts', title: 'İndirimler', group: GROUPS.audit, description: 'İndirimler adına, sebebine ya da garsona göre: kaç fişte, ne kadar; elle girilen indirim ayrı.', filters: ['range', 'groupBy', 'staffs', 'devices'] },
  { slug: 'treats', title: 'İkramlar', group: GROUPS.audit, description: 'İkram edilen ürünler: ürüne, garsona ya da güne göre adet, liste değeri ve reçete maliyeti.', filters: ['range', 'groupBy', 'staffs', 'devices'] },
  // POS-2 (satış ekranı): seçim grubu, ürün opsiyonu, menü bileşeni ve seçim grubu özeti.
  { slug: 'option-sales', title: 'Seçim grubu satışları', group: GROUPS.options, description: 'Hangi seçenek kaç kez seçildi: boy, pişme, süt, sos… Grup içi payı ve seçeneklerden gelen ek ciro.', filters: ['range', 'groupBy', 'byBranch', 'optionGroups', 'optionArchive', 'q'] },
  { slug: 'product-options', title: 'Ürün opsiyonları', group: GROUPS.options, description: 'Ürün ürün seçenekler: adet, ürünün satılan adedine göre seçilme oranı ve ek ciro.', filters: ['range', 'group', 'groupBy', 'optionGroups', 'optionArchive', 'q'] },
  { slug: 'set-components', title: 'Menü bileşenleri', group: GROUPS.options, description: 'Set menülerde hangi bölümde hangi bileşen seçildi: adet, bölüm içi pay, fiyat farkı ve paylaştırılan ciro.', filters: ['range', 'optionArchive', 'q'] },
  { slug: 'option-groups', title: 'Seçim grupları', group: GROUPS.options, description: 'Seçim gruplarının yapısı: tür, tekli/çoklu, en az/en çok ve kaç üründe kullanıldığı. İsterseniz bir dönemde kaç kez seçildiği de eklenir.', filters: ['usage', 'groupBy', 'optionGroups', 'optionArchive', 'q'] },
  { slug: 'staff-matrix', title: 'Personel satış tablosu', group: GROUPS.staff, description: 'Hangi garson hangi kategoriden ya da üründen ne kadar sattı; seçtiğiniz ürünlerle de.', filters: ['range', 'groupBy', 'measure', 'category', 'products', 'group'] },
];

const DAY_MS = 86_400_000;
const MAX_ROWS = 2000;
export const EXPORT_ROWS = 50_000;
const PLATFORM_COLUMNS = 20;
const REASON_ROWS = 200;
const LEDGER_TAX_NOTE = 'Fişte KDV varsa kayıtlı tutar kullanılır. Yoksa aynı gün ve orandaki kalemler toplanıp KDV bir kez yuvarlanır. Satış sayıları raporunda ise her kalem ayrı yuvarlandığı için kuruş farkı oluşabilir.';
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const qty = (v: unknown) => Math.round(num(v) * 1000) / 1000;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const change = (now: number, before: number): number | null => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daySpan = (r: DayRange) => Math.round((Date.parse(r.toDay) - Date.parse(r.fromDay)) / DAY_MS) + 1;

const FROM = sql`FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id`;
/** İşletmenin kendi sipariş türü. İade fişinin dış kimliği adisyonunkiyle başlar; iade de aynı türe yazılır. */
const OWN_TYPE = sql`LEFT JOIN (SELECT id::text AS id, account_id, type_name, sale_id FROM pos_tickets WHERE type_name IS NOT NULL) ot ON ot.account_id = s.account_id AND ot.id = split_part(s.external_id, ':', 1)`;
/** Fişin gelir merkezi, bugünkü adıyla (docs/sozlesme/gelir-merkezi.md). */
const CENTER = sql`LEFT JOIN (SELECT t.id::text AS id, t.account_id, c.name, c.group_name FROM pos_tickets t JOIN pos_revenue_centers c ON c.account_id = t.account_id AND c.id = t.revenue_center_id) rc ON rc.account_id = s.account_id AND rc.id = split_part(s.external_id, ':', 1)`;
const CENTER_NAME = sql`COALESCE(rc.name, 'Gelir merkezi yok')`;
const CENTER_GROUP = sql`CASE WHEN rc.id IS NULL THEN 'Gelir merkezi yok' ELSE COALESCE(rc.group_name, 'Merkez grubu yok') END`;
/** Kırılım fişin gelir merkezini okuyor. */
const byCenter = (key: string) => key === 'revenueCenter' || key === 'revenueCenterGroup';
/** Şube ve işletme sütunu kullanmayan toplamlar için: bir yıllık fiş ve kalemde iki boş birleştirme saniyeler tutar. */
const SALES = sql`FROM sales s`;
const LOCAL = sql`((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
const localOf = (col: Sql) => sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
const stamp = (expr: Sql) => sql`to_char(${expr}, 'YYYY-MM-DD HH24:MI')`;
const DONE = sql`s.status = 'COMPLETED'`;
const SALE = sql`s.status = 'COMPLETED' AND s.type = 'SALE'`;
// Fiş ve KDV dökümlerinde tahsil edilen tutar, ciro kırılımlarında ciroya bağlı tutar.
const RECEIPT_AMOUNT = sql`(CASE WHEN s.type = 'RETURN' THEN -s.total ELSE s.total END)`;
const REVENUE = sql`(s.total - s.non_revenue_total)`;
const SIGNED = sql`(CASE WHEN s.type = 'RETURN' THEN -${REVENUE} ELSE ${REVENUE} END)`;
/**
 * Satışı bulma süzgeçleri (kasadaki önceki adisyonlarla aynı). İade ayrı bir fiştir:
 * kasadaki iade kendi tutarına göre değil satışına göre gelir, böylece net tutar kasadakiyle aynı kalır.
 */
function findFilters(q: DepthQueryDto): Sql[] {
  const ticket = (a: Sql, cond: Sql) => sql`EXISTS (SELECT 1 FROM pos_tickets t WHERE t.account_id=${a}.account_id AND t.branch_id=${a}.branch_id AND t.sale_id=${a}.id AND ${cond})`;
  const between = (col: Sql) => sql`${col} BETWEEN ${q.amountMin ?? 0} AND ${q.amountMax ?? 2_147_483_647}`;
  const conds: ((a: Sql) => Sql)[] = [];
  if (q.amountMin !== undefined || q.amountMax !== undefined)
    conds.push((a) => sql`(${between(sql`${a}.total`)} OR EXISTS (SELECT 1 FROM sale_payments fp WHERE fp.sale_id=${a}.id AND ${between(sql`fp.amount`)}))`);
  if (q.split) conds.push((a) => ticket(a, sql`EXISTS (SELECT 1 FROM pos_ticket_payments tp WHERE tp.account_id=t.account_id AND tp.ticket_id=t.id AND tp.mode IN ('SPLIT','ITEMS') AND tp.status IN ('SUCCESS','PENDING_DEVICE_VOID'))`));
  if (q.merged) conds.push((a) => ticket(a, sql`EXISTS (SELECT 1 FROM pos_tickets m WHERE m.account_id=t.account_id AND m.merged_into_id=t.id)`));
  if (q.service) conds.push((a) => sql`${a}.service_charge <> 0`);
  if (q.discount) conds.push((a) => sql`${a}.discount_total <> 0`);
  if (q.refunded) conds.push((a) => sql`(${a}.type = 'RETURN' OR ${ticket(a, sql`t.refunded_total > 0`)})`);
  if (!conds.length) return [];
  const all = (a: Sql) => Prisma.join(conds.map((cond) => cond(a)), ' AND ');
  const refund = sql`s.type = 'RETURN' AND EXISTS (SELECT 1 FROM pos_refunds rf WHERE rf.account_id=s.account_id AND rf.sale_id=s.id)`;
  return [sql`((${all(sql`s`)} AND NOT (${refund})) OR (s.type = 'RETURN' AND EXISTS (SELECT 1 FROM pos_refunds rf
    JOIN pos_tickets rt ON rt.account_id=rf.account_id AND rt.id=rf.ticket_id JOIN sales o ON o.account_id=rt.account_id AND o.id=rt.sale_id
    WHERE rf.account_id=s.account_id AND rf.sale_id=s.id AND ${all(sql`o`)})
    OR (${all(sql`s`)} AND EXISTS (SELECT 1 FROM pos_refunds rf WHERE rf.account_id=s.account_id AND rf.sale_id=s.id AND rf.kind = 'LOOSE'))))`];
}
/** Satış ekranından gelen paket siparişin platformu, kanalı ve komisyon oranı (varsa). */
const DELIVERY = sql`LEFT JOIN LATERAL (
  SELECT o.platform, d.channel AS dchannel, ${ORDER_RATE} AS commission_bp
  FROM pos_tickets t JOIN pos_deliveries d ON d.account_id=t.account_id AND d.ticket_id=t.id AND d.branch_id=t.branch_id
  LEFT JOIN pos_external_orders o ON o.account_id=d.account_id AND o.delivery_id=d.id AND o.branch_id=d.branch_id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id ORDER BY o.created_at LIMIT 1) dv ON true`;
/**
 * Aynı bilgi, uzun dönem için: satış başına ayrı arama yerine şubelerin paketleri bir kez okunur. Paketler ve
 * adisyonları kimlikten bulunduğu için istatistiği olmayan yeni işletmede de hızlıdır. Kısa dönemde satış başına
 * arama daha ucuzdur (şubenin bütün paket geçmişi okunmaz).
 */
const deliveries = (scope: SalesScope, range: DayRange) => {
  if ((Date.parse(range.toDay) - Date.parse(range.fromDay)) / 86_400_000 < 31) return DELIVERY;
  const ids = sql`ANY(${scope.branchIds}::uuid[])`;
  return sql`LEFT JOIN (
    WITH pd AS MATERIALIZED (SELECT d.id, d.ticket_id, d.branch_id, d.channel, ${ORDER_RATE} AS commission_bp FROM pos_deliveries d WHERE d.branch_id = ${ids}),
      pt AS MATERIALIZED (SELECT id, sale_id, branch_id FROM pos_tickets WHERE id = ANY(ARRAY(SELECT ticket_id FROM pd)) AND sale_id IS NOT NULL)
    SELECT DISTINCT ON (pt.sale_id) pt.sale_id, o.platform, pd.channel AS dchannel, pd.commission_bp
    FROM pt JOIN pd ON pd.ticket_id = pt.id AND pd.branch_id = pt.branch_id
    LEFT JOIN pos_external_orders o ON o.branch_id = ${ids} AND o.branch_id = pd.branch_id AND o.delivery_id = pd.id
    ORDER BY pt.sale_id, o.created_at) dv ON dv.sale_id = s.id`;
};
const IS_DELIVERY = sql`(s.order_type = 'DELIVERY' OR dv.dchannel IS NOT NULL)`;
/** Kanal payları raporundaki "Paket platformları" satırı ile şube raporundaki platform sütunu aynı adı kullanır. */
const PLATFORM = sql`COALESCE(dv.platform, dv.dchannel, s.channel, 'Kanal bilgisi yok')`;
/** İade öncesi satış tutarı: "Ortalama hesap" her raporda bunun fiş sayısına bölümüdür. */
const GROSS = sql`COALESCE(SUM(${REVENUE}) FILTER (WHERE s.type = 'SALE'), 0)::float8`;
const average = (gross: number, receipts: number) => (receipts ? Math.round(gross / receipts) : 0);
const RECEIPT = sql`COALESCE(s.receipt_no, s.external_id)`;
const ITEM_STAFF = sql`COALESCE(i.staff_name, s.staff_name, ${NO_STAFF})`;
const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const METHODS = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER', 'ACCOUNT', 'MOBILE', 'LOYALTY', 'UNPAID', 'STAFF_POINTS'] as const;
const STATUS_LABEL: Record<string, string> = { COMPLETED: 'Tamamlandı', CANCELLED: 'İptal', OPEN: 'Açık' };
const PAY_STATE_LABEL: Record<string, string> = { OK: 'Geçerli', FAILED: 'Başarısız', PENDING: 'Bekliyor', REMOVED: 'Silindi' };
const statusText = (status: unknown, type: unknown) => (status === 'COMPLETED' && type === 'RETURN' ? 'İade' : (STATUS_LABEL[String(status)] ?? String(status)));
const orderTypeText = (v: unknown) => (v ? ((ORDER_TYPE_LABEL as Record<string, string>)[String(v)] ?? String(v)) : null);
const methodText = (v: unknown) => (PAYMENT_LABEL as Record<string, string>)[String(v)] ?? String(v);
/** u-rapor-satis: ödeme etiketinin kesinti oranı; ham etiketle (ör. CARD) ya da görünen adıyla eşleşir. */
const feeFor = (fees: PaymentFee[], raw: string) => feeOf(fees, raw) ?? feeOf(fees, methodText(raw));
/** Ödeme satırlarına kesinti oranı, kesinti ve net tahsilat ekler; toplamlar ve oranı bilinmeyen tutar döner. */
function withFees<T extends { amount: number }>(rows: (T & { _raw: string })[], fees: PaymentFee[]) {
  let fee = 0;
  let net = 0;
  let unknown = 0;
  const out = rows.map(({ _raw, ...r }) => {
    const rate = feeFor(fees, _raw);
    const n = netCollection(r.amount, rate);
    fee += n.fee ?? 0;
    net += n.net;
    if (rate === null) unknown += r.amount;
    return { ...r, feeRate: rate === null ? null : rate / 100, fee: n.fee, netCollected: n.net };
  });
  return { rows: out, fee, net, unknown };
}
/** Toplam satırının maliyet alanları; ortalama adet maliyeti ve durum toplamda anlamsızdır. */
const costTotals = (r: CostTotals) => ({ unitCost: null, cost: r.cost, treatCost: r.treatCost, costBase: r.costBase, grossProfit: r.grossProfit, margin: r.margin, coverage: `${r.covered}/${r.lines}`, costStatus: null });
const FEE_NOTE = 'Net tahsilat = tutar − POS sağlayıcısı kesintisi (Satış raporu eşikleri › Ödeme kesinti oranları). Oranı girilmeyen yöntemin kesintisi boş, net tahsilatı brüt tutardır. Kesinti bugünkü oranla tahmin edilir; bankanın gerçek kesintisi farklı olabilir.';

/** Komisyon ve sonrası; oranı girilmemiş fiş varsa ikisi de bilinmez (null). */
const afterCommission = (r: Row) => {
  const missing = num(r.missing);
  const commission = missing ? null : num(r.commission);
  return { commission, after: commission === null ? null : num(r.net) - commission, ...(missing ? { commissionMissing: missing } : {}) };
};
const c = (key: string, label: string, kind: ColKind = 'text'): Col => ({ key, label, kind });

/** d1c: seçim grubu çoklu süzgeci (virgülle ayrılmış kimlikler). */
export function optionGroupIds(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = [...new Set(raw.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (!ids.length || ids.length > 100 || ids.some((x) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))) throw new BadRequestException('Seçim grubu süzgeci okunamadı.');
  return ids;
}

/** Çoklu ürün süzgeci: "a,b%2Cc" → ["a", "b,c"]. En fazla 100 ürün. */
export function productKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  const keys = raw
    .split(',')
    .map((k) => {
      try {
        return decodeURIComponent(k).trim();
      } catch {
        throw new BadRequestException('Ürün seçimi okunamadı.');
      }
    })
    .filter(Boolean);
  if (keys.length > 100) throw new BadRequestException('En fazla 100 ürün seçilebilir.');
  return [...new Set(keys)];
}
const and = (parts: Sql[]) => (parts.length ? Prisma.join(parts, ' AND ') : sql`TRUE`);

/** Dışa aktarılan dosyanın kapsadığı bilgi. */
export interface ExportScope {
  branchIds: string[];
  permission: string | null;
  /** Dosyada reçete maliyeti var mı: indirirken maliyeti görme yetkisi de yeniden aranır. */
  cost: boolean;
}

/** Bu süzgeçle hazırlanan rapor reçete maliyeti gösterebilir mi. */
export const costReport = (slug: string, cost: unknown): boolean => slug === 'treats' || slug === 'menu-engineering' || (slug === 'sell-counts' && cost === 'yes');

interface Ctx {
  slug?: DepthReport;
  accountId: string;
  access: Access;
  tx: Tx;
  scope: SalesScope;
  q: DepthQueryDto;
  limit: number;
  offset: number;
  /** Süzgeçle daralmadan önceki şubeler ve daraltan seçimler. */
  allBranches: SalesScope['branches'];
  units: AppliedUnits;
  /** Raporun para birimi; denetim (`check`) yapılana kadar ve para toplamayan raporda boş. */
  money: CurrencyInfo;
  /** Rapora reçete maliyeti yazıldı (bkz. `costState`). */
  costShown?: boolean;
}

/** Menü ürünü satırı: kasanın ücretli seçeneği üst ürünün adıyla notlanır (mirror.ts `optionNote`). */
const MENU_ITEMS = sql`(i.product_key IS NULL OR (i.product_key <> ${FEE_KEY} AND i.product_key NOT LIKE ${CUSTOM_KEY_LIKE}))
  AND NOT EXISTS (SELECT 1 FROM sale_items parent WHERE parent.account_id = s.account_id AND parent.sale_id = s.id AND i.note = parent.name || ' seçeneği')`;

// Kendi para birimini saklamayan tutarlar, işletme ayarı satışların biriminden farklıysa boş bırakılır.
const COLLECTION_CURRENCY_NOTE = 'Cari tahsilatı gösterilmedi: işletmenin para birimi ayarı bu dönemdeki satışların para biriminden farklı.';
const SETTLEMENT_CURRENCY_NOTE = 'Gerçekleşen kesinti ve hakediş tutarları gösterilmedi: işletmenin para birimi ayarı bu dönemdeki satışların para biriminden farklı.';
/** Bir iki yılın fişini ya da kalemini okuyan raporlar: varsayılan işlem süresi (5 sn) yoğun şubede yetmeyebilir. */
const LONG_TIMEOUT_MS = 30_000;
const LONG_REPORTS = new Set<string>(['treats', 'branches', 'register', 'channels', 'campaigns', 'matrix', 'covers', 'tables', 'tables-none', 'table-history', 'ledger-receipts',
  'sell-counts', 'menu-engineering', 'category-compare', 'staff-matrix', 'unusual-treats', 'branch-sell-counts', 'branch-vat', 'branch-count-diff', 'option-sales']);
const COST_CURRENCY_NOTE = 'Reçete maliyeti gösterilmedi: işletmenin para birimi ayarı bu dönemdeki satışların para biriminden farklı.';

/** Kalem süzgeçlerini kullanan raporlar: süzgeç hatası (400) para birimi uyarısından önce gelir. */
const itemFiltered = (slug: string | undefined, q: DepthQueryDto) =>
  ['items', 'sell-counts', 'menu-engineering', 'category-compare', 'treats', 'staff-matrix'].includes(slug ?? '') ||
  (slug === 'days-side' && (q.groupBy === 'category' || q.groupBy === 'product')) ||
  (slug === 'matrix' && !!(q.dim === 'category' || q.dim === 'product' || q.category || q.product || q.products || q.categories || q.groupId));
/** Ortak fiş süzgeçlerini okumayan raporlar. */
const UNFILTERED = new Set<string>(['price-changes', 'option-sales', 'product-options', 'set-components', 'option-groups', ...NETWORK_REPORTS]);

@Injectable()
export class SalesDepthService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly reports: SalesReportsService,
  ) {}

  /** Rapor listesi; şube ağı raporları tek işletmeli hesapta listelenmez (rapor3). */
  catalog(access: Access) {
    return this.db.run(access, async (tx) => {
      const single = (await businessModelOf(tx, access.accountId)) === 'SINGLE';
      return [...DEPTH_CATALOG, ...NETWORK_CATALOG.filter((e) => !(single && BRANCH_ONLY.has(e.slug)))].map((e) => ({ ...e, exportFormats: REPORT_FORMATS }));
    });
  }

  /**
   * Kişi bu raporu açabilir mi? Bilinmeyen rapor 404; tek işletmeli hesapta şube
   * ağı raporu ve ek izni olmayan kişiye personel raporu 403 verir. Şube ve
   * tarih sınırları burada değil, rapor hesaplanırken denetlenir.
   */
  async available(access: Access, slug: string): Promise<CatalogEntry> {
    const entry = this.entry(slug);
    if (BRANCH_ONLY.has(entry.slug)) requireBranchModel(await this.db.run(access, (tx) => businessModelOf(tx, access.accountId)));
    const extra = EXTRA_PERMISSION[entry.slug];
    if (extra && !access.has(extra)) throw extraPermissionError(entry.slug);
    return entry;
  }

  // ---- ortak parçalar ----

  private ids(scope: SalesScope) {
    return sql`s.branch_id = ANY(${scope.branchIds}::uuid[])`;
  }

  private days(r: DayRange) {
    return saleDays(r);
  }

  /** Rapor aralığı (`bounds`) ve para birimi denetimi; karışık dönemde 409. */
  private async range(ctx: Ctx, maxDays = 366, from = ctx.q.from, to = ctx.q.to): Promise<DayRange> {
    const r = this.bounds(ctx, maxDays, from, to);
    await this.check(ctx, [r]);
    return r;
  }

  private settings(ctx: Ctx): string[] {
    return ctx.scope.branches.map((b) => b.currency);
  }

  /** Verilen günlerin tamamı tek para biriminde olmalı; birim `ctx.money`ye yazılır. `extra`: satış dışı birimler. */
  private async check(ctx: Ctx, windows: DayRange[], extra: string[] = []) {
    const found = (await storedCurrencies(ctx.tx, ctx.scope.branchIds, windows)).flat();
    this.setMoney(ctx, [...found, ...extra]);
  }

  private setMoney(ctx: Ctx, found: string[]) {
    const money = resolve(found, this.settings(ctx));
    if (money.currencies.length > 1) {
      if (!UNFILTERED.has(ctx.slug ?? '')) this.saleFilters(ctx.q);
      if (itemFiltered(ctx.slug, ctx.q)) this.itemFilters(ctx.q);
      throw new MixedCurrencyException(money.currencies);
    }
    ctx.money = money;
  }

  /**
   * Bir işletmenin bugünkü ayarı satışların biriminden farklı mı: cari hareketi,
   * hakediş ve alış maliyeti kendi birimini saklamaz, o zaman tutarı gösterilmez.
   */
  private foreign(ctx: Ctx): boolean {
    return settingDiffers(ctx.money, this.settings(ctx));
  }

  /** Önceki dönem raporla aynı para biriminde mi; değilse kıyas boş bırakılır (hata verilmez). */
  private async comparable(ctx: Ctx, previous: DayRange): Promise<boolean> {
    const [found] = await storedCurrencies(ctx.tx, ctx.scope.branchIds, [previous]);
    return comparable(ctx.money, found);
  }

  /** Tarih aralığı: verilmezse son 30 gün. `maxDays` raporun kaldırabileceği en uzun aralık. */
  private bounds(ctx: Ctx, maxDays = 366, from = ctx.q.from, to = ctx.q.to): DayRange {
    const toDay = to ?? ctx.scope.period.toDay;
    const fromDay = from ?? (to ? addDays(toDay, -29) : ctx.scope.period.fromDay);
    const r = { fromDay, toDay };
    if (Number.isNaN(Date.parse(fromDay)) || Number.isNaN(Date.parse(toDay))) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
    if (toDay < fromDay) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
    if (daySpan(r) > maxDays) throw new BadRequestException(tmsg('Bu raporun aralığı en fazla {gun} gün olabilir.', { gun: maxDays }));
    return r;
  }

  private oneDay(ctx: Ctx, day: string | undefined): string {
    const d = day ?? ctx.scope.period.toDay;
    if (Number.isNaN(Date.parse(d))) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
    return d;
  }

  private saleFilters(q: DepthQueryDto, staff = true): Sql[] {
    const p: Sql[] = [];
    if (q.segment === 'pos') p.push(sql`s.order_type IS DISTINCT FROM 'DELIVERY' AND NOT ${isPackage}`);
    if (q.segment === 'delivery') p.push(sql`(s.order_type='DELIVERY' OR ${isPackage})`);
    if (q.platform) p.push(platformIs(q.platform));
    if (q.excludeStaff === 'yes') p.push(sql`NOT EXISTS (SELECT 1 FROM pos_tickets t
      JOIN pos_ticket_payments p ON p.account_id=t.account_id AND p.ticket_id=t.id
      WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id AND p.kind='STAFF_POINTS' AND p.status='SUCCESS')`);
    p.push(...findFilters(q));
    if (q.channel) p.push(sql`s.channel_key = ${labelKeyOf(q.channel)}`);
    if (q.device) p.push(sql`s.device_key = ${labelKeyOf(q.device)}`);
    const devices = productKeys(q.devices).map(labelKeyOf);
    if (devices.length) p.push(sql`s.device_key = ANY(${devices}::text[])`);
    if (q.table) p.push(sql`s.table_key = ${q.table}`);
    if (q.orderType) p.push(sql`s.order_type = ${q.orderType}`);
    if (staff && q.staff) p.push(sql`s.staff_ref = ${q.staff}`);
    const staffs = productKeys(q.staffs);
    if (staff && staffs.length) p.push(sql`s.staff_ref = ANY(${staffs}::text[])`);
    return p;
  }

  private itemFilters(q: DepthQueryDto): Sql[] {
    const p = this.saleFilters(q, false);
    if (q.staff) p.push(sql`COALESCE(i.staff_ref, s.staff_ref) = ${q.staff}`);
    const staffs = productKeys(q.staffs);
    if (staffs.length) p.push(sql`COALESCE(i.staff_ref, s.staff_ref) = ANY(${staffs}::text[])`);
    if (q.category) p.push(sql`COALESCE(i.category, 'Kategorisiz') = ${q.category}`);
    const categories = productKeys(q.categories);
    if (categories.length) p.push(sql`COALESCE(i.category, 'Kategorisiz') = ANY(${categories}::text[])`);
    if (q.includeBundle === 'no') p.push(sql`NOT i.in_bundle`);
    if (q.archived === 'no') p.push(sql`NOT EXISTS (SELECT 1 FROM pos_menu_items m
      LEFT JOIN pos_menu_categories mc ON mc.account_id=m.account_id AND mc.id=m.menu_category_id
      WHERE m.account_id=s.account_id AND m.business_id=s.business_id AND m.product_key=i.product_key
        AND (m.archived_at IS NOT NULL OR mc.archived_at IS NOT NULL))`);
    if (q.product) p.push(sql`i.name = ${q.product}`);
    const keys = productKeys(q.products);
    if (keys.length) p.push(sql`i.product_key = ANY(${keys}::text[])`);
    if (q.groupId) p.push(sql`i.product_key IN (SELECT gi.product_key FROM product_report_group_items gi WHERE gi.account_id=s.account_id AND gi.group_id = ${q.groupId}::uuid)`);
    if (q.q?.trim()) p.push(sql`(${trMatch(sql`i.name`, q.q)} OR ${trMatch(sql`i.product_code`, q.q)} OR ${trMatch(RECEIPT, q.q)})`);
    return p;
  }

  private stateFilter(q: DepthQueryDto): Sql {
    if (q.state === 'all') return sql`TRUE`;
    if (q.state === 'cancelled') return sql`s.status = 'CANCELLED'`;
    if (q.state === 'open') return sql`s.status = 'OPEN'`;
    return DONE;
  }

  private page(ctx: Ctx) {
    return sql`LIMIT ${ctx.limit} OFFSET ${ctx.offset}`;
  }

  // ---- giriş noktaları ----

  private async ctx(tx: Tx, access: Access, q: DepthQueryDto, exporting: boolean): Promise<Ctx> {
    const base = await this.reports.scope(tx, access, { businessId: q.businessId, branchId: q.branchId }, this.now());
    const { branches, applied } = await narrowScope(tx, base, q);
    // Varsayılan dönem ilk şubenin saat dilimindedir; ilk şube süzgeçle değişmiş olabilir.
    const scope = applied === NO_UNITS ? base : { ...base, branches, branchIds: branches.map((b) => b.id), period: reportPeriod(undefined, undefined, branches[0].timezone, this.now()) };
    return { allBranches: base.branches, units: applied, accountId: access.accountId, access, tx, scope, q, limit: exporting ? EXPORT_ROWS : (q.limit ?? 100), offset: exporting ? 0 : (q.offset ?? 0), money: NO_CURRENCY };
  }

  private entry(slug: string): CatalogEntry {
    const e = DEPTH_CATALOG.find((x) => x.slug === slug) ?? NETWORK_CATALOG.find((x) => x.slug === slug);
    if (!e) throw new NotFoundException('Rapor bulunamadı.');
    return e;
  }

  /** Raporun adı; kaldırılmış raporda kısa adı. */
  titleOf(slug: string): string {
    return (DEPTH_CATALOG.find((x) => x.slug === slug) ?? NETWORK_CATALOG.find((x) => x.slug === slug))?.title ?? slug;
  }

  private async build(slug: DepthReport, ctx: Ctx): Promise<ReportResult> {
    ctx.slug = slug;
    // Uzun raporun her sorgusunda bir saniyeye varan derleme, bir yıllık okumada bile geri kazanılmıyor.
    if (LONG_REPORTS.has(slug)) await ctx.tx.$executeRaw`SET LOCAL jit = off`;
    switch (slug) {
      case 'items':
        return this.items(ctx);
      case 'payments':
        return this.payments(ctx);
      case 'ledger':
        return this.ledger(ctx);
      case 'ledger-day':
        return this.ledgerDay(ctx);
      case 'ledger-receipts':
        return this.ledgerReceipts(ctx);
      case 'branches':
        return this.branches(ctx);
      case 'register':
        return this.register(ctx);
      case 'open-checks':
        return this.openChecks(ctx);
      case 'sell-counts':
        return this.sellCounts(ctx);
      case 'matrix':
        return this.matrix(ctx);
      case 'category-compare':
        return this.categoryCompare(ctx);
      case 'day-compare':
        return this.dayCompare(ctx);
      case 'days-side':
        return this.daysSide(ctx);
      case 'covers':
        return this.covers(ctx);
      case 'tables':
        return this.tables(ctx);
      case 'tables-none':
        return this.tablesNone(ctx);
      case 'table-history':
        return this.tableHistory(ctx);
      case 'removed':
        return this.removed(ctx);
      case 'price-changes':
        return this.priceChanges(ctx);
      case 'discounts':
        return this.discounts(ctx);
      case 'treats':
        return this.treats(ctx);
      case 'staff-matrix':
        return this.staffMatrix(ctx);
      case 'option-sales':
        return optionSales({ ...(await this.optionCtx(ctx)), ...(ctx.q.byBranch === 'yes' ? { branches: ctx.scope.branches } : {}) });
      case 'product-options':
        return productOptions(await this.optionCtx(ctx));
      case 'set-components':
        return setComponents(await this.optionCtx(ctx));
      case 'option-groups':
        return optionGroups({ ...(await this.optionCtx(ctx, ctx.q.usage === 'yes')), usage: ctx.q.usage === 'yes' });
      case 'channels':
        return this.channels(ctx);
      case 'campaigns':
        return this.campaigns(ctx);
      case 'menu-engineering':
        return this.menuEngineering(ctx);
      default:
        return this.network(slug, ctx);
    }
  }

  /** rapor3: personel ve şube ağı raporları (network-reports.ts). */
  private async network(slug: NetworkReport, ctx: Ctx): Promise<ReportResult> {
    if (!(NETWORK_REPORTS as readonly string[]).includes(slug)) throw new NotFoundException('Rapor bulunamadı.');
    const model = await businessModelOf(ctx.tx, ctx.accountId);
    const thresholds = await loadThresholds(ctx.tx, ctx.accountId);
    return buildNetwork(slug, {
      tx: ctx.tx, access: ctx.access, scope: ctx.scope, dropped: ctx.allBranches.filter((b) => !ctx.scope.branchIds.includes(b.id)), q: ctx.q, model, thresholds,
      maxRows: ctx.limit === EXPORT_ROWS ? EXPORT_ROWS : undefined,
      range: async (maxDays, money = true) => (money ? this.range(ctx, maxDays) : this.bounds(ctx, maxDays)),
      settingsRange: (maxDays, branches) => {
        const range = this.bounds(ctx, maxDays);
        this.setMoney(ctx, branches.map((b) => b.currency));
        return range;
      },
      vatByBranch: (range) => this.dayFigures(ctx, range, sql`s.branch_id::text`, 'tax'),
      comparable: (previous) => this.comparable(ctx, previous),
      get unit() {
        return moneyUnit(ctx.money.currency);
      },
    });
  }

  /** POS-2 seçenek raporlarının bağlamı (bkz. option-reports.ts). `money: false`: yalnız tanımlar, para birimi denetlenmez. */
  private async optionCtx(ctx: Ctx, money = true): Promise<OptionReportCtx> {
    const businessIds = [...new Set(ctx.scope.branches.map((b) => b.businessId))];
    const groupIds = optionGroupIds(ctx.q.optionGroups);
    if (groupIds.length) {
      const count = await ctx.tx.posOptionGroup.count({ where: { businessId: { in: businessIds }, id: { in: groupIds } } });
      if (count !== groupIds.length) throw new NotFoundException('Seçim grubu bulunamadı.');
    }
    const range = money ? await this.range(ctx, OPTION_REPORT_MAX_DAYS) : this.bounds(ctx, OPTION_REPORT_MAX_DAYS);
    return {
      tx: ctx.tx,
      where: and([this.ids(ctx.scope), this.days(range), DONE]),
      businessIds,
      groupBy: ctx.q.groupBy,
      q: ctx.q.q,
      groupIds,
      reportGroupId: ctx.q.groupId,
      activeOnly: ctx.q.optionArchive === 'active',
      limit: ctx.limit === EXPORT_ROWS ? EXPORT_ROWS : MAX_ROWS,
    };
  }

  run(access: Access, slug: string, q: DepthQueryDto, lang: Lang = 'tr') {
    const entry = this.entry(slug);
    return this.db.run(access, async (tx) => {
      const ctx = await this.ctx(tx, access, q, false);
      const res = await this.build(entry.slug, ctx);
      return {
        slug: entry.slug,
        title: entry.title,
        description: entry.description,
        paged: !!entry.paged,
        limit: ctx.limit,
        offset: ctx.offset,
        branchCount: ctx.scope.branches.length,
        generatedAt: this.now().toISOString(),
        businessDay: await latestBusinessDay(tx, ctx.scope.branchIds, this.now()),
        ...res,
        // Şube adı gömülü cümle ekran sözlüğünde bulunmaz; sunucu çevirir.
        ...(entry.slug === 'campaigns' ? { rows: res.rows.map((r): Row => ({ ...r, compare: translateText(lang, String(r.compare)) })) } : {}),
        ...ctx.money,
        ...(ctx.units === NO_UNITS ? {} : { appliedUnits: ctx.units, notes: [...unitNotes(ctx.units, lang), ...(res.notes ?? [])] }),
      };
    }, this.txOptions(entry.slug));
  }

  private txOptions(slug: string) {
    return LONG_REPORTS.has(slug) ? { ...SNAPSHOT, timeoutMs: LONG_TIMEOUT_MS } : SNAPSHOT;
  }

  /**
   * CSV, Excel ya da PDF: ekrandaki (ya da `columns` ile seçilen) sütunlar, süzgece uyan
   * bütün satırlar (en fazla 50.000) ve toplam satırı.
   * `scope`: dosyanın kapsadığı şubeler ve raporun istediği ek izin (saklanan dosyada erişim buna göre denetlenir).
   * `timeoutMs`: arka planda hazırlanan dosyanın süre sınırı; verilmezse isteğin olağan sınırı.
   */
  async export(access: Access, slug: string, q: DepthQueryDto, format: ReportFormat = 'csv', lang: Lang = 'tr', opts: { timeoutMs?: number } = {}) {
    const entry = this.entry(slug);
    const keys = columnKeys(q.columns);
    const { ctx, res, daily } = await this.db.run(access, async (tx) => {
      // İşlem süresi dolsa da çalışan sorgu kendiliğinden kesilmez; sınırı veritabanı da uygulasın.
      if (opts.timeoutMs) await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(opts.timeoutMs)}, true)`;
      const ctx = await this.ctx(tx, access, q, true);
      const res = await this.build(entry.slug, ctx);
      const daily = format === 'xlsx' && q.sheets === 'branch' && entry.slug === 'branches' ? await this.branchDays(ctx, res) : [];
      return { ctx, res, daily };
    }, { ...this.txOptions(entry.slug), ...opts });
    const { columns, absent } = pickColumns(entry.slug, res.columns, keys);
    const byDay = q.sheets === 'day' && entry.slug === 'matrix';
    const scope: ExportScope = { branchIds: reportBranches(entry.slug, access, ctx.scope).map((b) => b.id), permission: EXTRA_PERMISSION[entry.slug] ?? null, cost: !!ctx.costShown };
    // Dosya, veritabanı işlemi kapandıktan sonra yazılır; PDF çizimi bağlantı tutmaz.
    const file = await renderReport({
      title: entry.title, res: { ...res, columns }, labelKey: res.columns[0].key, absent, units: ctx.units, currency: ctx.money.currency, lang,
      sheets: format === 'xlsx' && byDay ? this.daySheets(res, lang, ctx.money.currency) : undefined,
      extra: daily.map((d) => ({ ...d, columns: keys.length ? d.columns.filter((c) => c.key === 'day' || keys.includes(c.key)) : d.columns })),
      now: this.now(), timeZone: ctx.scope.branches[0]?.timezone ?? 'Europe/Istanbul',
    }, format);
    const base = `satis-${entry.slug}-${res.range ? `${res.range.fromDay}_${res.range.toDay}` : this.now().toISOString().slice(0, 10)}`;
    const suffix = format !== 'xlsx' ? '' : q.sheets === 'day' ? '-gunluk' : daily.length ? '-subeler' : '';
    const meta = { slug: entry.slug, rows: res.rows.length, from: res.range?.fromDay ?? null, to: res.range?.toDay ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null, ...(file.sheets ? { sheets: file.sheets } : {}) };
    return { filename: `${base}${suffix}.${file.ext}`, mime: file.mime, body: file.body, meta, scope };
  }

  /**
   * Arka planda hazırlanacak dosyanın ve aboneliğin süzgeç denetimi: bölge, format ve sütun
   * seçimi yanlışsa kaydedilirken 400/404 döner, gece gönderilirken değil.
   */
  async checkFilters(access: Access, slug: string, q: DepthQueryDto): Promise<void> {
    if (!q.regions && !q.formats && !q.excludeBranches && !q.columns) return;
    const entry = this.entry(slug);
    const keys = columnKeys(q.columns);
    await this.db.run(access, async (tx) => {
      // Sütunlar tek günle bellidir; bütün dönem boşuna iki kez hesaplanmaz.
      const day = q.to ?? q.from;
      const ctx = await this.ctx(tx, access, { ...q, from: day, to: day }, false);
      if (!keys.length) return;
      let columns: Col[];
      try {
        columns = (await this.build(entry.slug, ctx)).columns;
      } catch (e) {
        // Dönem ya da izin yüzünden açılmayan rapor burada sınanamaz; dosya hazırlanırken nedeni yazılır.
        if (e instanceof HttpException) return;
        throw e;
      }
      pickColumns(entry.slug, columns, keys);
    }, this.txOptions(entry.slug));
  }

  /** Şube raporundaki her şubenin gün gün cirosu; sütunlar ve toplamlar şube raporuyla aynı hesaptandır. */
  private async branchDays(ctx: Ctx, res: ReportResult) {
    const range = res.range!;
    if (res.rows.length * daySpan(range) > EXPORT_ROWS) throw new BadRequestException('Şube sayfaları için şube sayısı ya da dönem çok büyük. Daha az şube ya da daha kısa dönem seçin.');
    const { rows: figures } = await this.dayFigures(ctx, range, sql`s.branch_id::text || '|' || to_char(s.business_date, 'YYYY-MM-DD')`, 'plain');
    const shown = new Set(['receipts', 'guests', 'gross', 'returns', 'net', 'discount', 'treat', 'service', 'waste', 'cancelled', ...METHODS.map((m) => `pay_${m}`)]);
    const metric = res.columns.filter((col) => shown.has(col.key));
    const empty = Object.fromEntries(metric.map((col) => [col.key, 0]));
    const names = new Map(ctx.scope.branches.map((b) => [b.id, b]));
    return res.rows.map((r) => {
      const branch = names.get((r._link as { params: { branchId: string } }).params.branchId)!;
      const today = dayIn(this.now(), branch.timezone);
      const rows: Row[] = [];
      for (let day = range.fromDay; day <= range.toDay; day = addDays(day, 1)) {
        const f = figures.get(`${branch.id}|${day}`);
        // Satışsız gün sıfırla yazılır; henüz gelmemiş gün yazılmaz.
        if (f || day <= today) rows.push({ day, ...(f ?? empty) });
      }
      return { name: branch.name, columns: [c('day', 'İş günü'), ...metric], rows, totals: this.sum(rows, metric) };
    });
  }

  /**
   * Zaman kırılımı Excel'i, gün başına sayfa: ilk sayfa bütün günler (adet ve tutar
   * yan yana), sonra her gün için ayrı sayfa. Satırsız günler atlanır.
   */
  private daySheets(res: ReportResult, lang: Lang = 'tr', currency: string | null = null): { name: string; rows: XlsxCell[][] }[] {
    const days = res.columns.filter((col) => /^b_\d{4}-\d\d-\d\d$/.test(col.key));
    const label = res.columns[0];
    const money = days[0]?.kind === 'money';
    const pick = (row: Row, key: string) => {
      const v = row[key];
      const p = row[`pair_${key}`];
      const amount = money ? v : p;
      const units = money ? p : v;
      return [units === undefined || units === null ? null : qty(units), amount === undefined || amount === null ? null : Math.round(num(amount)) / 100];
    };
    const all: XlsxCell[][] = [[translateText(lang, label.label), ...days.flatMap((d) => [t(lang, '{etiket} adet', { etiket: d.label }), moneyHead(t(lang, '{etiket} tutar (TL)', { etiket: d.label }), currency)])], ...res.rows.map((r) => [String(r[label.key] ?? ''), ...days.flatMap((d) => pick(r, d.key))])];
    const sheets = [{ name: t(lang, 'Bütün günler'), rows: all }];
    for (const d of days) {
      const rows = res.rows.filter((r) => num(r[d.key]) !== 0 || num(r[`pair_${d.key}`]) !== 0);
      if (!rows.length) continue;
      sheets.push({ name: d.label, rows: [[translateText(lang, label.label), t(lang, 'Adet'), moneyHead(t(lang, 'Tutar (TL)'), currency)], ...rows.map((r) => [String(r[label.key] ?? ''), ...pick(r, d.key)])] });
    }
    return sheets;
  }

  /** Süzgeç seçenekleri: aralıktaki satışlarda geçen garson, kategori, cihaz, kanal, masa ve rapor grupları. */
  options(access: Access, q: DepthQueryDto) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.ctx(tx, access, q, false);
      const r = this.bounds(ctx, 1830);
      const W = sql`${this.ids(ctx.scope)} AND ${this.days(r)}`;
      const texts = async (expr: Sql, extra: Sql = sql`TRUE`) =>
        (await tx.$queryRaw<{ v: string }[]>(sql`SELECT DISTINCT ${expr} AS v ${FROM} WHERE ${W} AND ${expr} IS NOT NULL AND ${extra} ORDER BY 1 LIMIT 300`)).map((x) => x.v);
      const [staff, categories, devices, channels, tables, groups] = await Promise.all([
        tx.$queryRaw<{ ref: string; name: string }[]>(sql`
          SELECT ref, MAX(name) AS name FROM (
            SELECT s.staff_ref AS ref, s.staff_name AS name ${FROM} WHERE ${W} AND s.staff_ref IS NOT NULL
            UNION ALL
            SELECT i.staff_ref, i.staff_name ${FROM} JOIN sale_items i ON i.sale_id = s.id WHERE ${W} AND i.staff_ref IS NOT NULL
          ) x GROUP BY ref ORDER BY 2 LIMIT 300`),
        tx.$queryRaw<{ v: string }[]>(sql`SELECT DISTINCT COALESCE(i.category, 'Kategorisiz') AS v ${FROM} JOIN sale_items i ON i.sale_id = s.id WHERE ${W} ORDER BY 1 LIMIT 300`),
        texts(sql`s.device_name`),
        texts(sql`s.channel`),
        tx.$queryRaw<{ key: string; name: string; section: string | null; branch: string }[]>(sql`
          SELECT s.table_key AS key, MAX(s.table_name) AS name, MAX(s.table_section) AS section, br.name AS branch
          ${FROM} WHERE ${W} AND s.table_key IS NOT NULL GROUP BY s.table_key, br.name ORDER BY 4, 3 NULLS FIRST, 2 LIMIT 500`),
        tx.productReportGroup.findMany({ where: { archivedAt: null }, select: { id: true, name: true, accountingCode: true }, orderBy: { name: 'asc' } }),
      ]);
      return {
        today: ctx.scope.period.toDay,
        businessDay: await latestBusinessDay(tx, ctx.scope.branchIds, this.now()),
        staff: staff.map((s) => ({ value: s.ref, label: s.name ?? s.ref })),
        categories: categories.map((x) => x.v),
        devices,
        channels,
        platforms: await texts(sql`COALESCE(${deliveryPlatform},s.channel)`, sql`s.order_type='DELIVERY' OR ${deliveryPlatform} IS NOT NULL`),
        paymentLabels: (await tx.$queryRaw<{ v: string }[]>(sql`SELECT DISTINCT COALESCE(NULLIF(p.label,''),p.method::text) AS v
          ${FROM} JOIN sale_payments p ON p.account_id=s.account_id AND p.sale_id=s.id WHERE ${W} ORDER BY 1`)).map(x => x.v),
        integrations: await texts(sql`COALESCE(${deliveryPlatform},s.channel,'Kanal bilgisi yok')`),
        categoryParents: await tx.$queryRaw(sql`SELECT DISTINCT mc.name, parent.name AS parent FROM pos_menu_categories mc
          LEFT JOIN pos_menu_categories parent ON parent.account_id=mc.account_id AND parent.business_id=mc.business_id AND parent.id=mc.parent_id
          WHERE mc.account_id=${access.accountId}::uuid AND mc.business_id=ANY(${ctx.scope.branches.map(b => b.businessId)}::uuid[])`),
        tables: tables.map((t) => ({ value: t.key, label: [t.section, t.name].filter(Boolean).join(' / '), branch: t.branch })),
        groups,
        ...(await unitOptions(tx, { ...ctx.scope, branches: ctx.allBranches, branchIds: ctx.allBranches.map((b) => b.id) })),
        methods: METHODS.map((m) => ({ value: m, label: labelText(PAYMENT_LABEL[m]) })),
        // d1c: seçenek raporlarının seçim grubu süzgeci (arşivdekiler sonda).
        optionGroups: (
          await tx.posOptionGroup.findMany({ where: { businessId: { in: [...new Set(ctx.scope.branches.map((b) => b.businessId))] } }, select: { id: true, name: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 300 })
        )
          .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
          .map((g) => ({ value: g.id, label: g.archivedAt ? `${g.name} (arşivde)` : g.name })),
      };
    });
  }

  // ---- S6: kalem dökümü ----

  private async items(ctx: Ctx): Promise<ReportResult> {
    const range = this.bounds(ctx);
    // Açık adisyonun taslağı henüz satış değildir, işletme ayarının birimindedir.
    await this.check(ctx, [range], this.settings(ctx));
    const q = ctx.q;
    // Tamamlanan satışlara ek olarak yalnız silinen taslakları al. Açık
    // adisyonun diğer kalemleri varsayılan satış toplamına girmemeli.
    const drafts = (q.deleted === 'yes' || q.unposted === 'yes' || q.approved === 'no') &&
      q.state !== 'done' && q.approved !== 'yes' && q.unposted !== 'no' && q.deleted !== 'no' && !q.unknownKitchen;
    const state = drafts && !q.state ? sql`(${DONE} OR i.draft)` : this.stateFilter(q);
    const parts = [this.ids(ctx.scope), this.days(range), state, ...this.itemFilters(q)];
    if (q.unknownKitchen) parts.push(sql`i.deleted AND i.sent IS NULL`);
    if (q.discountLabel) parts.push(sql`s.discount_total>0 AND ${discountKey(q.discountGroup ?? 'name')}=${q.discountLabel}`);
    if (!q.deleted && !q.waste && !q.unposted && !q.approved && !q.unknownKitchen) parts.push(sql`NOT i.deleted`);
    const flags: [string | undefined, Sql][] = [
      [q.treated, TREATED], [q.discounted, sql`(i.discount_total>0 OR (NOT i.deleted AND s.discount_total>0 AND s.discount_name IS NOT NULL))`],
      [q.deleted, sql`i.deleted`], [q.waste, sql`i.waste`], [q.unposted, sql`(i.deleted AND NOT i.sent)`],
      [q.approved, sql`(NOT i.deleted OR i.sent)`],
    ];
    for (const [choice, expr] of flags) if (choice) parts.push(sql`${expr} = ${choice === 'yes'}`);
    if (ctx.q.line === 'treat') parts.push(sql`(i.treat OR i.treat_part > 0)`);
    if (ctx.q.line === 'discounted') parts.push(sql`i.discount_total > 0`);
    if (ctx.q.line === 'bundle') parts.push(sql`i.in_bundle`);
    const W = and(parts);
    const J = drafts ? withDraftTickets(ctx.accountId, ctx.scope.branchIds, labelKeyOf('Satış ekranı')) : sql`${FROM} ${receiptLines}`;
    // İade satırı da toplam gibi eksidir: indirilen dosyada sütunu toplayan aynı tutara ulaşır.
    const [rows, [t]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${stamp(LOCAL)} AS at, to_char(s.business_date, 'YYYY-MM-DD') AS day, br.name AS branch, s.id::text AS sale_id, ${RECEIPT} AS receipt,
          s.table_name, i.deleted, i.sent, i.removed_by, i.waste, ${signed(TREAT_VALUE)} AS gross,
          COALESCE(i.discount_reason, s.discount_reason) AS reason, i.name, i.product_code, i.category, ${signed(sql`i.quantity`)}::float8 AS quantity, i.unit_price, ${signed(sql`i.total`)} AS total, ${signed(sql`i.discount_total`)} AS discount_total,
          COALESCE(i.discount_name, CASE WHEN i.discount_total > 0 THEN s.discount_name END) AS discount_name,
          i.treat, CASE WHEN i.treat OR i.treat_part > 0 THEN ${LINE_TREAT_VALUE} END AS treat_value, i.in_bundle, COALESCE(i.staff_name, s.staff_name) AS staff, s.channel, s.status::text AS status, s.type::text AS type, i.note
        ${J} WHERE ${W} ORDER BY s.sold_at DESC, s.id, i.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COUNT(*)::int AS n, COALESCE(SUM(${signed(ITEM_UNITS)}) FILTER (WHERE NOT i.deleted), 0)::float8 AS quantity, COALESCE(SUM(${signed(sql`i.total`)}), 0)::float8 AS total,
          COALESCE(SUM(${signed(sql`i.discount_total`)}), 0)::float8 AS discount, COALESCE(SUM(${LINE_TREAT_VALUE}), 0)::float8 AS treat
        ${J} WHERE ${W}`),
    ]);
    return {
      range,
      count: num(t.n),
      sections: [await this.receiptCheck(ctx, range, num(t.total))],
      columns: [c('at', 'Tarih'), c('day', 'İş günü'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('table', 'Masa'), c('name', 'Ürün'), c('code', 'Kod'), c('category', 'Kategori'), c('quantity', 'Adet', 'number'), c('unitPrice', 'Birim fiyat', 'money'), c('total', 'Tutar', 'money'), c('discount', 'İndirim', 'money'), c('gross', 'Brüt toplam', 'money'), c('discountName', 'İndirim adı'), c('reason', 'İndirim sebebi'), c('kitchen', 'Mutfak'), c('deleted', 'Silindi', 'bool'), c('waste', 'Atık', 'bool'), c('removedBy', 'Silen personel'), c('treat', 'İkram', 'bool'), c('treatValue', 'İkram değeri', 'money'), c('bundle', 'Menü içinde', 'bool'), c('staff', 'Garson'), c('channel', 'Kanal'), c('status', 'Durum'), c('note', 'Not')],
      rows: rows.map((r) => ({
        at: r.at, day: r.day, branch: r.branch, receipt: r.receipt, table: r.table_name, name: r.name, code: r.product_code, category: r.category ?? 'Kategorisiz',
        gross: num(r.gross), reason: r.reason, kitchen: kitchenLabel(!!r.deleted, r.sent as boolean | null), deleted: !!r.deleted, waste: !!r.waste, removedBy: r.removed_by,
        quantity: qty(r.quantity), unitPrice: num(r.unit_price), total: num(r.total), discount: num(r.discount_total), discountName: r.discount_name, treat: !!r.treat,
        treatValue: r.treat_value === null ? null : num(r.treat_value), bundle: !!r.in_bundle, staff: r.staff, channel: r.channel, status: r.sale_id ? statusText(r.status, r.type) : 'Fişsiz taslak', note: r.note, _saleId: r.sale_id,
      })),
      totals: { quantity: qty(t.quantity), total: num(t.total), discount: num(t.discount), treatValue: num(t.treat) },
      cards: [
        { key: 'lines', label: 'Kalem', value: num(t.n), kind: 'number' },
        { key: 'quantity', label: 'Toplam adet', value: qty(t.quantity), kind: 'number' },
        { key: 'total', label: 'Toplam tutar', value: num(t.total), kind: 'money' },
        { key: 'discount', label: 'Satır indirimi', value: num(t.discount), kind: 'money' },
        { key: 'treat', label: 'İkram değeri', value: num(t.treat), kind: 'money', hint: 'Liste fiyatıyla; müşteriden alınmadı' },
      ],
    };
  }

  // ---- S7: ödemeler ----

  private async payments(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const P = sql`(
      SELECT p.sale_id, p.method::text AS method, p.label, p.amount, p.bank_name, p.auth_code, p.reference_no, p.terminal_id, p.batch_no, p.card_last4, p.origin, p.paid_at, p.staff_name, 'OK' AS state, NULL::text AS removed_by
      FROM sale_payments p
      UNION ALL
      SELECT v.sale_id, v.method::text, v.label, v.amount, v.bank_name, v.auth_code, v.reference_no, v.terminal_id, v.batch_no, v.card_last4, v.origin, v.paid_at, v.staff_name, v.state, v.removed_by_name
      FROM sale_void_payments v
    ) p`;
    const parts = [this.ids(ctx.scope), this.days(range), ...this.saleFilters(ctx.q)];
    if (ctx.q.method) parts.push(sql`p.method = ${ctx.q.method}`);
    if (ctx.q.payState) parts.push(sql`p.state = ${ctx.q.payState.toUpperCase()}`);
    if (ctx.q.q?.trim()) {
      parts.push(sql`(${trMatch(RECEIPT, ctx.q.q)} OR ${trMatch(sql`p.reference_no`, ctx.q.q)} OR ${trMatch(sql`p.auth_code`, ctx.q.q)} OR ${trMatch(sql`p.bank_name`, ctx.q.q)} OR ${trMatch(sql`p.label`, ctx.q.q)} OR ${trMatch(sql`p.terminal_id`, ctx.q.q)})`);
    }
    const W = and(parts);
    const J = sql`${FROM} JOIN ${P} ON p.sale_id = s.id`;
    const OK = sql`p.state = 'OK' AND ${DONE}`;
    const [rows, [t], methods] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${stamp(sql`${localOf(sql`COALESCE(p.paid_at, s.sold_at)`)}`)} AS at, br.name AS branch, s.id::text AS sale_id, ${RECEIPT} AS receipt, p.method, p.label,
          ${signed(sql`p.amount`)} AS amount, p.bank_name, p.auth_code, p.reference_no, p.terminal_id, p.batch_no, p.card_last4, p.origin,
          COALESCE(p.staff_name, s.staff_name) AS staff, p.state, p.removed_by, s.status::text AS status, s.type::text AS type
        ${J} WHERE ${W} ORDER BY COALESCE(p.paid_at, s.sold_at) DESC, s.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COUNT(*)::int AS n, COALESCE(SUM(${signed(sql`p.amount`)}) FILTER (WHERE ${OK}), 0)::float8 AS ok,
          COUNT(*) FILTER (WHERE p.state = 'FAILED')::int AS failed_n, COALESCE(SUM(p.amount) FILTER (WHERE p.state = 'FAILED'), 0)::float8 AS failed,
          COUNT(*) FILTER (WHERE p.state = 'REMOVED')::int AS removed_n, COALESCE(SUM(p.amount) FILTER (WHERE p.state = 'REMOVED'), 0)::float8 AS removed,
          COUNT(*) FILTER (WHERE p.state = 'PENDING')::int AS pending_n
        ${J} WHERE ${W}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT p.method, COALESCE(p.label, '') AS label, COUNT(*)::int AS n, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount
        ${J} WHERE ${W} AND ${OK} GROUP BY 1, 2 ORDER BY 4 DESC`),
    ]);
    const okTotal = num(t.ok);
    return {
      range,
      count: num(t.n),
      columns: [c('at', 'Tarih'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('method', 'Ödeme tipi'), c('label', 'Kasadaki adı'), c('amount', 'Tutar', 'money'), c('state', 'Durum'), c('bank', 'Banka'), c('authCode', 'Yetki kodu'), c('reference', 'Referans no'), c('terminal', 'Terminal'), c('batch', 'Batch'), c('card', 'Kart (son 4)'), c('origin', 'Kaynak'), c('staff', 'Alan'), c('removedBy', 'Silen'), c('saleStatus', 'Fiş durumu')],
      rows: rows.map((r) => ({
        at: r.at, branch: r.branch, receipt: r.receipt, method: methodText(r.method), label: r.label, amount: num(r.amount), state: PAY_STATE_LABEL[String(r.state)] ?? r.state,
        bank: r.bank_name, authCode: r.auth_code, reference: r.reference_no, terminal: r.terminal_id, batch: r.batch_no, card: r.card_last4 ? `**** ${String(r.card_last4)}` : null,
        origin: r.origin, staff: r.staff, removedBy: r.removed_by, saleStatus: statusText(r.status, r.type), _saleId: r.sale_id,
      })),
      totals: { amount: okTotal },
      cards: [
        { key: 'ok', label: 'Tahsil edilen', value: okTotal, kind: 'money', hint: 'Tamamlanan fişlerin geçerli ödemeleri' },
        { key: 'count', label: 'Ödeme satırı', value: num(t.n), kind: 'number' },
        { key: 'failed', label: 'Başarısız', value: num(t.failed), kind: 'money', hint: `Başarısız deneme: ${num(t.failed_n)}` },
        { key: 'removed', label: 'Silinen ödeme', value: num(t.removed), kind: 'money', hint: `Silinen satır: ${num(t.removed_n)}` },
        { key: 'pending', label: 'Bekleyen', value: num(t.pending_n), kind: 'number' },
      ],
      sections: [
        {
          title: 'Ödeme tiplerine göre',
          columns: [c('method', 'Ödeme tipi'), c('label', 'Kasadaki adı'), c('count', 'Adet', 'number'), c('amount', 'Tutar', 'money'), c('share', 'Pay', 'percent')],
          rows: methods.map((m) => ({ method: methodText(m.method), label: m.label || null, count: num(m.n), amount: num(m.amount), share: pct(num(m.amount), okTotal) })),
        },
      ],
      notes: ['Toplam satırı yalnızca tamamlanan fişlerin geçerli ödemelerini toplar. Ödeme satırı gönderilmeyen fişler bu listede görünmez.'],
    };
  }

  // ---- S8: gün defteri ----

  /**
   * Fiş, ödeme, silinen ve KDV toplamları; `key` satırın anahtarıdır. `only`: `plain` KDV'yi, `tax` ödeme ve silineni okumaz.
   * Bütün toplamlar veritabanında alınır: fişler tek tek okunursa on şubenin yılı 30 saniyeye sığmaz.
   */
  private async dayFigures(ctx: Ctx, range: DayRange, key: Sql, only?: 'tax' | 'plain', saleIds?: string[]) {
    const withTax = only !== 'plain';
    const withRest = only !== 'tax';
    const W = sql`${this.ids(ctx.scope)} AND ${this.days(range)} AND ${and([...this.saleFilters(ctx.q), ...(saleIds ? [sql`s.id = ANY(${saleIds}::uuid[])`] : [])])}`;
    const [sales, vat, pays, removed] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${key} AS k,
          COUNT(*) FILTER (WHERE ${SALE})::int AS receipts,
          COALESCE(SUM(s.guest_count) FILTER (WHERE ${SALE}), 0)::int AS guests,
          COALESCE(SUM(${REVENUE}) FILTER (WHERE ${SALE}), 0)::float8 AS gross,
          COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns,
          COALESCE(SUM(s.discount_total) FILTER (WHERE ${DONE}), 0)::float8 AS discount,
          COALESCE(SUM(s.treat_total) FILTER (WHERE ${DONE}), 0)::float8 AS treat,
          COALESCE(SUM(${signed(sql`s.service_charge`)}) FILTER (WHERE ${DONE}), 0)::float8 AS service,
          COALESCE(SUM(s.tip_total) FILTER (WHERE ${DONE}), 0)::float8 AS tip,
          COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled_n,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled,
          COUNT(*) FILTER (WHERE s.status = 'OPEN')::int AS open_n,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'OPEN'), 0)::float8 AS open
        ${SALES} WHERE ${W} GROUP BY 1`),
      withTax ? vatFigures(ctx.tx, W, key) : { rows: new Map<string, VatFigure>(), rates: [] },
      !withRest ? [] : ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${key} AS k, p.method::text AS method, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount
        ${SALES} JOIN sale_payments p ON p.sale_id = s.id WHERE ${W} AND ${DONE} GROUP BY 1, 2`),
      !withRest ? [] : ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${key} AS k, COALESCE(SUM(r.total) FILTER (WHERE NOT r.waste), 0)::float8 AS removed, COALESCE(SUM(r.total) FILTER (WHERE r.waste), 0)::float8 AS waste
        ${SALES} JOIN sale_removed_items r ON r.sale_id = s.id WHERE ${W} GROUP BY 1`),
    ]);
    const { rates } = vat;
    const out = new Map<string, Row>();
    const of = (k: unknown) => {
      const key2 = String(k);
      let row = out.get(key2);
      if (!row) {
        row = { receiptTotal: 0, taxDelta: 0, unallocated: 0, receipts: 0, guests: 0, gross: 0, returns: 0, net: 0, taxBase: 0, tax: 0, taxUnknown: 0, discount: 0, treat: 0, service: 0, tip: 0, cancelled: 0, cancelledCount: 0, removed: 0, waste: 0, open: 0, openCount: 0 };
        for (const bp of rates) row[`tax_${bp}`] = 0;
        for (const m of METHODS) row[`pay_${m}`] = 0;
        out.set(key2, row);
      }
      return row;
    };
    for (const s of sales) {
      Object.assign(of(s.k), {
        receipts: num(s.receipts), guests: num(s.guests), gross: num(s.gross), returns: num(s.returns), net: num(s.gross) - num(s.returns), discount: num(s.discount), treat: num(s.treat),
        service: num(s.service), tip: num(s.tip), cancelled: num(s.cancelled), cancelledCount: num(s.cancelled_n), open: num(s.open), openCount: num(s.open_n),
      });
    }
    for (const [k, v] of vat.rows) Object.assign(of(k), v);
    for (const p of pays) of(p.k)[`pay_${String(p.method)}`] = num(p.amount);
    for (const r of removed) Object.assign(of(r.k), { removed: num(r.removed), waste: num(r.waste) });
    for (const row of out.values()) {
      row.paymentTotal = METHODS.reduce((sum, m) => sum + num(row[`pay_${m}`]), 0);
      row.paymentDifference = num(row.receiptTotal) - num(row.paymentTotal);
    }
    return { rows: out, rates };
  }

  /** `fromReceipt`: KDV'si yalnız fişte yazan tutar varsa sütunu açılır. */
  private ledgerColumns(rates: number[], fromReceipt = false): Col[] {
    return [
      c('receipts', 'Fiş', 'number'), c('guests', 'Kişi', 'number'), c('gross', 'Brüt satış', 'money'), c('returns', 'İade', 'money'), c('net', 'Net ciro', 'money'),
      c('receiptTotal', 'Fiş toplamı', 'money'), c('paymentTotal', 'Ödeme toplamı', 'money'), c('paymentDifference', 'Fiş − ödeme', 'money'), c('unallocated', 'Kalemlere dağılmayan tutar', 'money'), c('taxDelta', 'Fiş KDV farkı', 'money'),
      c('taxBase', 'KDV matrahı', 'money'), ...rates.map((bp) => c(`tax_${bp}`, `KDV %${bp / 100}`, 'money')), ...(fromReceipt ? [c('receiptTax', 'Oranı yazmayan KDV', 'money')] : []), c('tax', 'KDV toplamı', 'money'), c('taxUnknown', 'KDV oranı bilinmeyen satış', 'money'),
      c('discount', 'İndirim', 'money'), c('treat', 'İkram', 'money'), c('service', 'Servis ücreti', 'money'), c('tip', 'Bahşiş', 'money'),
      c('cancelled', 'İptal', 'money'), c('removed', 'Silinen ürün', 'money'), c('waste', 'Atık', 'money'),
      ...METHODS.map((m) => c(`pay_${m}`, PAYMENT_LABEL[m], 'money')), c('openCount', 'Açık adisyon', 'number'),
    ];
  }

  private sum(rows: Row[], columns: Col[]): Row {
    const t: Row = {};
    for (const col of columns) if (col.kind === 'money' || col.kind === 'number') t[col.key] = rows.reduce((a, r) => a + num(r[col.key]), 0);
    return t;
  }

  /** KDV oranı dökümü: matrah ve vergi toplamı aynı rakamların KDV matrahı ve KDV toplamıdır. */
  private taxSection(rates: number[], fig: Row): Section {
    return {
      title: 'KDV dökümü',
      columns: [c('rate', 'Oran'), c('base', 'Matrah', 'money'), c('tax', 'KDV', 'money')],
      rows: [
        ...rates.map((bp) => ({ rate: `%${bp / 100}`, base: num(fig[`base_${bp}`]), tax: num(fig[`tax_${bp}`]) })),
        ...(num(fig.receiptBase) || num(fig.receiptTax) ? [{ rate: RECEIPT_VAT, base: num(fig.receiptBase), tax: num(fig.receiptTax) }] : []),
        ...(num(fig.taxDelta) ? [{ rate: 'Fiş KDV farkı', base: -num(fig.taxDelta), tax: num(fig.taxDelta) }] : []),
        ...(num(fig.unallocated) ? [{ rate: 'Kalemlere dağılmayan', base: num(fig.unallocated), tax: null }] : []),
        ...(num(fig.taxUnknown) ? [{ rate: 'Oranı bilinmeyen', base: num(fig.taxUnknown), tax: null }] : []),
      ],
    };
  }

  private async ledger(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx, 92);
    const f = await this.dayFigures(ctx, range, sql`to_char(s.business_date, 'YYYY-MM-DD')`);
    const metric = this.ledgerColumns(f.rates, [...f.rows.values()].some((r) => num(r.receiptTax) !== 0));
    const rows = [...f.rows.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, r]) => ({ day, ...r, _link: { slug: 'ledger-day', params: { day } } }));
    const totals = this.sum(rows, metric);
    const asc = [...rows].reverse();
    return {
      range,
      columns: [c('day', 'İş günü'), ...metric],
      rows,
      totals,
      cards: [
        { key: 'net', label: 'Net ciro', value: num(totals.net), kind: 'money' },
        { key: 'receipts', label: 'Fiş', value: num(totals.receipts), kind: 'number' },
        { key: 'tax', label: 'KDV', value: num(totals.tax), kind: 'money', hint: 'Fişteki vergi, yoksa oranı bilinen kalemler' },
        { key: 'discount', label: 'İndirim', value: num(totals.discount), kind: 'money' },
        { key: 'cancelled', label: 'İptal', value: num(totals.cancelled), kind: 'money' },
        { key: 'removed', label: 'Silinen + atık', value: num(totals.removed) + num(totals.waste), kind: 'money', hint: 'Satış tarafındaki tutar; maliyeti stok aşamasında' },
      ],
      chart: { labels: asc.map((r) => r.day), series: [{ name: 'Net ciro', values: asc.map((r) => num((r as Row).net)) }], kind: 'money' },
      notes: [LEDGER_TAX_NOTE, 'Oranı bilinmeyen tutarlar ayrı sütundadır.', 'Silinen ürün ve atık tutarları satış fiyatıyladır; ciroya katılmaz.'],
    };
  }

  /**
   * Her fiş bir satır; sayılar gün defterinin hesabından (`dayFigures`) fiş fiş okunur, toplam bütün dönemindir.
   * Dönemde hiç geçmeyen ödeme tipi ve tutar türü sütun açmaz.
   */
  private async ledgerReceipts(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx, 92);
    const W = sql`${this.ids(ctx.scope)} AND ${this.days(range)} AND ${and(this.saleFilters(ctx.q))} AND s.status <> 'OPEN'`;
    const [rows, [n], all] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.id::text AS sale_id, ${stamp(LOCAL)} AS at, to_char(s.business_date, 'YYYY-MM-DD') AS day, br.name AS branch, ${RECEIPT} AS receipt, s.table_name, s.staff_name, s.channel,
          s.status::text AS status, s.type::text AS type
        ${FROM} WHERE ${W} ORDER BY s.business_date, s.sold_at, s.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT COUNT(*)::int AS n ${FROM} WHERE ${W}`),
      this.dayFigures(ctx, range, sql`'d'`),
    ]);
    const fig = all.rows.get('d') ?? {};
    const each = rows.length ? (await this.dayFigures(ctx, range, sql`s.id::text`, undefined, rows.map((r) => String(r.sale_id)))).rows : new Map<string, Row>();
    const used = (col: Col) => num(fig[col.key]) !== 0 || [...each.values()].some((r) => num(r[col.key]) !== 0);
    const metric = [
      c('receiptTotal', 'Fiş toplamı', 'money'), c('discount', 'İndirim', 'money'),
      ...[c('treat', 'İkram', 'money'), c('service', 'Servis ücreti', 'money')].filter(used),
      c('taxBase', 'KDV matrahı', 'money'), c('tax', 'KDV toplamı', 'money'),
      ...all.rates.flatMap((bp) => [c(`base_${bp}`, `Matrah %${bp / 100}`, 'money'), c(`tax_${bp}`, `KDV %${bp / 100}`, 'money')]),
      ...[c('taxUnknown', 'KDV oranı bilinmeyen satış', 'money'), c('unallocated', 'Kalemlere dağılmayan tutar', 'money'), c('taxDelta', 'Fiş KDV farkı', 'money'), c('receiptBase', 'Oranı yazmayan matrah', 'money'), c('receiptTax', 'Oranı yazmayan KDV', 'money')].filter(used),
      c('paymentTotal', 'Ödeme toplamı', 'money'),
      ...[...METHODS.map((m) => c(`pay_${m}`, PAYMENT_LABEL[m], 'money')), c('tip', 'Bahşiş', 'money'), c('cancelled', 'İptal', 'money')].filter(used),
    ];
    const values = (r: Row | undefined) => Object.fromEntries(metric.map((col) => [col.key, num(r?.[col.key])]));
    return {
      range,
      count: num(n.n),
      notes: [LEDGER_TAX_NOTE, 'KDV göndermeyen kasada vergi her fişte ayrı yuvarlanır; satırların toplamı alttaki toplamdan kuruş kadar ayrılabilir.', 'İade eksi yazılır. İptal edilen fişin tutarı yalnız İptal sütunundadır. Açık adisyon listede yoktur.'],
      columns: [c('at', 'Tarih'), c('day', 'İş günü'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('table', 'Masa'), c('staff', 'Garson'), c('channel', 'Kanal'), c('status', 'Durum'), ...metric],
      rows: rows.map((r) => ({
        at: r.at, day: r.day, branch: r.branch, receipt: r.receipt, table: r.table_name, staff: r.staff_name, channel: r.channel, status: statusText(r.status, r.type),
        ...values(each.get(String(r.sale_id))), _saleId: r.sale_id,
      })),
      totals: values(fig),
      cards: [
        { key: 'count', label: 'Fiş', value: num(n.n), kind: 'number' },
        { key: 'receiptTotal', label: 'Fiş toplamı', value: num(fig.receiptTotal), kind: 'money' },
        { key: 'taxBase', label: 'KDV matrahı', value: num(fig.taxBase), kind: 'money' },
        { key: 'tax', label: 'KDV toplamı', value: num(fig.tax), kind: 'money' },
        { key: 'paymentTotal', label: 'Ödeme toplamı', value: num(fig.paymentTotal), kind: 'money' },
      ],
      sections: [this.taxSection(all.rates, fig)],
    };
  }

  private async ledgerDay(ctx: Ctx): Promise<ReportResult> {
    const day = this.oneDay(ctx, ctx.q.day);
    const range = { fromDay: day, toDay: day };
    await this.check(ctx, [range]);
    const f = await this.dayFigures(ctx, range, sql`'d'`);
    const fig = f.rows.get('d') ?? {};
    const W = sql`${this.ids(ctx.scope)} AND ${this.days(range)} AND ${and(this.saleFilters(ctx.q))}`;
    const [rows, [n]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.id::text AS sale_id, ${stamp(LOCAL)} AS at, br.name AS branch, ${RECEIPT} AS receipt, s.table_name, s.guest_count, s.staff_name, s.channel, ${RECEIPT_AMOUNT} AS total, s.discount_total,
          s.status::text AS status, s.type::text AS type,
          (SELECT string_agg(COALESCE(p.label, p.method::text), ', ' ORDER BY p.amount DESC) FROM sale_payments p WHERE p.sale_id = s.id) AS pays
        ${FROM} WHERE ${W} ORDER BY s.sold_at, s.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT COUNT(*)::int AS n ${FROM} WHERE ${W}`),
    ]);
    const net = num(fig.net);
    return {
      range,
      count: num(n.n),
      notes: [LEDGER_TAX_NOTE],
      columns: [c('at', 'Saat'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('table', 'Masa'), c('guests', 'Kişi', 'number'), c('staff', 'Garson'), c('channel', 'Kanal'), c('total', 'Tutar', 'money'), c('discount', 'İndirim', 'money'), c('payments', 'Ödeme'), c('status', 'Durum')],
      rows: rows.map((r) => ({
        at: r.at, branch: r.branch, receipt: r.receipt, table: r.table_name, guests: r.guest_count === null ? null : num(r.guest_count), staff: r.staff_name, channel: r.channel,
        total: num(r.total), discount: num(r.discount_total), payments: r.pays, status: statusText(r.status, r.type), _saleId: r.sale_id,
      })),
      cards: [
        { key: 'receiptTotal', label: 'Fiş toplamı', value: num(fig.receiptTotal), kind: 'money' },
        { key: 'paymentDifference', label: 'Fiş − ödeme', value: num(fig.paymentDifference), kind: 'money' },
        { key: 'net', label: 'Net ciro', value: net, kind: 'money' },
        { key: 'receipts', label: 'Fiş', value: num(fig.receipts), kind: 'number' },
        { key: 'guests', label: 'Kişi', value: num(fig.guests), kind: 'number' },
        { key: 'discount', label: 'İndirim', value: num(fig.discount), kind: 'money' },
        { key: 'treat', label: 'İkram', value: num(fig.treat), kind: 'money' },
        { key: 'cancelled', label: 'İptal', value: num(fig.cancelled), kind: 'money', hint: `${num(fig.cancelledCount)} fiş` },
        { key: 'removed', label: 'Silinen ürün', value: num(fig.removed), kind: 'money' },
        { key: 'waste', label: 'Atık', value: num(fig.waste), kind: 'money' },
      ],
      sections: [
        this.taxSection(f.rates, fig),
        {
          title: 'Ödeme tipleri',
          columns: [c('method', 'Ödeme tipi'), c('amount', 'Tutar', 'money'), c('share', 'Pay', 'percent')],
          rows: METHODS.filter((m) => num(fig[`pay_${m}`])).map((m) => ({ method: PAYMENT_LABEL[m], amount: num(fig[`pay_${m}`]), share: pct(num(fig[`pay_${m}`]), net) })),
        },
      ],
    };
  }

  // ---- S9: şube ciroları ----

  /** Paket platformlarının şube şube cirosu; en çok satan 20'si ayrı sütun, kalanı "Diğer". */
  private async branchPlatforms(ctx: Ctx, range: DayRange) {
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT s.branch_id::text AS b, ${PLATFORM} AS label, COALESCE(SUM(${SIGNED}), 0)::float8 AS net
      ${SALES} ${deliveries(ctx.scope, range)} WHERE ${and([this.ids(ctx.scope), this.days(range), DONE, ...this.saleFilters(ctx.q)])} AND ${IS_DELIVERY} GROUP BY 1, 2`);
    const totals = new Map<string, number>();
    for (const r of raw) totals.set(String(r.label), (totals.get(String(r.label)) ?? 0) + num(r.net));
    const ordered = [...totals].sort((a, b) => b[1] - a[1]).map(([label]) => label);
    const shown = new Set(ordered.slice(0, PLATFORM_COLUMNS));
    const keyOf = (label: string) => shown.has(label) ? `platform_${label}` : 'platformOther';
    const platformNet = new Map<string, number>();
    for (const r of raw) {
      const k = `${r.b}|${keyOf(String(r.label))}`;
      platformNet.set(k, (platformNet.get(k) ?? 0) + num(r.net));
    }
    const rest = ordered.length - shown.size;
    return { platformNet, platforms: [...[...shown].map((label) => ({ key: keyOf(label), label: labelText(DELIVERY_CHANNEL_LABEL[label]) ?? label })), ...(rest ? [{ key: 'platformOther', label: tmsg('Diğer ({sayi})', { sayi: rest }) }] : [])] };
  }

  private async branches(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const unit = moneyUnit(ctx.money.currency);
    const span = daySpan(range);
    const prev = { fromDay: addDays(range.fromDay, -span), toDay: addDays(range.fromDay, -1) };
    // KDV bu raporda gösterilmez; önceki dönemin yalnız net cirosu gerekir.
    const now = await this.dayFigures(ctx, range, sql`s.branch_id::text`, 'plain');
    // Önceki dönem başka para birimindeyse sıfır değil boş gösterilir.
    const compared = await this.comparable(ctx, prev);
    const before = new Map(!compared ? [] : (await ctx.tx.$queryRaw<{ b: string; net: number }[]>(sql`
      SELECT s.branch_id::text AS b, COALESCE(SUM(${SIGNED}), 0)::float8 AS net
      ${SALES} WHERE ${and([this.ids(ctx.scope), this.days(prev), DONE, ...this.saleFilters(ctx.q)])} GROUP BY 1`)).map((x) => [x.b, num(x.net)]));
    const { platforms, platformNet } = await this.branchPlatforms(ctx, range);
    const totalNet = [...now.rows.values()].reduce((a, r) => a + num(r.net), 0);
    // u-rapor-satis (37): "Cari ödemeler ve ikramlar ortalamaya katılmasın" ayarı açık işletmenin
    // şubelerinde ortalama hesap, anasayfadaki gibi cariye yazılan ve tutarı 0 (tamamı ikram) fişler olmadan.
    const posSettings = await ctx.tx.posSettings.findMany({ where: { businessId: { in: [...new Set(ctx.scope.branches.map((b) => b.businessId))] } }, select: { businessId: true, settings: true } });
    const excluding = new Set(posSettings.filter((x) => readLayer(x.settings).averageExcludesAccountAndTreat === true).map((x) => x.businessId));
    const plain = excluding.size
      ? new Map((await ctx.tx.$queryRaw<Row[]>(sql`
          SELECT s.branch_id::text AS b, COALESCE(SUM(${REVENUE}), 0)::float8 AS gross, COUNT(*)::int AS receipts ${FROM}
          WHERE ${and([this.ids(ctx.scope), this.days(range), SALE, ...this.saleFilters(ctx.q), sql`s.total > 0`, sql`NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')`])}
          GROUP BY 1`)).map((r) => [String(r.b), r]))
      : new Map<string, Row>();
    const basketOf = (b: { id: string; businessId: string }, gross: number, receipts: number) => {
      if (!excluding.has(b.businessId)) return { gross, receipts };
      const p = plain.get(b.id);
      return { gross: num(p?.gross), receipts: num(p?.receipts) };
    };
    let basketGross = 0;
    let basketReceipts = 0;
    let allGross = 0;
    let allReceipts = 0;
    const rows = ctx.scope.branches
      .filter((b) => !b.archived || now.rows.has(b.id))
      .map((b) => {
        const r = now.rows.get(b.id) ?? {};
        const net = num(r.net);
        const receipts = num(r.receipts);
        const guests = num(r.guests);
        const prevNet = compared ? (before.get(b.id) ?? 0) : null;
        const basket = basketOf(b, num(r.gross), receipts);
        basketGross += basket.gross;
        basketReceipts += basket.receipts;
        allGross += num(r.gross);
        allReceipts += receipts;
        const row: Row = {
          branch: b.name, business: b.businessName, receipts, guests, gross: num(r.gross), returns: num(r.returns), net, share: pct(net, totalNet),
          avgBasket: basket.receipts ? Math.round(basket.gross / basket.receipts) : 0,
          // Kapatma turu (37): hariç tutulanlar dahil ortalama (bütün fişler), yan yana.
          avgBasketAll: receipts ? Math.round(num(r.gross) / receipts) : 0,
          perGuest: guests ? Math.round(net / guests) : null, discount: num(r.discount), treat: num(r.treat),
          service: num(r.service), waste: num(r.waste),
          cancelled: num(r.cancelled), prevNet, change: prevNet === null ? null : change(net, prevNet), _link: { slug: 'ledger', params: { branchId: b.id } },
        };
        for (const m of METHODS) row[`pay_${m}`] = num(r[`pay_${m}`]);
        for (const p of platforms) row[p.key] = num(platformNet.get(`${b.id}|${p.key}`));
        return row;
      })
      .sort((a, b) => num(b.net) - num(a.net));
    const businesses = new Set(ctx.scope.branches.map((b) => b.businessId));
    const excluded = [...businesses].filter((id) => excluding.has(id)).length;
    // Ayar hiçbir işletmede açık değilse iki ortalama aynıdır; tek sütun kalır.
    const avgColumns = excluded
      ? [c('avgBasket', 'Ortalama hesap (hariç tutulanlar olmadan)', 'money'), c('avgBasketAll', 'Ortalama hesap (bütün fişler)', 'money')]
      : [c('avgBasket', 'Ortalama hesap', 'money')];
    const columns = [
      c('branch', 'Şube'), c('business', 'İşletme'), c('receipts', 'Fiş', 'number'), c('guests', 'Kişi', 'number'), c('gross', 'Brüt satış', 'money'), c('returns', 'İade', 'money'), c('net', 'Net ciro', 'money'),
      c('share', 'Pay', 'percent'), ...avgColumns, c('perGuest', 'Kişi başı', 'money'), c('discount', 'İndirim', 'money'), c('treat', 'İkram', 'money'),
      c('service', 'Servis ücreti', 'money'), c('waste', 'Zayi', 'money'), c('cancelled', 'İptal', 'money'),
      ...METHODS.map((m) => c(`pay_${m}`, PAYMENT_LABEL[m], 'money')), ...platforms.map((p) => c(p.key, p.label, 'money')), c('prevNet', 'Önceki dönem', 'money'), c('change', 'Değişim', 'percent'),
    ];
    const totals = this.sum(rows, columns.filter((col) => !['avgBasket', 'avgBasketAll', 'perGuest'].includes(col.key)));
    const prevTotal = compared ? num(totals.prevNet) : null;
    totals.prevNet = prevTotal;
    totals.change = prevTotal === null ? null : change(totalNet, prevTotal);
    totals.share = totalNet ? 100 : 0;
    totals.avgBasket = basketReceipts ? Math.round(basketGross / basketReceipts) : 0;
    if (excluded) totals.avgBasketAll = allReceipts ? Math.round(allGross / allReceipts) : 0;
    totals.perGuest = num(totals.guests) ? Math.round(totalNet / num(totals.guests)) : null;
    return {
      range,
      basis: averageBasis(excluded, businesses.size),
      ...(excluded ? { averageExcluded: AVERAGE_EXCLUDED.map((x) => x.replace('0 TL', `0 ${unit}`)) } : {}),
      columns,
      rows,
      totals,
      cards: [
        { key: 'net', label: 'Net ciro', value: totalNet, kind: 'money', ...(prevTotal === null ? {} : { hint: `Önceki ${span} gün: ${(prevTotal / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` }) },
        { key: 'change', label: 'Değişim', value: totals.change as number | null, kind: 'percent' },
        { key: 'receipts', label: 'Fiş', value: num(totals.receipts), kind: 'number' },
        { key: 'branches', label: 'Şube', value: rows.length, kind: 'number' },
      ],
      chart: { labels: rows.map((r) => String(r.branch)), series: [{ name: 'Net ciro', values: rows.map((r) => num(r.net)) }], kind: 'money' },
      notes: ['Servis ücreti fiş toplamına ve ciroya dahildir. Zayi, hazırlandıktan sonra silinen kalemlerin satış değeridir; ciroya katılmaz.'],
    };
  }

  // ---- Kampanyalar ----

  private async campaigns(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const today = dayIn(this.now(), ctx.scope.branches[0]?.timezone ?? 'Europe/Istanbul');
    const { rows, totals, truncated } = await campaignRows({ tx: ctx.tx, accountId: ctx.accountId, scope: ctx.scope, range, today, currency: ctx.money.currency, filters: this.saleFilters(ctx.q) });
    const several = new Set(ctx.scope.branches.map((b) => b.businessId)).size > 1;
    return {
      range,
      columns: [
        c('name', 'Kampanya'), ...(several ? [c('business', 'İşletme')] : []), c('receipts', 'Kampanyalı fiş', 'number'), c('items', 'İndirim alan adet', 'number'), c('discount', 'İndirim', 'money'), c('receiptRevenue', 'Kampanyalı fişlerin cirosu', 'money'),
        c('quantity', 'Kapsamdaki ürün adedi', 'number'), c('prevQuantity', 'Önceki dönem adedi', 'number'), c('quantityDiff', 'Adet farkı', 'number'), c('quantityChange', 'Adet değişimi', 'percent'),
        c('revenue', 'Kapsamdaki ürün cirosu', 'money'), c('prevRevenue', 'Önceki dönem cirosu', 'money'), c('revenueDiff', 'Ciro farkı', 'money'), c('revenueChange', 'Ciro değişimi', 'percent'), c('compare', 'Karşılaştırma'),
      ],
      rows,
      totals: { ...totals },
      cards: [
        { key: 'campaigns', label: 'Kampanya', value: rows.length, kind: 'number' },
        { key: 'receipts', label: 'Kampanyalı fiş', value: totals.receipts, kind: 'number' },
        { key: 'discount', label: 'İndirim', value: totals.discount, kind: 'money' },
      ],
      chart: { labels: rows.slice(0, 10).map((r) => r.name), series: [{ name: 'İndirim', values: rows.slice(0, 10).map((r) => r.discount) }], kind: 'money' },
      notes: [
        'Fark, kampanyanın kapsamındaki ürünlerin bütün satışlarıdır; indirim almayan satışlar da girer, iadeler düşülür. Artışın tamamı kampanyadan gelmiş sayılmaz.',
        'Bir fişte birden çok kampanya olabilir ve kapsamlar çakışabilir: toplam satırında fiş bir kez sayılır, ürün adedi ve cirosu toplanmaz.',
        ...(truncated ? [`En çok indirim veren ${MAX_CAMPAIGNS} kampanya gösterilir; toplam satırı hepsini sayar.`] : []),
      ],
    };
  }

  // ---- S10: kasa özeti ----

  /**
   * t-rapor2: gelir kaynağı ayrımı. Satış ekranında alınan para (nakit, kart, yemek kartı…),
   * cariye yazılan ve puanla ödenen tutar ödeme satırlarından; dönemde cariden yapılan
   * tahsilat cari hareketlerinden gelir. Müşteriye satılan paket abonelik kaydı sistemde yok.
   */
  private async revenueSources(ctx: Ctx, range: DayRange, W: Sql): Promise<Section> {
    const KIND = sql`CASE WHEN p.method::text IN ('ACCOUNT', 'UNPAID') THEN 'account' WHEN p.method::text IN ('LOYALTY', 'STAFF_POINTS') THEN 'points' ELSE 'pos' END`;
    const [pays, [coll]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`SELECT ${KIND} AS k, COUNT(DISTINCT s.id)::int AS receipts, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount
        ${FROM} JOIN sale_payments p ON p.sale_id = s.id WHERE ${W} GROUP BY 1`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(e.amount), 0)::float8 AS amount FROM pos_account_entries e
        WHERE e.account_id = ${ctx.accountId}::uuid AND e.kind = 'COLLECTION' AND e.reversed_at IS NULL
          AND e.business_date BETWEEN ${range.fromDay}::date AND ${range.toDay}::date
          AND e.branch_id = ANY(${ctx.scope.branchIds}::uuid[])`),
    ]);
    const get = (k: string) => pays.find((p) => p.k === k);
    const rows = [
      { label: 'Satış ekranı tahsilatı', note: 'Nakit, kart, yemek kartı, online', receipts: num(get('pos')?.receipts), amount: num(get('pos')?.amount) },
      { label: 'Cari tahsilatı', note: 'Dönemde cariden alınan ödeme (şubesi belli olan)', receipts: num(coll?.n), amount: this.foreign(ctx) ? null : num(coll?.amount) },
      { label: 'Cariye yazılan (alınmadı)', note: 'Veresiye; tahsil edilince üstteki satıra geçer', receipts: num(get('account')?.receipts), amount: num(get('account')?.amount) },
      { label: 'Puanla ödenen', note: 'Sadakat ve personel puanı', receipts: num(get('points')?.receipts), amount: num(get('points')?.amount) },
      { label: 'Paket abonelik', note: 'Sistemde müşteriye abonelik satışı yok', receipts: 0, amount: 0 },
    ];
    return {
      title: 'Gelir kaynakları',
      columns: [c('label', 'Kaynak'), c('note', 'Açıklama'), c('receipts', 'Fiş / hareket', 'number'), c('amount', 'Tutar', 'money')],
      rows,
    };
  }

  /**
   * İptal edilen fişler ve iadeler sebebine göre; toplamları özetteki İptal ve İade tutarıdır.
   * Satış ekranı iptalin sebebini fişte "sebep · açıklama", iadeninkini iade kaydında tutar.
   */
  private async reasons(ctx: Ctx, range: DayRange): Promise<Section> {
    const REASON = sql`COALESCE(NULLIF(BTRIM(CASE WHEN s.type = 'RETURN' AND s.status = 'COMPLETED' THEN (SELECT rf.reason FROM pos_refunds rf WHERE rf.account_id=s.account_id AND rf.sale_id=s.id ORDER BY rf.seq LIMIT 1) END), ''),
      NULLIF(BTRIM(split_part(s.cancel_note, ' · ', 1)), ''), 'Sebep girilmemiş')`;
    const cancelled = sql`s.status = 'CANCELLED'`;
    const returned = sql`${DONE} AND s.type = 'RETURN'`;
    const rows = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${REASON} AS label, COUNT(*) FILTER (WHERE ${cancelled})::int AS cancelled_n, COALESCE(SUM(s.total) FILTER (WHERE ${cancelled}), 0)::float8 AS cancelled,
        COUNT(*) FILTER (WHERE ${returned})::int AS returns_n, COALESCE(SUM(${REVENUE}) FILTER (WHERE ${returned}), 0)::float8 AS returns
      ${FROM} WHERE ${and([this.ids(ctx.scope), this.days(range), ...this.saleFilters(ctx.q), sql`(${cancelled} OR (${returned}))`])}
      GROUP BY 1 ORDER BY 3 DESC, 5 DESC, 1`);
    const row = (label: unknown, part: Row[]) => {
      const total = (k: string) => part.reduce((a, r) => a + num(r[k]), 0);
      return { label, cancelledCount: total('cancelled_n'), cancelled: total('cancelled'), returnCount: total('returns_n'), returns: total('returns') };
    };
    // Dış kasa her fişe ayrı not yazabilir: kalan sebepler tek satırda toplanır, toplam değişmez.
    const rest = rows.slice(REASON_ROWS);
    return {
      title: 'Sebebe göre iptal ve iade',
      columns: [c('label', 'Sebep'), c('cancelledCount', 'İptal edilen fiş', 'number'), c('cancelled', 'İptal', 'money'), c('returnCount', 'İade fişi', 'number'), c('returns', 'İade', 'money')],
      rows: [...rows.slice(0, REASON_ROWS).map((r) => row(r.label, [r])), ...(rest.length ? [row(tmsg('Diğer ({sayi})', { sayi: rest.length }), rest)] : [])],
    };
  }

  private async register(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const unit = moneyUnit(ctx.money.currency);
    const by = ['payment', 'channel', 'orderType', 'device', 'staff', 'bank', 'origin', 'section', 'revenueCenter', 'revenueCenterGroup'].includes(ctx.q.groupBy ?? '') ? ctx.q.groupBy! : 'payment';
    const f = await this.dayFigures(ctx, range, sql`'d'`);
    const fig = f.rows.get('d') ?? {};
    const W = sql`${this.ids(ctx.scope)} AND ${this.days(range)} AND ${and(this.saleFilters(ctx.q))} AND ${DONE}`;
    const payBased = by === 'payment' || by === 'bank' || by === 'origin';
    const label: Record<string, Sql> = {
      payment: sql`COALESCE(NULLIF(p.label, ''), p.method::text)`,
      bank: sql`COALESCE(p.bank_name, 'Banka bilgisi yok')`,
      origin: sql`COALESCE(p.origin, 'Kaynak bilgisi yok')`,
      channel: sql`COALESCE(s.channel, 'Kanal bilgisi yok')`,
      orderType: sql`COALESCE(ot.type_name, s.order_type, '-')`,
      device: sql`COALESCE(s.device_name, 'Cihaz bilgisi yok')`,
      staff: sql`COALESCE(s.staff_name, ${NO_STAFF})`,
      section: sql`COALESCE(s.table_section, 'Bölüm bilgisi yok')`,
      revenueCenter: CENTER_NAME,
      revenueCenterGroup: CENTER_GROUP,
    };
    const raw = payBased
      ? await ctx.tx.$queryRaw<Row[]>(sql`
          SELECT ${label[by]} AS label, MAX(p.method::text) AS method, COUNT(*)::int AS n, COUNT(DISTINCT s.id)::int AS receipts, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount
          ${FROM} JOIN sale_payments p ON p.sale_id = s.id WHERE ${W} GROUP BY 1 ORDER BY 5 DESC LIMIT ${MAX_ROWS}`)
      : await ctx.tx.$queryRaw<Row[]>(sql`
          SELECT ${label[by]} AS label, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS n, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(${SIGNED}), 0)::float8 AS amount,
            COALESCE(SUM(s.guest_count) FILTER (WHERE s.type = 'SALE'), 0)::int AS guests
          ${FROM} ${by === 'orderType' ? OWN_TYPE : byCenter(by) ? CENTER : sql``} WHERE ${W} GROUP BY 1 ORDER BY 4 DESC LIMIT ${MAX_ROWS}`);
    const total = raw.reduce((a, r) => a + num(r.amount), 0);
    const title: Record<string, string> = { payment: 'Ödeme', bank: 'Banka', origin: 'Ödeme kaynağı', channel: 'Kanal', orderType: 'Satış türü', device: 'Cihaz', staff: 'Kasiyer / garson', section: 'Bölüm', revenueCenter: 'Gelir merkezi', revenueCenterGroup: 'Merkez grubu' };
    const base = raw.map((r) => ({
      _raw: String(r.label),
      label: by === 'orderType' ? (orderTypeText(r.label === '-' ? null : r.label) ?? 'Tür bilgisi yok') : by === 'payment' && METHODS.includes(String(r.label) as (typeof METHODS)[number]) ? methodText(r.label) : r.label,
      ...(by === 'payment' ? { method: methodText(r.method) } : {}),
      count: num(r.n), receipts: num(r.receipts), ...(payBased ? {} : { guests: num(r.guests) }), amount: num(r.amount), share: pct(num(r.amount), total),
      avg: num(r.receipts) ? Math.round(num(r.amount) / num(r.receipts)) : 0,
    }));
    // u-rapor-satis (42): ödeme kırılımında POS sağlayıcısı kesintisi ve net tahsilat.
    const feed = by === 'payment' ? withFees(base, (await loadThresholds(ctx.tx, ctx.accountId)).paymentFees) : null;
    const rows: Row[] = feed ? feed.rows : base.map(({ _raw, ...r }) => r);
    const net = num(fig.net);
    const sources = await this.revenueSources(ctx, range, W);
    return {
      range,
      sections: [sources, this.taxSection(f.rates, fig), await this.reasons(ctx, range)],
      columns: [c('label', title[by]), ...(by === 'payment' ? [c('method', 'Ödeme tipi')] : []), c('count', payBased ? 'İşlem' : 'Fiş', 'number'), ...(payBased ? [c('receipts', 'Fiş', 'number')] : [c('guests', 'Kişi', 'number')]), c('amount', 'Tutar', 'money'), c('share', 'Pay', 'percent'), c('avg', 'Fiş başı', 'money'),
        ...(feed ? [c('feeRate', 'Kesinti oranı', 'percent'), c('fee', 'Tahmini kesinti', 'money'), c('netCollected', 'Net tahsilat', 'money')] : [])],
      rows,
      totals: { count: rows.reduce((a, r) => a + num(r.count), 0), amount: total, share: total ? 100 : 0, ...(feed ? { fee: feed.fee, netCollected: feed.net } : {}) },
      cards: [
        { key: 'net', label: 'Net ciro', value: net, kind: 'money', hint: `${num(fig.receipts)} fiş` },
        ...(feed ? [{ key: 'netCollected', label: 'Net tahsilat', value: feed.net, kind: 'money' as const, hint: feed.unknown ? `Kesinti oranı girilmemiş ${(feed.unknown / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit} brüt sayıldı` : `Kesinti ${(feed.fee / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` }] : []),
        { key: 'tax', label: 'KDV', value: num(fig.tax), kind: 'money', hint: num(fig.taxUnknown) ? `Oranı bilinmeyen ${(num(fig.taxUnknown) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit} hariç` : 'Fişteki vergi, yoksa kalem oranlarından' },
        { key: 'cash', label: PAYMENT_LABEL.CASH, value: num(fig.pay_CASH), kind: 'money' },
        { key: 'card', label: PAYMENT_LABEL.CARD, value: num(fig.pay_CARD), kind: 'money' },
        { key: 'other', label: 'Diğer ödemeler', value: num(fig.pay_MEAL_CARD) + num(fig.pay_ONLINE) + num(fig.pay_OTHER), kind: 'money', hint: 'Yemek kartı, online, diğer' },
        { key: 'discount', label: 'İndirim', value: num(fig.discount), kind: 'money' },
        { key: 'treat', label: 'İkram', value: num(fig.treat), kind: 'money' },
        { key: 'service', label: 'Servis ücreti', value: num(fig.service), kind: 'money', hint: 'Ciroya dahil' },
        { key: 'tip', label: 'Bahşiş', value: num(fig.tip), kind: 'money', hint: 'Ciroya dahil değil' },
        { key: 'returns', label: 'İade', value: num(fig.returns), kind: 'money' },
        { key: 'cancelled', label: 'İptal', value: num(fig.cancelled), kind: 'money', hint: `${num(fig.cancelledCount)} fiş` },
        { key: 'open', label: 'Açık adisyon', value: num(fig.open), kind: 'money', hint: `${num(fig.openCount)} adisyon; ciroya katılmadı` },
      ],
      chart: { labels: rows.slice(0, 12).map((r) => String(r.label)), series: [{ name: 'Tutar', values: rows.slice(0, 12).map((r) => num(r.amount)) }], kind: 'money' },
      notes: payBased || this.foreign(ctx)
        ? [
            ...(payBased ? ['Ödeme kırılımları ödeme satırlarından hesaplanır; ödeme satırı gelmeyen fişler bu tabloda yer almaz.'] : []),
            ...(feed ? [FEE_NOTE] : []),
            ...(this.foreign(ctx) ? [COLLECTION_CURRENCY_NOTE] : []),
          ]
        : undefined,
    };
  }

  private async openChecks(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const W = sql`${this.ids(ctx.scope)} AND ${this.days(range)} AND ${and(this.saleFilters(ctx.q))} AND s.status = 'OPEN'`;
    const OPENED = sql`COALESCE(s.opened_at, s.sold_at)`;
    const [rows, [t]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.id::text AS sale_id, ${stamp(localOf(OPENED))} AS at, br.name AS branch, ${RECEIPT} AS receipt, s.table_name, s.table_section, s.guest_count, s.staff_name, s.channel, s.total,
          GREATEST(0, ROUND(EXTRACT(EPOCH FROM ((now() AT TIME ZONE 'UTC') - ${OPENED})) / 60))::int AS minutes,
          (SELECT COUNT(*)::int FROM sale_items i WHERE i.sale_id = s.id) AS lines
        ${FROM} WHERE ${W} ORDER BY ${OPENED} ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(s.total), 0)::float8 AS total, COALESCE(SUM(s.guest_count), 0)::int AS guests ${FROM} WHERE ${W}`),
    ]);
    return {
      range,
      count: num(t.n),
      columns: [c('at', 'Açılış'), c('branch', 'Şube'), c('receipt', 'Adisyon no'), c('table', 'Masa'), c('section', 'Bölüm'), c('guests', 'Kişi', 'number'), c('staff', 'Garson'), c('channel', 'Kanal'), c('lines', 'Kalem', 'number'), c('total', 'Tutar', 'money'), c('minutes', 'Açık kalma', 'minutes')],
      rows: rows.map((r) => ({ at: r.at, branch: r.branch, receipt: r.receipt, table: r.table_name, section: r.table_section, guests: r.guest_count === null ? null : num(r.guest_count), staff: r.staff_name, channel: r.channel, lines: num(r.lines), total: num(r.total), minutes: num(r.minutes), _saleId: r.sale_id })),
      totals: { total: num(t.total), guests: num(t.guests) },
      cards: [
        { key: 'count', label: 'Açık adisyon', value: num(t.n), kind: 'number' },
        { key: 'total', label: 'Bekleyen tutar', value: num(t.total), kind: 'money', hint: 'Kapanınca ciroya yazılır' },
        { key: 'guests', label: 'Kişi', value: num(t.guests), kind: 'number' },
      ],
      notes: ['Açık adisyonlar ciro raporlarına katılmaz. Kasa adisyonu kapatıp yeniden gönderdiğinde tamamlanan fişe dönüşür.'],
    };
  }

  // ---- S11: satış sayıları ----

  /** Kalem süzgeçleri fişin yalnız bir kısmını gösterebilir. Fişi satır başına tekrar toplama. */
  private async receiptCheck(ctx: Ctx, range: DayRange, displayed: number): Promise<Section> {
    const where = and([this.ids(ctx.scope), this.days(range), DONE, ...this.saleFilters(ctx.q, false)]);
    const [r] = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT SUM(${RECEIPT_AMOUNT})::float8 AS total, SUM(${signed(sql`s.service_charge`)})::float8 AS service,
        SUM(${signed(sql`s.non_revenue_total`)})::float8 AS excluded,
        SUM((SELECT SUM(${signed(ITEM_REVENUE)}) FROM sale_items i WHERE i.account_id=s.account_id AND i.sale_id=s.id))::float8 AS lines
      ${FROM} WHERE ${where}`);
    const lines = num(r.lines), service = num(r.service), excluded = num(r.excluded), total = num(r.total);
    return {
      title: 'Fişle karşılaştırma',
      columns: [c('name', 'Kalem'), c('value', 'Tutar', 'money')],
      rows: [
        { name: labelText('Gösterilen'), value: displayed },
        { name: labelText('Süzgeç ve grup farkı'), value: lines - displayed },
        { name: labelText('Ciro dışı'), value: excluded },
        { name: labelText('Servis'), value: service },
        { name: labelText('Fiş ile kalemler arasındaki fark'), value: total - lines - excluded - service },
        { name: labelText('Dönemin fiş toplamı'), value: total },
      ],
    };
  }

  /** `menuOnly`: yalnız menü ürünleri, ad yerine ürün anahtarıyla; ücretli seçenek, teslimat ücreti ve menü dışı satış girmez. */
  private async sellCounts(ctx: Ctx, menuOnly = false): Promise<ReportResult> {
    const range = await this.range(ctx, 731);
    const by = ['product', 'category', 'group', 'accounting'].includes(ctx.q.groupBy ?? '') ? ctx.q.groupBy! : 'product';
    const items = [...this.itemFilters(ctx.q), ...(menuOnly ? [MENU_ITEMS] : [])];
    const W = and([this.ids(ctx.scope), this.days(range), sql`((${DONE} AND NOT i.deleted) OR ${ctx.q.deleted === 'yes' ? sql`i.deleted` : sql`i.waste`})`, ...items]);
    const grouped = by === 'group' || by === 'accounting';
    const productKey = menuOnly ? await this.menuKey(ctx) : undefined;
    const key = menuOnly ? sql`COALESCE(${productKey}, i.name)` : by === 'product' ? sql`i.name` : by === 'category' ? sql`COALESCE(i.category, 'Kategorisiz')` : by === 'group' ? sql`COALESCE(g.name, 'Grupsuz')` : sql`COALESCE(g.accounting_code, 'Kodsuz')`;
    const join = grouped
      ? sql`LEFT JOIN (product_report_group_items gi JOIN product_report_groups g ON g.id = gi.group_id AND g.archived_at IS NULL) ON gi.account_id=s.account_id AND gi.product_key = i.product_key`
      : Prisma.empty;
    const sold = signed(sql`CASE WHEN i.deleted THEN 0 ELSE ${ITEM_UNITS} END`);
    const having = ctx.q.minQty ? sql`HAVING COALESCE(SUM(${sold}), 0) >= ${ctx.q.minQty}` : Prisma.empty;
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${key} AS label, MAX(i.name) AS name, MAX(i.product_code) AS code, MAX(COALESCE(i.category, 'Kategorisiz')) AS category, COUNT(DISTINCT i.name) FILTER (WHERE NOT i.deleted)::int AS products,
        string_agg(DISTINCT CASE WHEN NOT i.deleted THEN COALESCE((i.tax_rate_bp / 100.0)::float8::text, 'Belirsiz') END, ', ') AS rates,
        SUM(CASE WHEN i.deleted AND NOT i.waste THEN i.quantity ELSE 0 END)::float8 AS deleted_qty,
        SUM(CASE WHEN i.waste THEN i.quantity ELSE 0 END)::float8 AS waste_qty,
        SUM(CASE WHEN i.waste THEN i.gross_total ELSE 0 END)::float8 AS waste_value,
        SUM(CASE WHEN i.tax_rate_bp IS NULL THEN ${signed(ITEM_REVENUE)} ELSE 0 END)::float8 AS unknown,
        SUM(${ITEM_BASE})::float8 AS base,
        COALESCE(SUM(${sold}), 0)::float8 AS quantity,
        COALESCE(SUM(${signed(sql`i.quantity`)}) FILTER (WHERE i.treat), 0)::float8 AS treat_qty,
        COALESCE(SUM(${signed(sql`i.quantity`)}) FILTER (WHERE i.in_bundle), 0)::float8 AS bundle_qty,
        ${BUNDLE_EXTRA_SUM} AS bundle_extra,
        COALESCE(SUM(${signed(sql`i.discount_total`)}), 0)::float8 AS discount,
        COALESCE(SUM(${signed(ITEM_REVENUE)}), 0)::float8 AS revenue,
        COALESCE(SUM(${LINE_TREAT_VALUE}), 0)::float8 AS treat_value,
        COUNT(DISTINCT s.id) FILTER (WHERE NOT i.deleted)::int AS receipts
      ${FROM} ${receiptLines} ${join}
      ${BUNDLE_EXTRA}
      WHERE ${W} GROUP BY 1 ${having} ORDER BY revenue DESC, quantity DESC, 1`);
    const revenue = raw.reduce((a, r) => a + num(r.revenue), 0);
    const quantity = raw.reduce((a, r) => a + num(r.quantity), 0);
    const wasteQty = qty(raw.reduce((sum, r) => sum + num(r.waste_qty), 0));
    const wasteValue = raw.reduce((sum, r) => sum + num(r.waste_value), 0);
    const base = raw.reduce((sum, r) => sum + num(r.base), 0);
    const unknown = raw.reduce((sum, r) => sum + num(r.unknown), 0);
    const treatValue = raw.reduce((sum, r) => sum + num(r.treat_value), 0);
    const rows = raw.filter(r => num(r.receipts) || ctx.q.deleted === 'yes').map((r) => {
      const paid = num(r.quantity) - num(r.treat_qty);
      const product = String(menuOnly ? r.name : r.label);
      return {
        label: r.label, ...(menuOnly ? { product } : {}), ...(by === 'product' ? { code: r.code, category: r.category } : { products: num(r.products) }),
        rates: r.rates, base: num(r.base), tax: num(r.revenue) - num(r.base) - num(r.unknown), unknown: num(r.unknown),
        deletedQty: qty(r.deleted_qty), wasteQty: qty(r.waste_qty), wasteValue: num(r.waste_value),
        quantity: qty(r.quantity), treatQty: qty(r.treat_qty), bundleQty: qty(r.bundle_qty), bundleExtra: num(r.bundle_extra), revenue: num(r.revenue), discount: num(r.discount), treatValue: num(r.treat_value),
        avgPrice: paid > 0 ? Math.round(num(r.revenue) / paid) : 0, receipts: num(r.receipts), share: pct(num(r.revenue), revenue),
        ...(by === 'product' ? { _link: { slug: 'matrix', params: { dim: 'product', bucket: 'day', product } } } : by === 'category' ? { _link: { slug: 'sell-counts', params: { groupBy: 'product', category: String(r.label) } } } : {}),
      };
    });
    const first = { product: 'Ürün', category: 'Kategori', group: 'Rapor grubu', accounting: 'Muhasebe kodu' }[by]!;
    // Maliyet yalnız istenince okunur ve yalnız ekrandaki satırların tamamlanmış satışlarından hesaplanır.
    const costState = ctx.q.cost === 'yes' ? await this.costState(ctx) : null;
    const found = costState === 'OK' ? await this.costParts(ctx, key, and([this.ids(ctx.scope), this.days(range), DONE]), and(items), join, productKey) : null;
    const costs = found ? productCosts(found.parts, rows.map((r) => String(r.label)), grouped, found.basis) : null;
    const columns = [
      c('label', first), ...(by === 'product' ? [c('code', 'Kod'), c('category', 'Kategori')] : [c('products', 'Ürün çeşidi', 'number')]), c('quantity', 'Adet', 'number'), c('treatQty', 'İkram adedi', 'number'),
      c('bundleQty', 'Menü içinde', 'number'), c('bundleExtra', 'Menü ek ücreti', 'money'), c('revenue', 'Tutar', 'money'), c('discount', 'İndirim', 'money'), c('treatValue', 'İkram değeri', 'money'), c('avgPrice', 'Ortalama fiyat', 'money'), c('receipts', 'Fiş', 'number'), c('share', 'Pay', 'percent'),
      c('rates', 'KDV %'), c('base', 'KDV hariç', 'money'), c('tax', 'KDV', 'money'), c('unknown', 'Oranı bilinmeyen', 'money'),
      ...(ctx.q.deleted === 'yes' ? [c('deletedQty', 'Silinen adet (atık hariç)', 'number')] : []),
      c('wasteQty', 'Atık adedi', 'number'), c('wasteValue', 'Atık değeri', 'money'),
      ...(costs ? [
        c('unitCost', 'Ortalama adet maliyeti', 'money'), c('cost', 'Toplam maliyet', 'money'), c('treatCost', 'Bunun ikramı', 'money'), c('costBase', 'Maliyeti bilinen satış (KDV hariç)', 'money'),
        c('grossProfit', 'Brüt kâr', 'money'), c('margin', 'Kâr marjı', 'percent'), c('coverage', 'Maliyeti bilinen kalem'), c('costStatus', 'Maliyet durumu'),
      ] : []),
    ];
    const top = rows[0];
    const most = [...rows].sort((a, b) => b.quantity - a.quantity)[0];
    return {
      range,
      columns,
      rows: costs ? rows.map((r) => ({ ...r, ...costRow(costs.of(String(r.label)), by === 'product' ? String(r.product ?? r.label) : null) })) : rows,
      totals: { base, tax: revenue - base - unknown, unknown, deletedQty: qty(rows.reduce((a, r) => a + r.deletedQty, 0)), wasteQty, wasteValue, quantity: qty(quantity), treatQty: qty(rows.reduce((a, r) => a + r.treatQty, 0)), bundleQty: qty(rows.reduce((a, r) => a + r.bundleQty, 0)), bundleExtra: rows.reduce((a, r) => a + r.bundleExtra, 0), revenue, discount: rows.reduce((a, r) => a + r.discount, 0), treatValue: rows.reduce((a, r) => a + r.treatValue, 0), share: revenue ? 100 : 0, ...(costs ? costTotals(costs.totals) : {}) },
      cards: [
        { key: 'quantity', label: 'Satılan adet', value: qty(quantity), kind: 'number' },
        { key: 'revenue', label: 'Tutar', value: revenue, kind: 'money' },
        { key: 'base', label: 'KDV hariç', value: base, kind: 'money', hint: 'Oranı bilinen kalemler' },
        { key: 'treat', label: 'İkram toplamı', value: treatValue, kind: 'money' },
        { key: 'waste', label: 'Atık adedi', value: wasteQty, kind: 'number', hint: 'Satışa eklenmez' },
        { key: 'wasteValue', label: 'Atık değeri', value: wasteValue, kind: 'money' },
        { key: 'kinds', label: first === 'Ürün' ? 'Ürün çeşidi' : first, value: rows.length, kind: 'number' },
        { key: 'top', label: 'En çok ciro', value: top ? String(top.label) : null, kind: 'text', hint: top ? `%${top.share} pay` : undefined },
        { key: 'most', label: 'En çok adet', value: most ? String(most.label) : null, kind: 'text', hint: most ? `${most.quantity} adet` : undefined },
        ...(costs ? [
          { key: 'cost', label: 'Toplam maliyet', value: costs.totals.cost, kind: 'money' as const },
          { key: 'grossProfit', label: 'Brüt kâr', value: costs.totals.grossProfit, kind: 'money' as const },
          { key: 'margin', label: 'Kâr marjı', value: costs.totals.margin, kind: 'percent' as const },
          { key: 'costCoverage', label: 'Maliyet kapsaması', value: `${costs.totals.covered}/${costs.totals.lines} kalem`, kind: 'text' as const },
        ] : []),
      ],
      chart: { labels: rows.slice(0, 10).map((r) => String(r.label)), series: [{ name: 'Adet', values: rows.slice(0, 10).map((r) => r.quantity) }], kind: 'number' },
      sections: [await this.receiptCheck(ctx, range, revenue)],
      notes: grouped ? ['Bir ürün birden çok rapor grubundaysa her grupta sayılır; bu yüzden toplam, ürün toplamından büyük olabilir.'] : ['Atık toplamına yalnızca atığı olan ürünler de girer. Satırlarını görmek için silinmiş ürünleri gösterin.'],
      ...(costState ? { costInfo: costs?.info ?? noCostInfo(costState as Exclude<CostState, 'OK'>) } : {}),
    };
  }

  /**
   * Kalemin menüdeki ürün anahtarı. Başka kasadan kodsuz gelen satış yalnız adıyla tanınır; menüde o adda
   * tek ürün varsa onun kodlu anahtarına bağlanır. Aynı adda birden çok ürün varsa hangisi olduğu bilinmez.
   */
  private async menuKey(ctx: Ctx): Promise<Sql> {
    const businessIds = [...new Set(ctx.scope.branches.map((b) => b.businessId))];
    const items = await ctx.tx.posMenuItem.findMany({ where: { businessId: { in: businessIds }, archivedAt: null }, select: { businessId: true, name: true, productKey: true } });
    const named = new Map<string, Set<string>>();
    for (const i of items) {
      const key = `${i.businessId}|${productKeyOf(i.name, null)}`;
      named.set(key, (named.get(key) ?? new Set()).add(i.productKey));
    }
    const keys = Object.fromEntries([...named].filter(([key, found]) => found.size === 1 && !found.has(key.slice(key.indexOf('|') + 1))).map(([key, found]) => [key, [...found][0]]));
    if (!Object.keys(keys).length) return sql`i.product_key`;
    return sql`COALESCE(${JSON.stringify(keys)}::jsonb ->> (s.business_id::text || '|' || i.product_key), i.product_key)`;
  }

  /** Satış sayılarının adet ve maliyetinden: ürün kendi kategorisinde ne kadar satıyor, adedinden ne kazandırıyor. */
  private async menuEngineering(ctx: Ctx): Promise<ReportResult> {
    const inner: Ctx = { ...ctx, q: { ...ctx.q, groupBy: 'product', cost: 'yes', deleted: undefined, minQty: undefined } };
    const { range, rows: sold, costInfo } = await this.sellCounts(inner, true);
    // İndirme yetkisi buna bakar: dosyada maliyet varsa indirirken yeniden aranır.
    ctx.costShown = inner.costShown;
    // Birim iç raporda okunur; yanıtın ve dosya başlıklarının birimi de odur.
    ctx.money = inner.money;
    const rows = classifyMenu(sold.map((r) => {
      const paid = num(r.quantity) - num(r.treatQty);
      return {
        label: String(r.product), category: String(r.category), sold: qty(paid), revenue: num(r.revenue), link: r._link, recipe: r._recipe,
        netPrice: paid > 0 && !num(r.unknown) ? Math.round(num(r.base) / paid) : null, unitCost: r._costState === 'FULL' ? num(r.unitCost) : null,
      };
    })).sort((a, b) => b.revenue - a.revenue);
    const total = rows.reduce((a, r) => a + r.revenue, 0);
    const kinds = (Object.keys(MENU_CLASS) as MenuClass[]).map((kind) => ({ kind, list: rows.filter((r) => r.kind === kind) })).filter((k) => k.list.length);
    const count = (kind: MenuClass) => rows.filter((r) => r.kind === kind).length;
    const profitOf = (list: typeof rows) => (list.some((r) => r.profit !== null) ? list.reduce((a, r) => a + (r.profit ?? 0), 0) : null);
    return {
      range,
      columns: [c('label', 'Ürün'), c('category', 'Kategori'), c('kind', 'Sınıf'), c('advice', 'Öneri'), c('sold', 'Satılan adet', 'number'), c('categoryShare', 'Kategorideki payı', 'percent'), c('netPrice', 'Ortalama fiyat (KDV hariç)', 'money'), c('unitCost', 'Ortalama adet maliyeti', 'money'), c('unitProfit', 'Adet başına kâr', 'money'), c('categoryProfit', 'Kategori ortalaması', 'money'), c('profit', 'Brüt kâr', 'money'), c('revenue', 'Tutar', 'money')],
      rows: rows.map(({ link, recipe, kind, ...r }) => ({ ...r, kind: MENU_CLASS[kind].label, advice: MENU_CLASS[kind].advice, _kind: kind, _link: link, ...(recipe ? { _recipe: recipe } : {}) })),
      totals: { sold: qty(rows.reduce((a, r) => a + r.sold, 0)), profit: profitOf(rows), revenue: total },
      cards: [
        { key: 'star', label: 'Çok satan, çok kazandıran', value: count('STAR'), kind: 'number' },
        { key: 'volume', label: 'Çok satan, az kazandıran', value: count('VOLUME'), kind: 'number' },
        { key: 'hidden', label: 'Az satan, çok kazandıran', value: count('HIDDEN'), kind: 'number' },
        { key: 'weak', label: 'Az satan, az kazandıran', value: count('WEAK'), kind: 'number' },
        { key: 'noCost', label: 'Maliyeti eksik', value: count('NO_COST'), kind: 'number' },
      ],
      sections: [{
        title: 'Sınıflara göre',
        columns: [c('kind', 'Sınıf'), c('products', 'Ürün çeşidi', 'number'), c('revenue', 'Tutar', 'money'), c('share', 'Pay', 'percent'), c('profit', 'Brüt kâr', 'money'), c('advice', 'Öneri')],
        rows: kinds.map(({ kind, list }) => {
          const revenue = list.reduce((a, r) => a + r.revenue, 0);
          return { kind: MENU_CLASS[kind].label, products: list.length, revenue, share: pct(revenue, total), profit: profitOf(list), advice: MENU_CLASS[kind].advice };
        }),
      }],
      notes: ['Ürünler kendi kategorisiyle kıyaslanır. Kategorideki eşit payın en az %70 kadarı satılan ürün çok satan, adet başına kârı kategori ortalamasına ulaşan ürün çok kazandıran sayılır.', 'İkramlar sayılmaz. Menü içinde satılan ürün menüdeki payına düşen fiyatla girer. Üçten az ürünü olan kategoride kıyas yapılmaz.'],
      ...(costInfo ? { costInfo } : {}),
    };
  }

  // ---- S12, S22: zaman kırılımı ----

  /** Kırılım verilmezse aralığa göre: 92 güne kadar gün, 179 güne kadar hafta, daha uzunda ay. */
  private autoBucket(ctx: Ctx, range: DayRange): NonNullable<DepthQueryDto['bucket']> {
    if (ctx.q.bucket) return ctx.q.bucket;
    // Gün başına sayfalı Excel gün kırılımıdır.
    if (ctx.q.sheets === 'day') return 'day';
    const span = daySpan(range);
    return span <= 92 ? 'day' : span < 180 ? 'week' : 'month';
  }

  /** Zaman ekseninin bütün noktaları; satışsız olanlar da. */
  private bucketKeys(bucket: string, r: DayRange): string[] {
    if (bucket === 'hour' || bucket === 'weekday') return this.bucket(bucket).fill!(r);
    const days = Array.from({ length: daySpan(r) }, (_, i) => addDays(r.fromDay, i));
    const key = (d: string) => bucket === 'year' ? d.slice(0, 4) : bucket === 'month' ? d.slice(0, 7) : bucket === 'week' ? addDays(d, -((new Date(`${d}T00:00:00.000Z`).getUTCDay() + 6) % 7)) : d;
    return [...new Set(days.map(key))];
  }

  private bucket(b: string): { key: Sql; label: (k: string) => string; fill?: (r: DayRange) => string[] } {
    switch (b) {
      case 'hour':
        return { key: sql`lpad(EXTRACT(HOUR FROM ${LOCAL})::int::text, 2, '0')`, label: (k) => `${k}:00`, fill: () => Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0')) };
      case 'weekday':
        return { key: sql`EXTRACT(ISODOW FROM s.business_date)::int::text`, label: (k) => WEEKDAYS[Number(k) - 1] ?? k, fill: () => ['1', '2', '3', '4', '5', '6', '7'] };
      case 'week':
        return { key: sql`to_char(date_trunc('week', s.business_date), 'YYYY-MM-DD')`, label: (k) => `${k} haftası` };
      case 'month':
        return { key: sql`to_char(s.business_date, 'YYYY-MM')`, label: (k) => k };
      case 'year':
        return { key: sql`to_char(s.business_date, 'YYYY')`, label: (k) => k };
      default:
        return {
          key: sql`to_char(s.business_date, 'YYYY-MM-DD')`,
          label: (k) => k,
          fill: (r) => Array.from({ length: daySpan(r) }, (_, i) => addDays(r.fromDay, i)),
        };
    }
  }

  /**
   * Önceki haftanın aynı günüyle kıyas (s-rapor): saat kırılımında dönemin
   * her saati ile 7 gün önceki aynı aralığın aynı saati; gün kırılımında her
   * gün ile bir hafta önceki aynı gün. Ölçü net ciro (ürün süzgeci varsa
   * kalem cirosu).
   */
  private async weekAgo(ctx: Ctx, range: DayRange, bucket: 'hour' | 'day', itemLevel: boolean): Promise<Section> {
    const prev: DayRange = { fromDay: addDays(range.fromDay, -7), toDay: addDays(range.toDay, -7) };
    const join = itemLevel ? sql`JOIN sale_items i ON i.account_id=s.account_id AND i.sale_id=s.id` : Prisma.empty;
    const value = itemLevel ? sql`SUM(${signed(ITEM_REVENUE)})` : sql`SUM(${SIGNED})`;
    const filters = itemLevel ? this.itemFilters(ctx.q) : this.saleFilters(ctx.q);
    const bk = this.bucket(bucket);
    const run = (r: DayRange) =>
      ctx.tx.$queryRaw<{ k: string; v: number }[]>(sql`SELECT ${bk.key} AS k, COALESCE(${value}, 0)::float8 AS v ${FROM} ${join} WHERE ${and([this.ids(ctx.scope), this.days(r), DONE, ...filters])} GROUP BY 1`);
    const [cur = [], old = []] = await Promise.all([run(range), run(prev)]);
    const at = (rows: { k: string; v: number }[], k: string) => num(rows.find((x) => x.k === k)?.v);
    const change = (a: number, b: number) => (b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null);
    if (bucket === 'hour') {
      const startHour = await this.dayStartHour(ctx);
      const all = bk.fill!(range);
      const keys = all.map((_, i) => all[(i + startHour) % all.length]);
      const rows = keys
        .map((k) => ({ label: bk.label(k), current: Math.round(at(cur, k)), previous: Math.round(at(old, k)) }))
        .filter((r) => r.current || r.previous)
        .map((r) => ({ ...r, diff: r.current - r.previous, change: change(r.current, r.previous) }));
      return {
        title: `Önceki haftanın aynı günüyle kıyas (${prev.fromDay === prev.toDay ? prev.fromDay : `${prev.fromDay} – ${prev.toDay}`})`,
        columns: [c('label', 'Saat'), c('current', 'Bu dönem', 'money'), c('previous', 'Bir hafta önce', 'money'), c('diff', 'Fark', 'money'), c('change', 'Değişim', 'percent')],
        rows,
      };
    }
    const rows = bk.fill!(range).map((k) => {
      const current = Math.round(at(cur, k));
      const previous = Math.round(at(old, addDays(k, -7)));
      return { label: k, previousDay: addDays(k, -7), current, previous, diff: current - previous, change: change(current, previous) };
    });
    return {
      title: 'Önceki haftanın aynı günüyle kıyas',
      columns: [c('label', 'Gün'), c('previousDay', 'Bir hafta önceki gün'), c('current', 'Ciro', 'money'), c('previous', 'Bir hafta önce', 'money'), c('diff', 'Fark', 'money'), c('change', 'Değişim', 'percent')],
      rows,
    };
  }

  private async matrix(ctx: Ctx): Promise<ReportResult> {
    const dim = ctx.q.dim ?? 'total';
    const bucket = ctx.q.weekly === 'yes' && !ctx.q.bucket ? 'day' : this.autoBucket(ctx, this.bounds(ctx, 1830));
    const long = bucket === 'week' || bucket === 'month' || bucket === 'year';
    const weekly = ctx.q.weekly === 'yes' && dim === 'product' && bucket === 'day';
    const range = this.bounds(ctx, weekly ? 7 : long ? 1830 : bucket === 'day' ? (dim === 'payment' && !ctx.q.sheets ? 731 : 92) : 366, ctx.q.from ?? (weekly ? addDays(ctx.q.to ?? ctx.scope.period.toDay, -6) : bucket === 'year' ? addDays(ctx.scope.period.toDay, -1094) : bucket === 'month' ? addDays(ctx.scope.period.toDay, -364) : undefined));
    const itemDim = dim === 'category' || dim === 'product';
    const itemLevel = itemDim || !!(ctx.q.category || ctx.q.product || ctx.q.products || ctx.q.categories || ctx.q.groupId);
    const measure = ctx.q.measure ?? 'revenue';
    if (measure === 'quantity' && !itemLevel) throw new BadRequestException('Adet ölçüsü ürün ya da kategori kırılımında kullanılır.');
    const bk = this.bucket(bucket);
    const dimKey: Record<string, Sql> = {
      total: sql`'Toplam'`,
      branch: sql`br.name`,
      channel: sql`COALESCE(s.channel, 'Kanal bilgisi yok')`,
      staff: itemLevel ? ITEM_STAFF : sql`COALESCE(s.staff_name, ${NO_STAFF})`,
      section: sql`COALESCE(s.table_section, 'Bölüm bilgisi yok')`,
      revenueCenter: CENTER_NAME,
      revenueCenterGroup: CENTER_GROUP,
      payment: sql`COALESCE(NULLIF(p.label, ''), p.method::text)`,
      category: sql`COALESCE(i.category, 'Kategorisiz')`,
      product: sql`i.name`,
    };
    if (dim === 'payment' && itemLevel) throw new BadRequestException('Ödeme tipi kırılımı ürün süzgeciyle birlikte kullanılamaz.');
    const filters: Sql[] = [];
    if (dim === 'payment') {
      const methods = productKeys(ctx.q.methods), channels = productKeys(ctx.q.integrations);
      if (methods.length) filters.push(sql`${dimKey.payment}=ANY(${methods}::text[])`);
      if (channels.length) filters.push(sql`COALESCE(${deliveryPlatform},s.channel,'Kanal bilgisi yok')=ANY(${channels}::text[])`);
    }
    await this.check(ctx, [range]);
    const unit = moneyUnit(ctx.money.currency);
    const W = and([this.ids(ctx.scope), this.days(range), DONE, ...filters, ...(itemLevel ? this.itemFilters(ctx.q) : this.saleFilters(ctx.q))]);
    let value: Sql;
    let join: Sql = Prisma.empty;
    if (dim === 'payment') {
      join = sql`JOIN sale_payments p ON p.sale_id = s.id`;
      value = measure === 'receipts' ? sql`COUNT(DISTINCT s.id)` : sql`COALESCE(SUM(${signed(sql`p.amount`)}), 0)`;
    } else if (itemLevel) {
      join = sql`JOIN sale_items i ON i.sale_id = s.id`;
      value = measure === 'receipts' ? sql`COUNT(DISTINCT s.id)` : measure === 'quantity' ? sql`COALESCE(SUM(${signed(ITEM_UNITS)}), 0)` : sql`COALESCE(SUM(${signed(ITEM_REVENUE)}), 0)`;
    } else {
      value = measure === 'receipts' ? sql`COUNT(*) FILTER (WHERE s.type = 'SALE')` : sql`COALESCE(SUM(${SIGNED}), 0)`;
    }
    // Günlük satışlarda hücre adet ve tutarı birlikte gösterir; fiş düzeyindeki kırılımlarda adet kalemlerden toplanır.
    const paired = itemLevel ? sql`SUM(${signed(ITEM_UNITS)})::float8 AS units, SUM(${signed(ITEM_REVENUE)})::float8 AS revenue`
      : dim !== 'payment' ? sql`COALESCE(SUM(${signed(sql`(SELECT COALESCE(SUM(${ITEM_UNITS}), 0) FROM sale_items i WHERE i.account_id=s.account_id AND i.sale_id=s.id)`)}), 0)::float8 AS units, COALESCE(SUM(${SIGNED}), 0)::float8 AS revenue`
        : sql`0 AS units, 0 AS revenue`;
    const min = itemLevel && ctx.q.minQty ? sql`HAVING SUM(${signed(ITEM_UNITS)}) >= ${ctx.q.minQty}` : Prisma.empty;
    const raw = await ctx.tx.$queryRaw<{ d: string; k: string; v: number; units: number; revenue: number }[]>(sql`
      SELECT ${dimKey[dim]} AS d, ${bk.key} AS k, (${value})::float8 AS v, ${paired}
      ${FROM} ${join} ${byCenter(dim) ? CENTER : Prisma.empty} WHERE ${W} GROUP BY 1, 2 ${min}`);
    // Saat ekseni iş gününün başladığı saatten döner (ör. kesim 05:00 ise 05 → 04).
    const startHour = bucket === 'hour' ? await this.dayStartHour(ctx) : 0;
    const keys = bk.fill ? bk.fill(range).map((_, i, all) => (bucket === 'hour' ? all[(i + startHour) % all.length] : all[i])) : [...new Set(raw.map((r) => r.k))].sort();
    const byDim = new Map<string, Map<string, number>>();
    for (const r of raw) {
      const m = byDim.get(r.d) ?? new Map<string, number>();
      m.set(r.k, (m.get(r.k) ?? 0) + num(r.v));
      byDim.set(r.d, m);
    }
    const daily = new Map<string, Row>();
    if (dim !== 'payment' && bucket === 'day' && measure !== 'receipts') for (const r of raw) {
      const row = daily.get(r.d) ?? {};
      row[`pair_b_${r.k}`] = measure === 'quantity' ? r.revenue : qty(r.units);
      daily.set(r.d, row);
    }
    const kind: ColKind = measure === 'revenue' ? 'money' : 'number';
    const round = (v: number) => (measure === 'quantity' ? qty(v) : Math.round(v));
    const methodKey = new Map<Row, string>();
    let rows: Row[] = [...byDim.entries()].map(([d, m]) => {
      const row: Row = { ...daily.get(d), label: dim === 'payment' && METHODS.includes(d as (typeof METHODS)[number]) ? methodText(d) : d, total: round([...m.values()].reduce((a, v) => a + v, 0)) };
      for (const k of keys) row[`b_${k}`] = round(m.get(k) ?? 0);
      methodKey.set(row, `m_${d}`);
      return row;
    });
    rows.sort((a, b) => num(b.total) - num(a.total));
    // Ürün ve kategori serileri tabloda da grafikte de tek tek seçilebilmeli.
    const cap = itemDim ? rows.length : ctx.limit === EXPORT_ROWS ? EXPORT_ROWS : 200;
    let note: string | undefined;
    if (rows.length > cap) {
      const rest = rows.slice(cap);
      const other: Row = { label: `Diğer (${rest.length})`, total: round(rest.reduce((a, r) => a + num(r.total), 0)) };
      for (const k of keys) other[`b_${k}`] = round(rest.reduce((a, r) => a + num(r[`b_${k}`]), 0));
      rows = [...rows.slice(0, cap), other];
      note = `İlk ${cap} satır gösterilir; kalanı "Diğer" satırında toplanır. Tamamı için dışa aktarın.`;
    }
    const columns = [c('label', { total: 'Kırılım', branch: 'Şube', channel: 'Kanal', staff: 'Garson', section: 'Bölüm', revenueCenter: 'Gelir merkezi', revenueCenterGroup: 'Merkez grubu', payment: 'Ödeme', category: 'Kategori', product: 'Ürün' }[dim]!), ...keys.map((k) => c(`b_${k}`, bk.label(k), kind)), c('total', 'Toplam', kind)];
    const totals: Row = { total: round(rows.reduce((a, r) => a + num(r.total), 0)) };
    for (const k of keys) totals[`b_${k}`] = round(rows.reduce((a, r) => a + num(r[`b_${k}`]), 0));
    const best = keys.filter(k => num(totals[`b_${k}`]) !== 0).reduce<string | null>((a, k) => (a === null || num(totals[`b_${k}`]) > num(totals[`b_${a}`]) ? k : a), null);
    const filled = keys.filter((k) => num(totals[`b_${k}`]) !== 0).length;
    const sections: Section[] = [];
    if (bucket === 'hour' && dim !== 'payment') {
      const hours = await ctx.tx.$queryRaw<{ k: string; units: number; revenue: number }[]>(sql`
        SELECT ${bk.key} AS k, SUM(${signed(ITEM_UNITS)})::float8 AS units, SUM(${signed(ITEM_REVENUE)})::float8 AS revenue
        ${FROM} JOIN sale_items i ON i.account_id=s.account_id AND i.sale_id=s.id
        WHERE ${and([this.ids(ctx.scope), this.days(range), DONE, ...this.itemFilters(ctx.q)])} GROUP BY 1`);
      const span = daySpan(range);
      const hourTotal = hours.reduce((a, h) => a + num(h.revenue), 0);
      const byHour = keys.map(k => {
        const h = hours.find(x => x.k === k);
        return { hour: bk.label(k), units: qty(h?.units), revenue: num(h?.revenue), share: pct(num(h?.revenue), hourTotal), avgUnits: qty(num(h?.units) / span), avgRevenue: Math.round(num(h?.revenue) / span) };
      });
      sections.push({ title: 'Saatlik ürün satışları', columns: [c('hour','Saat'), c('units','Adet','number'), c('revenue','Ciro','money'), c('share','Pay','percent'),
        c('avgUnits','Günlük ortalama adet','number'), c('avgRevenue','Günlük ortalama ciro','money')], rows: byHour });
    }
    if (bucket === 'hour') {
      const grand = num(totals.total);
      for (const k of keys) totals[`share_b_${k}`] = pct(num(totals[`b_${k}`]), grand);
    }
    if (itemLevel) sections.push(await this.receiptCheck(ctx, range, raw.reduce((a,r) => a + r.revenue, 0)));
    if (dim === 'payment' && measure === 'revenue') {
      const [f] = await ctx.tx.$queryRaw<Row[]>(sql`
        SELECT SUM(${RECEIPT_AMOUNT})::float8 AS receipts,
          SUM((SELECT SUM(${signed(sql`p.amount`)}) FROM sale_payments p WHERE p.account_id=s.account_id AND p.sale_id=s.id))::float8 AS payments
        ${FROM} WHERE ${and([this.ids(ctx.scope),this.days(range),DONE,...this.saleFilters(ctx.q)])}`);
      sections.push({ title: 'Fişle karşılaştırma', columns: [c('name','Kalem'), c('value','Tutar','money')], rows: [
        {name:'Gösterilen ödemeler', value:num(totals.total)},
        {name:'Diğer ödemeler', value:num(f.payments)-num(totals.total)},
        {name:'Fiş − ödeme', value:num(f.receipts)-num(f.payments)},
        {name:'Dönemin fiş toplamı', value:num(f.receipts)},
      ] });
      // u-rapor-satis (43): yöntem başına POS sağlayıcısı kesintisi ve net tahsilat.
      const feed = withFees([...byDim.entries()].map(([d, m]) => ({ _raw: d, label: METHODS.includes(d as (typeof METHODS)[number]) ? methodText(d) : d, amount: Math.round([...m.values()].reduce((a, v) => a + v, 0)) }))
        .sort((a, b) => b.amount - a.amount), (await loadThresholds(ctx.tx, ctx.accountId)).paymentFees);
      sections.push({ title: 'Kesinti sonrası net tahsilat', columns: [c('label', 'Ödeme'), c('amount', 'Tutar', 'money'), c('feeRate', 'Kesinti oranı', 'percent'), c('fee', 'Tahmini kesinti', 'money'), c('netCollected', 'Net tahsilat', 'money')],
        rows: [...feed.rows, { label: 'Toplam', amount: feed.rows.reduce((a, r) => a + r.amount, 0), fee: feed.fee, netCollected: feed.net }] });
    }
    // s-rapor: önceki haftanın aynı günüyle kıyas (saat ve gün kırılımında, ödeme dışı).
    // O hafta başka para birimindeyse bölüm çıkmaz.
    if ((bucket === 'hour' || bucket === 'day') && dim !== 'payment' && !weekly && (await this.comparable(ctx, { fromDay: addDays(range.fromDay, -7), toDay: addDays(range.toDay, -7) }))) sections.push(await this.weekAgo(ctx, range, bucket, itemLevel));
    const receiptsDistinct = measure === 'receipts' && (itemLevel || dim === 'payment');
    // Ödeme tipi görünümünde dönemin KDV'si (gün defteriyle aynı hesap).
    const taxCard: Card[] = [];
    if (dim === 'payment') {
      const fig = (await this.dayFigures(ctx, range, sql`'d'`)).rows.get('d') ?? {};
      taxCard.push({ key: 'tax', label: 'KDV', value: num(fig.tax), kind: 'money', hint: `Matrah ${(num(fig.taxBase) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` });
    }
    // Saat görünümünde toplam satırının altında her saatin payı (%) görünür.
    if (bucket === 'hour') for (const row of rows) for (const k of keys) row[`share_b_${k}`] = pct(num(row[`b_${k}`]), num(row.total));
    // Uzun günlük ödeme tablosu yüzlerce sütun olmasın: günler satıra, ödeme tipleri sütuna geçer.
    // Sütun anahtarı ödeme tipinin kendisidir: tutar sırası değişince seçilen sütun başka tipe kaymaz.
    const mk = (r: Row) => methodKey.get(r) ?? 'm_other';
    const turned = dim === 'payment' && bucket === 'day' && daySpan(range) > 92;
    return {
      range,
      bucket,
      columns: turned ? [c('day', 'İş günü'), ...rows.map((r) => c(mk(r), String(r.label), kind)), c('total', 'Toplam', kind)] : columns,
      rows: turned ? keys.map((k) => ({ day: bk.label(k), ...Object.fromEntries(rows.map((r) => [mk(r), num(r[`b_${k}`])])), total: num(totals[`b_${k}`]) })).reverse() : rows,
      sections,
      totals: dim === 'total' || receiptsDistinct ? null : turned ? { ...Object.fromEntries(rows.map((r) => [mk(r), num(r.total)])), total: num(totals.total) } : totals,
      cards: [
        { key: 'total', label: measure === 'revenue' ? 'Toplam tutar' : measure === 'quantity' ? 'Toplam adet' : 'Fiş', value: num(totals.total), kind },
        { key: 'avg', label: 'Dolu sütun ortalaması', value: filled ? round(num(totals.total) / filled) : 0, kind, hint: `${filled} / ${keys.length} sütunda satış var` },
        { key: 'best', label: bucket === 'hour' ? 'Yoğun saat' : 'En yüksek', value: best ? bk.label(best) : null, kind: 'text', hint: best && bucket === 'hour' ? `Günün %${pct(num(totals[`b_${best}`]), num(totals.total))} kadarı` : undefined },
        { key: 'rows', label: turned ? 'Ödeme tipi' : 'Satır', value: rows.length, kind: 'number' },
        ...taxCard,
      ],
      chart: {
        labels: keys.map((k) => bk.label(k)),
        series: rows.map((r) => ({ name: String(r.label), values: keys.map((k) => num(r[`b_${k}`])) })),
        kind,
      },
      notes: [...(note ? [note] : []), ...(receiptsDistinct ? ['Bir fiş birden çok satırda sayılabildiği için fiş sayısında toplam satırı gösterilmez.'] : []),
        ...(bucket === 'hour' ? [`Saatler şubenin saatine göredir; günler iş günüdür. Eksen iş gününün başladığı ${String(startHour).padStart(2, '0')}:00'dan başlar.`] : []),
        ...(bucket === 'day' && dim !== 'payment' && measure !== 'receipts' ? ['Gün hücrelerinde altta küçük yazılan değer ikinci ölçüdür (tutarın altında adet, adedin altında tutar).'] : []),
        ...(dim === 'payment' && measure === 'revenue' ? [FEE_NOTE] : [])],
    };
  }

  /** İş gününün başladığı saat: şubelerin kesim saatinin en küçüğü (tanımlı değilse çalışma saatlerinden, o da yoksa 00). */
  private async dayStartHour(ctx: Ctx): Promise<number> {
    const [r] = await ctx.tx.$queryRaw<{ h: number | null }[]>(sql`
      SELECT MIN(COALESCE(br.day_cutoff_hour, (SELECT CASE WHEN t.close_hour < t.open_hour THEN t.close_hour END FROM branch_sales_targets t WHERE t.branch_id = br.id), 0))::int AS h
      FROM branches br WHERE br.id = ANY(${ctx.scope.branchIds}::uuid[])`);
    const h = num(r?.h);
    return h >= 0 && h < 24 ? h : 0;
  }

  // ---- S13: iki aralık karşılaştırma ----

  private async categoryCompare(ctx: Ctx): Promise<ReportResult> {
    const a = this.bounds(ctx);
    const span = daySpan(a);
    const b = this.bounds(ctx, 366, ctx.q.from2 ?? (ctx.q.to2 ? addDays(ctx.q.to2, -(span - 1)) : addDays(a.fromDay, -span)), ctx.q.to2 ?? (ctx.q.from2 ? addDays(ctx.q.from2, span - 1) : addDays(a.fromDay, -1)));
    await this.check(ctx, [a, b]);
    const by = ctx.q.groupBy === 'product' ? 'product' : 'category';
    const key = by === 'product' ? sql`i.name` : sql`COALESCE(i.category, 'Kategorisiz')`;
    // İki dönem tek okumada: dönem başına ayrı sorgu bütün kalemleri iki kez okurdu.
    const [inA, inB] = [this.days(a), this.days(b)];
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${key} AS label,
        COALESCE(SUM(${signed(ITEM_UNITS)}) FILTER (WHERE ${inA}), 0)::float8 AS qa, COALESCE(SUM(${signed(ITEM_REVENUE)}) FILTER (WHERE ${inA}), 0)::float8 AS ra,
        COALESCE(SUM(${signed(ITEM_UNITS)}) FILTER (WHERE ${inB}), 0)::float8 AS qb, COALESCE(SUM(${signed(ITEM_REVENUE)}) FILTER (WHERE ${inB}), 0)::float8 AS rb
      ${SALES} JOIN sale_items i ON i.sale_id = s.id WHERE ${and([this.ids(ctx.scope), sql`((${inA}) OR (${inB}))`, DONE, ...this.itemFilters(ctx.q)])} GROUP BY 1`);
    const rows = raw
      .map((r) => ({ label: r.label, qtyA: qty(r.qa), revA: num(r.ra), qtyB: qty(r.qb), revB: num(r.rb) }))
      .map((r) => ({ ...r, qtyDiff: qty(num(r.qtyA) - num(r.qtyB)), diff: num(r.revA) - num(r.revB), change: change(num(r.revA), num(r.revB)) }))
      .sort((x, y) => num(y.revA) - num(x.revA))
      .slice(0, ctx.limit === EXPORT_ROWS ? EXPORT_ROWS : MAX_ROWS);
    const la = `${a.fromDay} / ${a.toDay}`;
    const lb = `${b.fromDay} / ${b.toDay}`;
    const totA = rows.reduce((s2, r) => s2 + num(r.revA), 0);
    const totB = rows.reduce((s2, r) => s2 + num(r.revB), 0);
    return {
      range: a,
      columns: [c('label', by === 'product' ? 'Ürün' : 'Kategori'), c('qtyA', `Adet (${la})`, 'number'), c('revA', `Tutar (${la})`, 'money'), c('qtyB', `Adet (${lb})`, 'number'), c('revB', `Tutar (${lb})`, 'money'), c('qtyDiff', 'Adet farkı', 'number'), c('diff', 'Tutar farkı', 'money'), c('change', 'Değişim', 'percent')],
      rows,
      totals: { qtyA: qty(rows.reduce((s2, r) => s2 + num(r.qtyA), 0)), revA: totA, qtyB: qty(rows.reduce((s2, r) => s2 + num(r.qtyB), 0)), revB: totB, qtyDiff: qty(rows.reduce((s2, r) => s2 + r.qtyDiff, 0)), diff: totA - totB, change: change(totA, totB) },
      cards: [
        ...(by === 'category' ? [{ key: 'categoryAvg', label: 'Kategori ortalaması', value: rows.length ? Math.round(totA / rows.length) : null, kind: 'money' as const, hint: 'İlk dönem tutarı / karşılaştırılan kategori sayısı' }] : []),
        { key: 'a', label: la, value: totA, kind: 'money' },
        { key: 'b', label: lb, value: totB, kind: 'money' },
        { key: 'diff', label: 'Fark', value: totA - totB, kind: 'money' },
        { key: 'change', label: 'Değişim', value: change(totA, totB), kind: 'percent' },
      ],
      chart: { labels: rows.slice(0, 10).map((r) => String(r.label)), series: [{ name: la, values: rows.slice(0, 10).map((r) => num(r.revA)) }, { name: lb, values: rows.slice(0, 10).map((r) => num(r.revB)) }], kind: 'money' },
      notes: [`İkinci aralık verilmezse birinci aralıktan hemen önceki eşit uzunluktaki dönem alınır (${lb}).`],
    };
  }

  // ---- N16: gün karşılaştırma ----

  /** İş gününün başından satış anına kadar geçen dakika; "bu saate kadar" süzgeci bununla çalışır. */
  private untilFilter(until: string | undefined): Sql {
    if (!until) return sql`TRUE`;
    const m = Number(until.slice(0, 2)) * 60 + Number(until.slice(3, 5));
    // Kesim saatinden önceki bir saat (ör. 01:30) iş gününün gece yarısından sonraki kısmındadır.
    return sql`EXTRACT(EPOCH FROM (${LOCAL} - s.business_date::timestamp)) / 60 <= (CASE WHEN ${m} < COALESCE(br.day_cutoff_hour * 60, (SELECT CASE WHEN t.close_hour < t.open_hour THEN t.close_hour * 60 END FROM branch_sales_targets t WHERE t.branch_id = br.id), 0) THEN ${m + 1440} ELSE ${m} END)`;
  }

  private async dayCompare(ctx: Ctx): Promise<ReportResult> {
    const dayA = this.oneDay(ctx, ctx.q.day ?? addDays(ctx.scope.period.toDay, -7));
    const dayB = this.oneDay(ctx, ctx.q.day2);
    if (dayA > ctx.scope.period.toDay || dayB > ctx.scope.period.toDay) throw new BadRequestException('Gelecek günleri karşılaştıramazsınız.');
    await this.check(ctx, [dayA, dayB].map((d) => ({ fromDay: d, toDay: d })));
    let until = ctx.q.until;
    if (!until && (dayA === ctx.scope.period.toDay || (!ctx.q.day && dayB === ctx.scope.period.toDay))) {
      const tz = ctx.scope.branches[0]?.timezone ?? 'Europe/Istanbul';
      until = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(this.now());
    }
    const load = async (day: string) => {
      const W = and([this.ids(ctx.scope), this.days({ fromDay: day, toDay: day }), DONE, this.untilFilter(until), ...this.saleFilters(ctx.q)]);
      const [[t], pays, channels] = await Promise.all([
        ctx.tx.$queryRaw<Row[]>(sql`SELECT COALESCE(SUM(${SIGNED}), 0)::float8 AS net, ${GROSS} AS gross, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(s.guest_count) FILTER (WHERE s.type = 'SALE'), 0)::int AS guests, COALESCE(SUM(s.discount_total), 0)::float8 AS discount ${FROM} WHERE ${W}`),
        ctx.tx.$queryRaw<Row[]>(sql`SELECT COALESCE(NULLIF(p.label, ''), p.method::text) AS label, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount, COUNT(DISTINCT s.id)::int AS n ${FROM} JOIN sale_payments p ON p.sale_id = s.id WHERE ${W} GROUP BY 1`),
        ctx.tx.$queryRaw<Row[]>(sql`SELECT COALESCE(s.channel, 'Kanal bilgisi yok') AS label, COALESCE(SUM(${SIGNED}), 0)::float8 AS amount, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS n ${FROM} WHERE ${W} GROUP BY 1`),
      ]);
      return { t, pays, channels };
    };
    const [A, B] = await Promise.all([load(dayA), load(dayB)]);
    const rows: Row[] = [];
    const line = (section: string, label: string, a: number, b: number, kind: ColKind, na: number | null = null, nb: number | null = null) =>
      rows.push({ section, label, a, b, diff: a - b, change: change(a, b), countA: na, countB: nb, _kind: kind });
    line('Toplam', 'Net ciro', num(A.t.net), num(B.t.net), 'money', num(A.t.receipts), num(B.t.receipts));
    line('Toplam', 'Fiş', num(A.t.receipts), num(B.t.receipts), 'number');
    line('Toplam', 'Kişi', num(A.t.guests), num(B.t.guests), 'number');
    line('Toplam', 'Ortalama hesap', average(num(A.t.gross), num(A.t.receipts)), average(num(B.t.gross), num(B.t.receipts)), 'money');
    line('Toplam', 'İndirim', num(A.t.discount), num(B.t.discount), 'money');
    const merge = (section: string, a: Row[], b: Row[], method: boolean) => {
      const labels = [...new Set([...a, ...b].map((r) => String(r.label)))];
      const get = (list: Row[], l: string) => list.find((r) => r.label === l);
      labels
        .map((l) => ({ l, a: get(a, l), b: get(b, l) }))
        .sort((x, y) => num(y.a?.amount) - num(x.a?.amount))
        .forEach(({ l, a: ra, b: rb }) => line(section, method && METHODS.includes(l as (typeof METHODS)[number]) ? methodText(l) : l, num(ra?.amount), num(rb?.amount), 'money', num(ra?.n), num(rb?.n)));
    };
    merge('Ödeme tipi', A.pays, B.pays, true);
    merge('Kanal', A.channels, B.channels, false);
    const upto = until ? ` (${until} itibarıyla)` : '';
    return {
      range: { fromDay: dayA, toDay: dayA },
      columns: [c('section', 'Bölüm'), c('label', 'Kalem'), c('a', dayA, 'rowkind'), c('b', dayB, 'rowkind'), c('diff', 'Fark', 'rowkind'), c('change', 'Değişim', 'percent'), c('countA', `Fiş (${dayA})`, 'number'), c('countB', `Fiş (${dayB})`, 'number')],
      rows,
      cards: [
        { key: 'a', label: `${dayA}${upto}`, value: num(A.t.net), kind: 'money', hint: `${num(A.t.receipts)} fiş` },
        { key: 'b', label: `${dayB}${upto}`, value: num(B.t.net), kind: 'money', hint: `${num(B.t.receipts)} fiş` },
        { key: 'diff', label: 'Fark', value: num(A.t.net) - num(B.t.net), kind: 'money' },
        { key: 'change', label: 'Değişim', value: change(num(A.t.net), num(B.t.net)), kind: 'percent' },
      ],
      notes: [until ? `İki günün de ${until} saatine kadarki satışları karşılaştırılır (şubenin saatiyle, iş gününe göre).` : 'Saat verilmediği için iki günün tamamı karşılaştırılır.', 'Varsayılan ilk gün geçen haftanın aynı günü, ikinci gün bugündür. Fark ilk günden ikinci gün çıkarılarak hesaplanır.'],
    };
  }

  private async daysSide(ctx: Ctx): Promise<ReportResult> {
    const today = ctx.scope.period.toDay;
    const days = ctx.q.days ? [...new Set(ctx.q.days.split(','))].sort() : Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    if (days.some((d) => Number.isNaN(Date.parse(d)))) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
    if (days.some(d => d > today)) throw new BadRequestException('Gelecek günleri karşılaştıramazsınız.');
    await this.check(ctx, days.map((d) => ({ fromDay: d, toDay: d })));
    const W = and([this.ids(ctx.scope), sql`s.business_date = ANY(${days}::date[])`, this.untilFilter(ctx.q.until), ...this.saleFilters(ctx.q)]);
    const K = sql`to_char(s.business_date, 'YYYY-MM-DD')`;
    const [sales, pays, channels] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${K} AS k, COALESCE(SUM(${SIGNED}) FILTER (WHERE ${DONE}), 0)::float8 AS net, COUNT(*) FILTER (WHERE ${SALE})::int AS receipts, COALESCE(SUM(s.guest_count) FILTER (WHERE ${SALE}), 0)::int AS guests,
          COALESCE(SUM(s.discount_total) FILTER (WHERE ${DONE}), 0)::float8 AS discount, COALESCE(SUM(s.treat_total) FILTER (WHERE ${DONE}), 0)::float8 AS treat,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled, COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns
        ${FROM} WHERE ${W} GROUP BY 1`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT ${K} AS k, p.method::text AS label, COALESCE(SUM(${signed(sql`p.amount`)}), 0)::float8 AS amount ${FROM} JOIN sale_payments p ON p.sale_id = s.id WHERE ${W} AND ${DONE} GROUP BY 1, 2`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT ${K} AS k, COALESCE(s.channel, 'Kanal bilgisi yok') AS label, COALESCE(SUM(${SIGNED}), 0)::float8 AS amount ${FROM} WHERE ${W} AND ${DONE} GROUP BY 1, 2`),
    ]);
    const s = (day: string) => sales.find((r) => r.k === day) ?? {};
    const rows: Row[] = [];
    const line = (section: string, label: string, kind: ColKind, value: (day: string) => number | null) => {
      const row: Row = { section, label, _kind: kind };
      for (const d of days) row[`d_${d}`] = value(d);
      rows.push(row);
    };
    line('Toplam', 'Net ciro', 'money', (d) => num(s(d).net));
    line('Toplam', 'Fiş', 'number', (d) => num(s(d).receipts));
    line('Toplam', 'Kişi', 'number', (d) => num(s(d).guests));
    line('Toplam', 'Ortalama hesap', 'money', (d) => (num(s(d).receipts) ? Math.round((num(s(d).net) + num(s(d).returns)) / num(s(d).receipts)) : 0));
    line('Toplam', 'Kişi başı', 'money', (d) => (num(s(d).guests) ? Math.round(num(s(d).net) / num(s(d).guests)) : null));
    line('Toplam', 'İndirim', 'money', (d) => num(s(d).discount));
    line('Toplam', 'İkram', 'money', (d) => num(s(d).treat));
    line('Toplam', 'İade', 'money', (d) => num(s(d).returns));
    line('Toplam', 'İptal', 'money', (d) => num(s(d).cancelled));
    for (const m of METHODS) if (pays.some((p) => p.label === m)) line('Ödeme tipi', PAYMENT_LABEL[m], 'money', (d) => num(pays.find((p) => p.k === d && p.label === m)?.amount));
    for (const ch of [...new Set(channels.map((x) => String(x.label)))].sort()) line('Kanal', ch, 'money', (d) => num(channels.find((x) => x.k === d && x.label === ch)?.amount));
    // N16 (57. aşama): seçilen ayrı günlerde kategori ya da ürün satırları.
    const notes: string[] = [];
    const cards: Card[] = [];
    const by = ctx.q.groupBy === 'category' || ctx.q.groupBy === 'product' ? ctx.q.groupBy : null;
    if (by) {
      const measure = ctx.q.measure === 'quantity' ? 'quantity' : 'revenue';
      const key = by === 'product' ? sql`i.name` : sql`COALESCE(i.category, 'Kategorisiz')`;
      const value = measure === 'quantity' ? signed(ITEM_UNITS) : signed(ITEM_REVENUE);
      const IW = and([this.ids(ctx.scope), sql`s.business_date = ANY(${days}::date[])`, this.untilFilter(ctx.q.until), DONE, ...this.itemFilters(ctx.q)]);
      const raw = await ctx.tx.$queryRaw<{ k: string; d: string; v: number }[]>(sql`
        SELECT ${K} AS k, ${key} AS d, COALESCE(SUM(${value}), 0)::float8 AS v ${FROM} JOIN sale_items i ON i.sale_id = s.id WHERE ${IW} GROUP BY 1, 2`);
      const totals = new Map<string, number>();
      for (const r of raw) totals.set(r.d, (totals.get(r.d) ?? 0) + num(r.v));
      const ordered = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr')).map(([d]) => d);
      const cap = ctx.limit === EXPORT_ROWS ? ordered.length : by === 'product' ? 40 : 60;
      if (by === 'category' && ordered.length) {
        const average = raw.reduce((sum, r) => sum + num(r.v), 0) / ordered.length;
        cards.push({ key: 'categoryAvg', label: 'Kategori ortalaması', kind: measure === 'quantity' ? 'number' : 'money',
          value: measure === 'quantity' ? qty(average) : Math.round(average), hint: `Seçili günlerin toplamı / ${ordered.length} kategori` });
        notes.push('Oklar bir önceki seçili güne göre değişimi gösterir.');
      }
      const shown = ordered.slice(0, cap);
      const kind: ColKind = measure === 'quantity' ? 'number' : 'money';
      const round = (v: number) => (measure === 'quantity' ? qty(v) : Math.round(v));
      const section = by === 'product' ? (measure === 'quantity' ? 'Ürün (adet)' : 'Ürün') : measure === 'quantity' ? 'Kategori (adet)' : 'Kategori';
      for (const label of shown) line(section, label, kind, (d) => round(raw.filter((r) => r.k === d && r.d === label).reduce((a, r) => a + num(r.v), 0)));
      if (ordered.length > shown.length) {
        const rest = new Set(ordered.slice(cap));
        line(section, `Diğer (${ordered.length - shown.length})`, kind, (d) => round(raw.filter((r) => r.k === d && rest.has(r.d)).reduce((a, r) => a + num(r.v), 0)));
        notes.push(`En çok satan ${shown.length} ${by === 'product' ? 'ürün' : 'kategori'} ayrı satırdadır; kalanı "Diğer" satırında toplanır. Tamamı için dışa aktarın.`);
      }
      if (!ordered.length) notes.push(`Seçilen günlerde ${by === 'product' ? 'ürün' : 'kategori'} satırı yok; kasa kalem göndermiyor olabilir.`);
    }
    const dow = (d: string) => WEEKDAYS[(new Date(`${d}T00:00:00.000Z`).getUTCDay() + 6) % 7];
    return {
      cards,
      range: { fromDay: days[0], toDay: days[days.length - 1] },
      columns: [c('section', 'Bölüm'), c('label', 'Kalem'), ...days.map((d) => c(`d_${d}`, `${d} ${dow(d)}`, 'rowkind'))],
      rows,
      chart: { labels: days.map((d) => `${d.slice(5)} ${dow(d).slice(0, 3)}`), series: [{ name: 'Net ciro', values: days.map((d) => num(s(d).net)) }], kind: 'money' },
      notes: [ctx.q.until ? `Her günün ${ctx.q.until} saatine kadarki satışları gösterilir.` : 'Gün seçilmezse son 7 gün gösterilir; en fazla 10 gün seçilebilir.', ...notes],
    };
  }

  // ---- S14: kuver ----

  private async covers(ctx: Ctx): Promise<ReportResult> {
    const asked = ctx.q.bucket === 'hour' || ctx.q.bucket === 'weekday' ? 'day' : ctx.q.bucket;
    const bucket = (asked ?? this.autoBucket(ctx, this.bounds(ctx, 1830))) as 'day' | 'week' | 'month' | 'year';
    const range = await this.range(ctx, bucket === 'day' ? 731 : 1830, ctx.q.from ?? (bucket === 'year' ? addDays(ctx.scope.period.toDay, -1094) : bucket === 'month' ? addDays(ctx.scope.period.toDay, -364) : bucket === 'week' ? addDays(ctx.scope.period.toDay, -83) : undefined));
    const bk = this.bucket(bucket);
    const W = and([this.ids(ctx.scope), this.days(range), SALE, ...this.saleFilters(ctx.q)]);
    const HAS = sql`s.guest_count IS NOT NULL AND s.guest_count > 0`;
    const query = (w: Sql) => ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${bk.key} AS k, COUNT(*)::int AS receipts, COUNT(*) FILTER (WHERE ${HAS})::int AS with_guests, COALESCE(SUM(s.guest_count) FILTER (WHERE ${HAS}), 0)::int AS guests,
        COALESCE(SUM(${REVENUE}), 0)::float8 AS gross, COALESCE(SUM(${REVENUE}) FILTER (WHERE ${HAS}), 0)::float8 AS gross_guests
      ${FROM} WHERE ${w} GROUP BY 1 ORDER BY 1 DESC`);
    // u-rapor-satis (30): günlükte kişi başı ciro bir hafta önceki aynı günle kıyaslanır.
    const weekAgo: DayRange = { fromDay: addDays(range.fromDay, -7), toDay: addDays(range.toDay, -7) };
    const compared = bucket === 'day' && (await this.comparable(ctx, weekAgo));
    const [raw, prevRaw] = await Promise.all([
      query(W),
      compared ? query(and([this.ids(ctx.scope), this.days(weekAgo), SALE, ...this.saleFilters(ctx.q)])) : Promise.resolve([] as Row[]),
    ]);
    const perGuestOf = (r: Row | undefined) => (r && num(r.guests) ? Math.round(num(r.gross_guests) / num(r.guests)) : null);
    const prevByDay = new Map(prevRaw.map((r) => [String(r.k), r]));
    const rows = raw.map((r) => {
      const perGuest = perGuestOf(r);
      const prevDay = bucket === 'day' ? addDays(String(r.k), -7) : null;
      const prevPerGuest = prevDay ? perGuestOf(prevByDay.get(prevDay)) : null;
      return {
        period: bk.label(String(r.k)), guests: num(r.guests), receipts: num(r.with_guests), gross: num(r.gross_guests), perGuest,
        ...(bucket === 'day' ? { prevPerGuest, change: perGuest !== null && prevPerGuest !== null ? change(perGuest, prevPerGuest) : null } : {}),
        perReceipt: num(r.with_guests) ? Math.round((num(r.guests) / num(r.with_guests)) * 10) / 10 : null, unknown: num(r.receipts) - num(r.with_guests), allGross: num(r.gross),
        ...(bucket === 'day' ? { _link: { slug: 'ledger-day', params: { day: String(r.k) } } } : {}),
      };
    });
    const prevGuests = prevRaw.reduce((a, r) => a + num(r.guests), 0);
    const prevGross = prevRaw.reduce((a, r) => a + num(r.gross_guests), 0);
    const prevPerGuestAll = prevGuests ? Math.round(prevGross / prevGuests) : null;
    const guests = rows.reduce((a, r) => a + r.guests, 0);
    const gross = rows.reduce((a, r) => a + r.gross, 0);
    const receipts = rows.reduce((a, r) => a + r.receipts, 0);
    const unknown = rows.reduce((a, r) => a + r.unknown, 0);
    const asc = [...rows].reverse();
    const products = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT name, ROUND(AVG(guests),2)::float8 AS covers, ROUND(SUM(amount)/NULLIF(SUM(units),0))::float8 AS price
      FROM (SELECT i.name, s.id, s.guest_count AS guests, SUM(${ITEM_REVENUE}) AS amount, SUM(i.quantity) AS units
        ${FROM} JOIN sale_items i ON i.account_id=s.account_id AND i.sale_id=s.id
        WHERE ${W} AND ${HAS} GROUP BY i.name, s.id) x GROUP BY name ORDER BY name`);
    // Kadın, erkek ve çocuk ayrımı yalnız girilmiş adisyonlardan sayılır; hiç girilmediyse bölüm çıkmaz.
    const [mix] = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT COUNT(*)::int AS receipts, COALESCE(SUM((t.guest_mix->>'women')::int),0)::int AS women, COALESCE(SUM((t.guest_mix->>'men')::int),0)::int AS men,
        COALESCE(SUM((t.guest_mix->>'children')::int),0)::int AS children
      ${FROM} JOIN pos_tickets t ON t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id
      WHERE ${W} AND t.guest_mix IS NOT NULL`);
    const known = num(mix?.women) + num(mix?.men) + num(mix?.children);
    const kinds = known ? [['Kadın', num(mix.women)], ['Erkek', num(mix.men)], ['Çocuk', num(mix.children)]].map(([kind, n]) => ({ kind, guests: n, share: pct(n as number, known) })) : [];
    const unit = moneyUnit(ctx.money.currency);
    return {
      range,
      bucket,
      sections: [...(known ? [{ title: 'Kadın, erkek ve çocuk', columns: [c('kind', 'Kişi türü'), c('guests', 'Kişi', 'number'), c('share', 'Pay', 'percent')], rows: kinds }] : []),
        { title: 'Ürüne göre kuver', columns: [c('name','Ürün'), c('covers','Kuver ortalaması','number'), c('price','Fiyat ortalaması','money')], rows: products }],
      columns: [c('period', { day: 'İş günü', week: 'Hafta', month: 'Ay', year: 'Yıl' }[bucket]!), c('guests', 'Kişi', 'number'), c('receipts', 'Kişi sayısı bilinen fiş', 'number'), c('gross', 'Bu fişlerin cirosu', 'money'), c('perGuest', 'Kişi başı ciro', 'money'),
        ...(bucket === 'day' ? [c('prevPerGuest', 'Geçen hafta aynı gün kişi başı', 'money'), c('change', 'Kişi başı değişim', 'percent')] : []),
        c('perReceipt', 'Fiş başı kişi', 'number'), c('unknown', 'Kişi sayısı girilmemiş fiş', 'number'), c('allGross', 'Toplam satış', 'money')],
      rows,
      totals: { guests, receipts, gross, perGuest: guests ? Math.round(gross / guests) : null, perReceipt: receipts ? Math.round((guests / receipts) * 10) / 10 : null, unknown, allGross: rows.reduce((a, r) => a + r.allGross, 0),
        ...(bucket === 'day' ? { prevPerGuest: prevPerGuestAll, change: guests && prevPerGuestAll !== null ? change(Math.round(gross / guests), prevPerGuestAll) : null } : {}) },
      cards: [
        { key: 'guests', label: 'Ağırlanan kişi', value: guests, kind: 'number' },
        { key: 'perGuest', label: 'Kişi başı ciro', value: guests ? Math.round(gross / guests) : null, kind: 'money',
          ...(compared ? { hint: prevPerGuestAll === null ? 'Bir hafta önceki aynı günlerde kişi sayısı yok' : `Bir hafta önceki aynı günler: ${(prevPerGuestAll / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit} (${guests ? (change(Math.round(gross / guests), prevPerGuestAll) ?? 0).toLocaleString('tr-TR') : '—'}%)` } : {}) },
        { key: 'perReceipt', label: 'Fiş başı kişi', value: receipts ? Math.round((guests / receipts) * 10) / 10 : null, kind: 'number' },
        { key: 'unknown', label: 'Kişi sayısı girilmemiş', value: unknown, kind: 'number', hint: 'Bu fişler kişi başı hesabına katılmaz' },
      ],
      chart: { labels: asc.map((r) => r.period), series: [{ name: 'Kişi', values: asc.map((r) => r.guests) }], kind: 'number' },
      notes: ['Kişi başı ciro yalnızca kişi sayısı girilmiş fişlerden hesaplanır; böylece eksik girişler ortalamayı bozmaz.',
        ...(known ? ['Kadın, erkek ve çocuk dağılımı yalnız ayrımı girilmiş adisyonlardan sayılır.'] : []),
        ...(bucket === 'day' ? ['Geçen hafta aynı gün: her iş günü, 7 gün önceki iş günüyle (aynı haftanın günü) kıyaslanır; o gün kişi sayısı girilmemişse kıyas boştur.'] : [])],
    };
  }

  // ---- S15: masa raporu ve masa geçmişi ----

  private tableRange(ctx: Ctx) {
    const end = this.oneDay(ctx, ctx.q.to);
    return this.range(ctx, 731, ctx.q.from ?? addDays(end, -3));
  }

  // Devam eden ve kapanmış adisyonlarda satırdaki ürün adediyle aynı ölçü.
  private tableMetrics(ctx: Ctx) {
    return sql`COUNT(*) FILTER (WHERE s.business_date = ${ctx.scope.period.toDay}::date)::int AS today,
      SUM((SELECT SUM(i.quantity) FROM sale_items i WHERE i.account_id=s.account_id AND i.sale_id=s.id))::float8 AS products`;
  }

  private tableCards(t: Row): Card[] {
    return [
      { key: 'today', label: 'Bugün', value: num(t.today), kind: 'number', hint: 'Seçili aralıkta bugüne ait adisyonlar' },
      { key: 'products', label: 'Ürün sayısı', value: qty(t.products), kind: 'number', hint: 'Listelenen adisyonların tamamındaki ürün adedi' },
    ];
  }

  private async tables(ctx: Ctx): Promise<ReportResult> {
    const range = await this.tableRange(ctx);
    const W = and([this.ids(ctx.scope), this.days(range), DONE, ...this.saleFilters(ctx.q)]);
    const [raw, [none], openNow] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.branch_id::text AS branch_id, br.name AS branch, s.table_key AS key, MAX(s.table_name) AS name, MAX(s.table_section) AS section,
          COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(s.guest_count) FILTER (WHERE s.type = 'SALE'), 0)::int AS guests, COALESCE(SUM(${SIGNED}), 0)::float8 AS net, ${GROSS} AS gross,
          AVG(EXTRACT(EPOCH FROM (COALESCE(s.closed_at, s.sold_at) - s.opened_at)) / 60) FILTER (WHERE s.type = 'SALE' AND s.opened_at IS NOT NULL AND COALESCE(s.closed_at, s.sold_at) >= s.opened_at)::float8 AS avg_min,
          ${this.tableMetrics(ctx)},
          COUNT(DISTINCT s.business_date)::int AS days, ${stamp(sql`MAX(${LOCAL})`)} AS last
        ${FROM} WHERE ${W} AND s.table_key IS NOT NULL GROUP BY s.branch_id, br.name, s.table_key ORDER BY net DESC LIMIT ${ctx.limit === EXPORT_ROWS ? EXPORT_ROWS : MAX_ROWS}`),
      ctx.tx.$queryRaw<Row[]>(sql`SELECT COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS n, COALESCE(SUM(${SIGNED}), 0)::float8 AS net ${FROM} WHERE ${W} AND s.table_key IS NULL`),
      // Şu an açık olan adisyonlar (tarih aralığından bağımsız): masada açık fiş rozeti.
      ctx.tx.$queryRaw<Row[]>(sql`SELECT s.branch_id::text AS branch_id, s.table_key AS key, COUNT(*)::int AS n, COALESCE(SUM(s.total), 0)::float8 AS total
        ${FROM} WHERE ${this.ids(ctx.scope)} AND s.status = 'OPEN' AND s.table_key IS NOT NULL GROUP BY 1, 2`),
    ]);
    const openByTable = new Map(openNow.map((o) => [`${o.branch_id}|${o.key}`, o]));
    const openOf = (branchId: unknown, key: unknown) => openByTable.get(`${branchId}|${key}`);
    const total = raw.reduce((a, r) => a + num(r.net), 0);
    const rows = raw.map((r) => ({
      table: r.name, section: r.section, branch: r.branch, open: num(openOf(r.branch_id, r.key)?.n), today: num(r.today), receipts: num(r.receipts), guests: num(r.guests), net: num(r.net), share: pct(num(r.net), total),
      _gross: num(r.gross), avgBill: average(num(r.gross), num(r.receipts)), perGuest: num(r.guests) ? Math.round(num(r.net) / num(r.guests)) : null,
      avgMinutes: r.avg_min === null ? null : Math.round(num(r.avg_min)), turnover: num(r.days) ? Math.round((num(r.receipts) / num(r.days)) * 10) / 10 : 0, last: r.last,
      _link: { slug: 'table-history', params: { table: String(r.key), branchId: String(r.branch_id) } },
    }));
    // POS-3: satış ekranının gerçek masa listesi; aralıkta hiç adisyon açılmayan masalar da (sıfırla) görünür.
    // Ek süzgeç (personel, kanal …) varsa yalnız satışı olan masalar listelenir.
    let idle = 0;
    if (!this.saleFilters(ctx.q).length) {
      const seen = new Set(raw.map((r) => String(r.key)));
      const posTables = await ctx.tx.$queryRaw<Row[]>(sql`
        SELECT t.id::text AS id, t.name, a.name AS section, br.name AS branch, t.branch_id::text AS branch_id
        FROM pos_tables t JOIN pos_areas a ON a.id = t.area_id JOIN branches br ON br.id = t.branch_id
        WHERE t.branch_id = ANY(${ctx.scope.branchIds}::uuid[]) AND t.archived_at IS NULL AND a.archived_at IS NULL
        ORDER BY br.name, a.sort_order, t.sort_order, t.name`);
      for (const t of posTables) {
        if (seen.has(`pos:${t.id}`)) continue;
        idle++;
        rows.push({
          table: t.name, section: t.section, branch: t.branch, open: num(openOf(t.branch_id, `pos:${t.id}`)?.n), today: 0, receipts: 0, guests: 0, net: 0, share: 0, _gross: 0, avgBill: 0, perGuest: null, avgMinutes: null, turnover: 0, last: null,
          _link: { slug: 'table-history', params: { table: `pos:${t.id}`, branchId: String(t.branch_id) } },
        } as (typeof rows)[number]);
      }
    }
    const receipts = rows.reduce((a, r) => a + r.receipts, 0);
    const timed = rows.filter((r) => r.avgMinutes !== null);
    return {
      range,
      columns: [c('table', 'Masa'), c('section', 'Bölüm'), c('branch', 'Şube'), c('open', 'Açık fiş', 'number'), c('today', 'Bugün', 'number'), c('receipts', 'Adisyon', 'number'), c('guests', 'Kişi', 'number'), c('net', 'Ciro', 'money'), c('share', 'Pay', 'percent'), c('avgBill', 'Ortalama hesap', 'money'), c('perGuest', 'Kişi başı', 'money'), c('avgMinutes', 'Ortalama oturma', 'minutes'), c('turnover', 'Günlük devir', 'number'), c('last', 'Son adisyon')],
      rows,
      totals: { open: rows.reduce((a, r) => a + r.open, 0), today: rows.reduce((a, r) => a + r.today, 0), receipts, guests: rows.reduce((a, r) => a + r.guests, 0), net: total, share: total ? 100 : 0 },
      cards: [
        { key: 'receipts', label: 'Fiş sayısı', value: receipts, kind: 'number' },
        { key: 'openNow', label: 'Şu an açık masa', value: rows.filter((r) => r.open > 0).length, kind: 'number', hint: `${openNow.reduce((a, o) => a + num(o.n), 0)} açık adisyon; ciroya katılmaz` },
        ...this.tableCards({ today: raw.reduce((sum, r) => sum + num(r.today), 0), products: raw.reduce((sum, r) => sum + num(r.products), 0) }),
        { key: 'tables', label: 'Satış yapılan masa', value: rows.length - idle, kind: 'number' },
        ...(idle ? [{ key: 'idle', label: 'Adisyon açılmayan masa', value: idle, kind: 'number' as const, hint: 'Satış ekranındaki masalardan bu aralıkta hiç adisyon açılmayanlar (listede sıfırla)' }] : []),
        { key: 'net', label: 'Masa cirosu', value: total, kind: 'money' },
        { key: 'avg', label: 'Ortalama hesap', value: average(rows.reduce((a, r) => a + r._gross, 0), receipts), kind: 'money' },
        { key: 'minutes', label: 'Ortalama oturma', value: timed.length ? Math.round(timed.reduce((a, r) => a + num(r.avgMinutes) * r.receipts, 0) / Math.max(1, timed.reduce((a, r) => a + r.receipts, 0))) : null, kind: 'minutes', hint: 'Açılış saati gelen adisyonlardan' },
        { key: 'none', label: 'Masasız satış', value: num(none.net), kind: 'money', hint: `${num(none.n)} fiş (paket, gel-al, masa bilgisi yok); ayrıntısı "Masasız" sekmesinde` },
      ],
      chart: { labels: rows.slice(0, 15).map((r) => String(r.table)), series: [{ name: 'Ciro', values: rows.slice(0, 15).map((r) => r.net) }], kind: 'money' },
      notes: ['Günlük devir: masanın satış yaptığı gün başına adisyon sayısı. Oturma süresi kasa açılış saatini gönderiyorsa hesaplanır.'],
    };
  }

  /** Masa raporunun "Masasız" sekmesi (57. aşama): masası olmayan fişler, satış türü ve kanal kırılımıyla. */
  private async tablesNone(ctx: Ctx): Promise<ReportResult> {
    const range = await this.tableRange(ctx);
    const parts = [this.ids(ctx.scope), this.days(range), DONE, sql`s.table_key IS NULL`, ...this.saleFilters(ctx.q)];
    if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(RECEIPT, ctx.q.q)} OR ${trMatch(sql`s.staff_name`, ctx.q.q)} OR ${trMatch(sql`s.channel`, ctx.q.q)})`);
    const W = and(parts);
    const TYPE = sql`COALESCE(s.order_type, 'UNKNOWN')`;
    const [rows, [t], types, chans, [all]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.id::text AS sale_id, ${stamp(LOCAL)} AS at, to_char(s.business_date, 'YYYY-MM-DD') AS day, br.name AS branch, ${RECEIPT} AS receipt, s.order_type, s.channel,
          s.guest_count, COALESCE(s.staff_name, ${NO_STAFF}) AS staff, ${RECEIPT_AMOUNT} AS total, s.discount_total, s.type::text AS type, s.status::text AS status,
          (SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.id)::int AS items,
          (SELECT string_agg(COALESCE(p.label, p.method::text), ', ' ORDER BY p.amount DESC) FROM sale_payments p WHERE p.sale_id = s.id) AS pays
        ${FROM} WHERE ${W} ORDER BY s.sold_at DESC, s.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${this.tableMetrics(ctx)}, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(${SIGNED}), 0)::float8 AS net, ${GROSS} AS gross, COALESCE(SUM(s.discount_total), 0)::float8 AS discount
        ${FROM} WHERE ${W}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${TYPE} AS k, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(${SIGNED}), 0)::float8 AS net ${FROM} WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COALESCE(s.channel, 'Kanal bilgisi yok') AS k, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, COALESCE(SUM(${SIGNED}), 0)::float8 AS net ${FROM} WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COALESCE(SUM(${SIGNED}), 0)::float8 AS net ${FROM} WHERE ${and([this.ids(ctx.scope), this.days(range), DONE])}`),
    ]);
    const net = num(t.net);
    const receipts = num(t.receipts);
    const typeLabel = (k: unknown) => orderTypeText(k === 'UNKNOWN' ? null : k) ?? ORDER_TYPE_LABEL.UNKNOWN;
    return {
      range,
      count: num(t.n),
      columns: [c('at', 'Zaman'), c('day', 'İş günü'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('orderType', 'Satış türü'), c('channel', 'Kanal'), c('guests', 'Kişi', 'number'), c('items', 'Kalem', 'number'), c('staff', 'Personel'), c('total', 'Tutar', 'money'), c('discount', 'İndirim', 'money'), c('payments', 'Ödeme'), c('status', 'Durum')],
      rows: rows.map((r) => ({
        at: r.at, day: r.day, branch: r.branch, receipt: r.receipt, orderType: typeLabel(r.order_type ?? 'UNKNOWN'), channel: r.channel, guests: r.guest_count === null ? null : num(r.guest_count),
        items: num(r.items), staff: r.staff, total: num(r.total), discount: num(r.discount_total), payments: r.pays, status: statusText(r.status, r.type), _saleId: r.sale_id,
      })),
      totals: { total: net, discount: num(t.discount) },
      cards: [
        ...this.tableCards(t),
        { key: 'net', label: ctx.q.orderType === 'TAKEAWAY' ? 'Gel-al cirosu' : 'Masasız ciro', value: net, kind: 'money' },
        { key: 'receipts', label: 'Fiş', value: receipts, kind: 'number' },
        { key: 'avg', label: 'Ortalama hesap', value: average(num(t.gross), receipts), kind: 'money' },
        { key: 'share', label: 'Toplam cirodaki payı', value: pct(net, num(all.net)), kind: 'percent', hint: 'Aynı aralıkta bütün tamamlanan satışlara göre' },
      ],
      sections: [
        {
          title: 'Satış türüne göre',
          columns: [c('label', 'Satış türü'), c('receipts', 'Fiş', 'number'), c('net', 'Ciro', 'money'), c('share', 'Pay', 'percent')],
          rows: types.map((r) => ({ label: typeLabel(r.k), receipts: num(r.receipts), net: num(r.net), share: pct(num(r.net), net) })),
        },
        {
          title: 'Kanala göre',
          columns: [c('label', 'Kanal'), c('receipts', 'Fiş', 'number'), c('net', 'Ciro', 'money'), c('share', 'Pay', 'percent')],
          rows: chans.map((r) => ({ label: r.k, receipts: num(r.receipts), net: num(r.net), share: pct(num(r.net), net) })),
        },
      ],
      notes: ['Masası gelmeyen tamamlanan fişler listelenir. Satış türü kasa gönderdiyse yazılır; göndermediyse "Belirtilmemiş" görünür.'],
    };
  }

  /** Tek masanın bütün adisyonları; masa anahtarı dizinli olduğundan aralık sınırı yoktur. */
  private async tableLifetime(ctx: Ctx): Promise<DayRange> {
    if (!ctx.q.table) throw new BadRequestException('Bütün zamanlar için bir masa seçin.');
    const toDay = ctx.scope.period.toDay;
    const [found] = await ctx.tx.$queryRaw<{ first: string | null; currencies: string[] | null }[]>(sql`
      SELECT to_char(MIN(s.business_date), 'YYYY-MM-DD') AS first, array_agg(DISTINCT s.currency) AS currencies
      FROM sales s WHERE ${this.ids(ctx.scope)} AND s.table_key = ${ctx.q.table} AND s.business_date <= ${toDay}::date`);
    this.setMoney(ctx, found.currencies ?? []);
    return { fromDay: found.first ?? toDay, toDay };
  }

  private async tableHistory(ctx: Ctx): Promise<ReportResult> {
    const range = ctx.q.allTime ? await this.tableLifetime(ctx) : await this.tableRange(ctx);
    const W = and([this.ids(ctx.scope), this.days(range), sql`s.table_key IS NOT NULL`, ...this.saleFilters(ctx.q)]);
    const MIN = sql`CASE WHEN s.opened_at IS NOT NULL AND COALESCE(s.closed_at, s.sold_at) >= s.opened_at THEN ROUND(EXTRACT(EPOCH FROM (COALESCE(s.closed_at, s.sold_at) - s.opened_at)) / 60)::int END`;
    const [rows, [t]] = await Promise.all([
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT s.id::text AS sale_id, ${stamp(localOf(sql`COALESCE(s.opened_at, s.sold_at)`))} AS opened, ${stamp(localOf(sql`COALESCE(s.closed_at, s.sold_at)`))} AS closed, ${MIN} AS minutes,
          (SELECT SUM(i.quantity)::float8 FROM sale_items i WHERE i.account_id=s.account_id AND i.sale_id=s.id) AS products,
          br.name AS branch, s.table_name, s.table_section, ${RECEIPT} AS receipt, s.guest_count, s.staff_name, ${RECEIPT_AMOUNT} AS total, s.discount_total, s.status::text AS status, s.type::text AS type,
          (SELECT string_agg(COALESCE(p.label, p.method::text), ', ' ORDER BY p.amount DESC) FROM sale_payments p WHERE p.sale_id = s.id) AS pays
        ${FROM} WHERE ${W} ORDER BY s.sold_at DESC, s.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COUNT(*)::int AS n, COALESCE(SUM(${SIGNED}) FILTER (WHERE ${DONE}), 0)::float8 AS net, COALESCE(SUM(s.guest_count) FILTER (WHERE ${SALE}), 0)::int AS guests, COUNT(*) FILTER (WHERE ${SALE})::int AS receipts,
          ${this.tableMetrics(ctx)},
          AVG(${MIN}) FILTER (WHERE ${SALE})::float8 AS avg_min
        ${FROM} WHERE ${W}`),
    ]);
    return {
      range,
      count: num(t.n),
      columns: [c('opened', 'Açılış'), c('closed', 'Kapanış'), c('products', 'Ürün sayısı', 'number'), c('minutes', 'Süre', 'minutes'), c('branch', 'Şube'), c('table', 'Masa'), c('section', 'Bölüm'), c('receipt', 'Fiş no'), c('guests', 'Kişi', 'number'), c('staff', 'Garson'), c('total', 'Tutar', 'money'), c('discount', 'İndirim', 'money'), c('payments', 'Ödeme'), c('status', 'Durum')],
      rows: rows.map((r) => ({
        opened: r.opened, closed: r.status === 'OPEN' ? null : r.closed, products: qty(r.products), minutes: r.status === 'OPEN' || r.minutes === null ? null : num(r.minutes), branch: r.branch, table: r.table_name, section: r.table_section, receipt: r.receipt,
        guests: r.guest_count === null ? null : num(r.guest_count), staff: r.staff_name, total: num(r.total), discount: num(r.discount_total), payments: r.pays, status: statusText(r.status, r.type), _saleId: r.sale_id,
      })),
      totals: { total: num(t.net), guests: num(t.guests) },
      cards: [
        ...this.tableCards(t),
        { key: 'receipts', label: 'Kapanan adisyon', value: num(t.receipts), kind: 'number' },
        { key: 'net', label: 'Ciro', value: num(t.net), kind: 'money' },
        { key: 'guests', label: 'Kapanan adisyonlarda kişi', value: num(t.guests), kind: 'number' },
        { key: 'minutes', label: 'Ortalama oturma', value: t.avg_min === null ? null : Math.round(num(t.avg_min)), kind: 'minutes' },
      ],
      notes: ctx.q.table ? undefined : ['Masa seçilmediği için masası olan bütün adisyonlar listelenir. Masa raporundan bir masaya tıklayarak yalnızca o masayı görebilirsiniz.'],
    };
  }

  // ---- S16: silinen ürünler ve fiyat değişiklikleri ----

  private async removed(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx, 90, ctx.q.from ?? addDays(this.oneDay(ctx, ctx.q.to), -7));
    const by = ['person', 'product', 'reason', 'matrix'].includes(ctx.q.groupBy ?? '') ? ctx.q.groupBy! : 'list';
    const parts = [this.ids(ctx.scope), this.days(range), ...this.saleFilters(ctx.q, false)];
    if (ctx.q.staff) parts.push(sql`r.removed_by_ref = ${ctx.q.staff}`);
    if (ctx.q.line === 'waste') parts.push(sql`r.waste`);
    if (ctx.q.line === 'plain') parts.push(sql`NOT r.waste`);
    if (ctx.q.category) parts.push(sql`COALESCE(r.category, 'Kategorisiz') = ${ctx.q.category}`);
    if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(sql`r.name`, ctx.q.q)} OR ${trMatch(sql`r.reason`, ctx.q.q)} OR ${trMatch(sql`r.removed_by_name`, ctx.q.q)} OR ${trMatch(RECEIPT, ctx.q.q)})`);
    const W = and(parts);
    const J = sql`${FROM} JOIN sale_removed_items r ON r.sale_id = s.id`;
    const [t] = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT COUNT(*)::int AS n, COALESCE(SUM(r.quantity), 0)::float8 AS quantity, COALESCE(SUM(r.total), 0)::float8 AS total, COALESCE(SUM(r.total) FILTER (WHERE r.waste), 0)::float8 AS waste,
        COUNT(*) FILTER (WHERE r.sent_to_kitchen)::int AS kitchen, COUNT(DISTINCT s.id)::int AS receipts
      ${J} WHERE ${W}`);
    const cards: Card[] = [
      { key: 'lines', label: 'Kalem', value: num(t.n), kind: 'number', hint: `${num(t.receipts)} adisyonda` },
      { key: 'total', label: 'Silinen + atık', value: num(t.total), kind: 'money', hint: 'Satış fiyatıyla' },
      { key: 'waste', label: 'Atık', value: num(t.waste), kind: 'money', hint: 'Hazırlandıktan sonra silinen; maliyeti stok aşamasında' },
      { key: 'kitchen', label: 'Mutfağa gitmişti', value: num(t.kitchen), kind: 'number' },
    ];
    const notes = ['Silinen kalemler satış değildir; ciroya ve satış adetlerine katılmaz. Tutarlar satış fiyatıyladır, reçete maliyeti stok aşamasına bırakılmıştır.'];
    if (by === 'matrix') return this.removedMatrix(ctx, range, J, W, t, cards, notes);
    if (by !== 'list') {
      const key = by === 'person' ? sql`COALESCE(r.removed_by_name, 'Silen bilgisi yok')` : by === 'product' ? sql`r.name` : sql`COALESCE(r.reason, 'Sebep girilmemiş')`;
      const raw = await ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${key} AS label, COUNT(*)::int AS n, COALESCE(SUM(r.quantity), 0)::float8 AS quantity, COALESCE(SUM(r.total), 0)::float8 AS total, COALESCE(SUM(r.total) FILTER (WHERE r.waste), 0)::float8 AS waste, COUNT(DISTINCT s.id)::int AS receipts
        ${J} WHERE ${W} GROUP BY 1 ORDER BY total DESC LIMIT ${MAX_ROWS}`);
      return {
        range,
        columns: [c('label', { person: 'Silen', product: 'Ürün', reason: 'Sebep' }[by]!), c('count', 'Kalem', 'number'), c('quantity', 'Adet', 'number'), c('total', 'Tutar', 'money'), c('waste', 'Atık', 'money'), c('receipts', 'Adisyon', 'number'), c('share', 'Pay', 'percent')],
        rows: raw.map((r) => ({ label: r.label, count: num(r.n), quantity: qty(r.quantity), total: num(r.total), waste: num(r.waste), receipts: num(r.receipts), share: pct(num(r.total), num(t.total)) })),
        totals: { count: num(t.n), quantity: qty(t.quantity), total: num(t.total), waste: num(t.waste) },
        cards,
        chart: { labels: raw.slice(0, 10).map((r) => String(r.label)), series: [{ name: 'Tutar', values: raw.slice(0, 10).map((r) => num(r.total)) }], kind: 'money' },
        notes,
      };
    }
    const rows = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT s.id::text AS sale_id, ${stamp(localOf(sql`COALESCE(r.removed_at, s.sold_at)`))} AS at, br.name AS branch, ${RECEIPT} AS receipt, s.table_name, r.name, r.category, r.quantity::float8 AS quantity, r.total,
        r.waste, r.sent_to_kitchen, r.reason, r.note, r.removed_by_name, COALESCE(r.staff_name, s.staff_name) AS staff, s.status::text AS status, s.type::text AS type
      ${J} WHERE ${W} ORDER BY COALESCE(r.removed_at, s.sold_at) DESC, r.id ${this.page(ctx)}`);
    return {
      range,
      count: num(t.n),
      columns: [c('at', 'Zaman'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('table', 'Masa'), c('name', 'Ürün'), c('category', 'Kategori'), c('quantity', 'Adet', 'number'), c('total', 'Tutar', 'money'), c('waste', 'Atık', 'bool'), c('kitchen', 'Mutfağa gitti', 'bool'), c('reason', 'Sebep'), c('note', 'Not'), c('removedBy', 'Silen'), c('staff', 'Garson'), c('status', 'Fiş durumu')],
      rows: rows.map((r) => ({
        at: r.at, branch: r.branch, receipt: r.receipt, table: r.table_name, name: r.name, category: r.category ?? 'Kategorisiz', quantity: qty(r.quantity), total: num(r.total), waste: !!r.waste,
        kitchen: r.sent_to_kitchen === null ? null : !!r.sent_to_kitchen, reason: r.reason, note: r.note, removedBy: r.removed_by_name, staff: r.staff, status: statusText(r.status, r.type), _saleId: r.sale_id,
      })),
      totals: { quantity: qty(t.quantity), total: num(t.total) },
      cards,
      notes,
    };
  }

  /**
   * Silen personel × iş günü matrisi: hücrede silinen ve atık tutarının toplamı, altında kalem sayısı.
   * Hücreye tıklayınca o kişinin o günkü silme satırları açılır (`_cells`).
   */
  private async removedMatrix(ctx: Ctx, range: DayRange, J: Sql, W: Sql, t: Row, cards: Card[], notes: string[]): Promise<ReportResult> {
    const raw = await ctx.tx.$queryRaw<{ ref: string | null; name: string; k: string; n: number; total: number }[]>(sql`
      SELECT r.removed_by_ref AS ref, COALESCE(MAX(r.removed_by_name), 'Silen bilgisi yok') AS name, to_char(s.business_date, 'YYYY-MM-DD') AS k,
        COUNT(*)::int AS n, COALESCE(SUM(r.total), 0)::float8 AS total
      ${J} WHERE ${W} GROUP BY r.removed_by_ref, 3`);
    const days = Array.from({ length: daySpan(range) }, (_, i) => addDays(range.fromDay, i));
    const people = new Map<string, Row>();
    for (const r of raw) {
      const id = r.ref ?? `ad:${r.name}`;
      const row = people.get(id) ?? people.set(id, { label: r.name, total: 0, count: 0, _cells: {} }).get(id)!;
      row[`b_${r.k}`] = num(row[`b_${r.k}`]) + num(r.total);
      row[`pair_b_${r.k}`] = num(row[`pair_b_${r.k}`]) + num(r.n);
      row.total = num(row.total) + num(r.total);
      row.count = num(row.count) + num(r.n);
      if (r.ref) (row._cells as Record<string, unknown>)[`b_${r.k}`] = { slug: 'removed', params: { staff: r.ref, from: r.k, to: r.k } };
    }
    const rows = [...people.values()].sort((a, b) => num(b.total) - num(a.total));
    const columns = [c('label', 'Silen'), ...days.map((d) => c(`b_${d}`, d, 'money')), c('count', 'Kalem', 'number'), c('total', 'Toplam', 'money')];
    const totals: Row = { count: num(t.n), total: num(t.total) };
    for (const d of days) totals[`b_${d}`] = rows.reduce((a, r) => a + num(r[`b_${d}`]), 0);
    const worst = days.reduce<string | null>((a, d) => (num(totals[`b_${d}`]) > num(a ? totals[`b_${a}`] : 0) ? d : a), null);
    const unit = moneyUnit(ctx.money.currency);
    return {
      range,
      columns,
      rows,
      totals,
      cards: [...cards, { key: 'worst', label: 'En çok silinen gün', value: worst, kind: 'text', hint: worst ? `${(num(totals[`b_${worst}`]) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` : undefined }],
      chart: { labels: days, series: rows.slice(0, 8).map((r) => ({ name: String(r.label), values: days.map((d) => num(r[`b_${d}`])) })), kind: 'money' },
      notes: [...notes, 'Hücrede silinen ve atık tutarının toplamı, altında kalem sayısı. Hücreye tıklayınca o kişinin o gün sildiği kalemler açılır. Silen bilgisi gelmeyen satırlarda inme yapılamaz.'],
    };
  }

  private async priceChanges(ctx: Ctx): Promise<ReportResult> {
    // Ürün eşleştirmesi: satış satırının anahtarı (ürün kodu, yoksa adı) ya da aynı ürün kodu.
    const PC_ITEM = sql`(si.product_key = pc.product_key OR (pc.product_code IS NOT NULL AND si.product_code = pc.product_code))`;
    const range = this.bounds(ctx, 365, ctx.q.from ?? (ctx.q.to ?? ctx.scope.period.toDay).slice(0, 7) + '-01');
    // Fiyat değişikliğinin kendi birimi saklanmaz: işletmelerin ayarı kullanılır.
    this.setMoney(ctx, this.settings(ctx));
    const AT = sql`((pc.changed_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
    const parts = [sql`pc.branch_id = ANY(${ctx.scope.branchIds}::uuid[])`, sql`${AT}::date >= ${range.fromDay}::date AND ${AT}::date <= ${range.toDay}::date`];
    if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(sql`pc.product_name`, ctx.q.q)} OR ${trMatch(sql`pc.product_code`, ctx.q.q)} OR ${trMatch(sql`pc.changed_by_name`, ctx.q.q)})`);
    if (ctx.q.category) parts.push(sql`COALESCE(pc.category, 'Kategorisiz') = ${ctx.q.category}`);
    const W = and(parts);
    const J = sql`FROM sale_price_changes pc JOIN branches br ON br.id = pc.branch_id JOIN businesses b ON b.id = pc.business_id`;
    // Adisyonda değişen fiyatın kaydı kalemin kimliğini taşır; kalem başka adisyona geçtiyse bugünkü fişi açılır.
    const SALE_OF = sql`SELECT s.id::text AS sale_id, ${RECEIPT} AS receipt FROM pos_ticket_lines l
      JOIN sales s ON s.account_id = pc.account_id AND s.source_id = pc.source_id AND s.external_id = l.ticket_id::text
      WHERE l.account_id = pc.account_id AND l.id = CASE WHEN pc.external_id ~ '^pos-line:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:' THEN substr(pc.external_id, 10, 36)::uuid END`;
    const [rows, [t]] = await Promise.all([
      // POS-4b: değişiklikten önceki ve sonraki 7 günde o ürünün (aynı şube, ürün kodu/adı anahtarı) satış adedi.
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT ${stamp(AT)} AS at, br.name AS branch, fis.sale_id, fis.receipt, pc.product_name, pc.product_code, pc.category, pc.old_price, pc.new_price, pc.reason, pc.changed_by_name,
          (pc.changed_at + interval '7 days' > now()) AS partial,
          COALESCE((SELECT SUM(CASE WHEN s.type = 'RETURN' THEN -si.quantity ELSE si.quantity END) FROM sale_items si JOIN sales s ON s.id = si.sale_id
            WHERE s.branch_id = pc.branch_id AND s.status = 'COMPLETED' AND ${PC_ITEM}
              AND s.sold_at >= pc.changed_at - interval '7 days' AND s.sold_at < pc.changed_at), 0)::float8 AS qty_before,
          COALESCE((SELECT SUM(CASE WHEN s.type = 'RETURN' THEN -si.quantity ELSE si.quantity END) FROM sale_items si JOIN sales s ON s.id = si.sale_id
            WHERE s.branch_id = pc.branch_id AND s.status = 'COMPLETED' AND ${PC_ITEM}
              AND s.sold_at >= pc.changed_at AND s.sold_at < pc.changed_at + interval '7 days'), 0)::float8 AS qty_after
        ${J} LEFT JOIN LATERAL (${SALE_OF}) fis ON true WHERE ${W} ORDER BY pc.changed_at DESC, pc.id ${this.page(ctx)}`),
      ctx.tx.$queryRaw<Row[]>(sql`
        SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE pc.new_price > pc.old_price)::int AS up, COUNT(*) FILTER (WHERE pc.new_price < pc.old_price)::int AS down, COUNT(DISTINCT pc.product_key)::int AS products
        ${J} WHERE ${W}`),
    ]);
    return {
      range,
      count: num(t.n),
      columns: [c('at', 'Zaman'), c('branch', 'Şube'), c('receipt', 'Fiş no'), c('name', 'Ürün'), c('code', 'Kod'), c('category', 'Kategori'), c('oldPrice', 'Eski fiyat', 'money'), c('newPrice', 'Yeni fiyat', 'money'), c('diff', 'Fark', 'money'), c('change', 'Değişim', 'percent'), c('reason', 'Sebep'), c('changedBy', 'Değiştiren'),
        // POS-4b: fiyat değişikliğinin 7 günlük adet etkisi.
        c('qtyBefore7', 'Önceki 7 gün adet', 'number'), c('qtyAfter7', 'Sonraki 7 gün adet', 'number'), c('qtyChangePercent', 'Adet değişimi', 'percent')],
      rows: rows.map((r) => ({
        at: r.at, branch: r.branch, receipt: r.receipt ?? null, name: r.product_name, code: r.product_code, category: r.category, oldPrice: num(r.old_price), newPrice: num(r.new_price), diff: num(r.new_price) - num(r.old_price),
        change: change(num(r.new_price), num(r.old_price)), reason: r.reason, changedBy: r.changed_by_name,
        qtyBefore7: qty(r.qty_before), qtyAfter7: qty(r.qty_after), qtyChangePercent: change(num(r.qty_after), num(r.qty_before)), partial: !!r.partial, _saleId: r.sale_id ?? null,
      })),
      cards: [
        { key: 'count', label: 'Değişiklik', value: num(t.n), kind: 'number' },
        { key: 'products', label: 'Ürün', value: num(t.products), kind: 'number' },
        { key: 'up', label: 'Zam', value: num(t.up), kind: 'number' },
        { key: 'down', label: 'İndirim', value: num(t.down), kind: 'number' },
      ],
      notes: [
        'Fiyat değişiklikleri, kasa bu olayları gönderiyorsa görünür (gönderim ucu ya da çekme bağlantısı). Dosya içe aktarmada bu bilgi yoktur.',
        'Adet etkisi: aynı şubede o ürünün (ürün kodu, yoksa adı) değişiklikten önceki ve sonraki 7 gündeki satış adedi. Sonraki 7 gün dolmadıysa satır "kısmi" işaretlidir.',
      ],
    };
  }

  // ---- indirimler ve ikramlar ----

  private async discounts(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx, 365);
    const unit = moneyUnit(ctx.money.currency);
    const by = ['name', 'reason', 'staff'].includes(ctx.q.groupBy ?? '') ? ctx.q.groupBy! : 'name';
    const key = discountKey(by);
    const W = and([this.ids(ctx.scope), this.days(range), DONE, sql`s.discount_total > 0`, ...this.saleFilters(ctx.q)]);
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${key} AS label, COUNT(*)::int AS n,
        SUM(COALESCE((SELECT GREATEST(1, (CASE WHEN t.discount_type IS NULL THEN 0 ELSE 1 + jsonb_array_length(t.extra_discounts) END) + (t.promo_discount>0)::int +
          (SELECT COUNT(*) FROM pos_ticket_lines l WHERE l.ticket_id=t.id AND l.account_id=t.account_id
            AND l.removed_at IS NULL AND l.discount_type IS NOT NULL))
          FROM pos_tickets t WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id LIMIT 1),
          CASE WHEN s.discount_name IS NOT NULL THEN 1 ELSE GREATEST(1, (SELECT COUNT(*) FROM sale_items i
            WHERE i.account_id=s.account_id AND i.sale_id=s.id AND i.discount_total>0)) END))::int AS applications,
        COALESCE(SUM(${signed(sql`s.discount_total`)}), 0)::float8 AS discount, COALESCE(SUM(${signed(sql`s.total + s.discount_total`)}), 0)::float8 AS before
      ${FROM} WHERE ${W} GROUP BY 1 ORDER BY discount DESC LIMIT ${MAX_ROWS}`);
    // Kartın sayısı seçilen kırılımdan ve satır sınırından bağımsız olmalı.
    const [reasons] = raw.length ? await ctx.tx.$queryRaw<{ n: number }[]>(sql`
      SELECT COUNT(DISTINCT ${discountKey('reason')})::int AS n ${FROM}
      WHERE s.account_id=${ctx.accountId}::uuid AND ${W}`) : [{ n: 0 }];
    // Elle girilen indirim (adı olmayan) her kırılımda ayrı izlenir; tanımlı indirimlerle karışmaz.
    const MANUAL = sql`(${discountKey('name')} = 'Manuel İndirim')`;
    const kinds = raw.length ? await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${MANUAL} AS manual, COUNT(*)::int AS n, COALESCE(SUM(${signed(sql`s.discount_total`)}), 0)::float8 AS discount
      ${FROM} WHERE ${W} GROUP BY 1`) : [];
    const manual = kinds.find((k) => k.manual === true);
    const defined = kinds.find((k) => k.manual === false);
    const total = raw.reduce((a, r) => a + num(r.discount), 0);
    const before = raw.reduce((a, r) => a + num(r.before), 0);
    // u-rapor-satis (45): personel başına indirim eşiği (oran ya da dönem tutarı); sunucu işaretler.
    const limits = await loadThresholds(ctx.tx, ctx.accountId);
    const hasLimit = limits.discountStaffRateBp !== null || limits.discountStaffAmount !== null;
    const perStaff = hasLimit
      ? by === 'staff' ? raw : await ctx.tx.$queryRaw<Row[]>(sql`
          SELECT ${discountKey('staff')} AS label, COUNT(*)::int AS n, COALESCE(SUM(${signed(sql`s.discount_total`)}), 0)::float8 AS discount, COALESCE(SUM(${signed(sql`s.total + s.discount_total`)}), 0)::float8 AS before
          ${FROM} WHERE ${W} GROUP BY 1 ORDER BY discount DESC LIMIT ${MAX_ROWS}`)
      : [];
    const over = perStaff
      .map((r) => ({ label: String(r.label), receipts: num(r.n), discount: num(r.discount), before: num(r.before), rate: pct(num(r.discount), num(r.before)), alert: discountAlert(limits, num(r.discount), num(r.before), unit) }))
      .filter((r) => r.alert);
    const alertOf = new Map(over.map((r) => [r.label, r.alert]));
    const rows = raw.map((r) => ({ label: by === 'name' && r.label === 'Manuel İndirim' ? 'Elle indirim (adsız)' : r.label, applications: num(r.applications), _link: { slug: 'items', params: { discountGroup: by, discountLabel: String(r.label) } }, receipts: num(r.n), discount: num(r.discount), before: num(r.before), rate: pct(num(r.discount), num(r.before)), share: pct(num(r.discount), total), avg: num(r.n) ? Math.round(num(r.discount) / num(r.n)) : 0,
      ...(by === 'staff' && hasLimit ? { alert: alertOf.get(String(r.label)) ?? null } : {}) }));
    const pctText = (bp: number) => `%${(bp / 100).toLocaleString('tr-TR')}`;
    const limitText = [limits.discountStaffRateBp !== null ? `oran ${pctText(limits.discountStaffRateBp)}` : '', limits.discountStaffAmount !== null ? `tutar ${(limits.discountStaffAmount / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` : ''].filter(Boolean).join(', ');
    return {
      range,
      columns: [c('label', { name: 'İndirim adı', reason: 'Sebep', staff: 'Garson' }[by]!), c('receipts', 'Fiş', 'number'), c('discount', 'İndirim', 'money'), c('applications', 'Uygulama', 'number'), c('before', 'İndirim öncesi tutar', 'money'), c('rate', 'İndirim oranı', 'percent'), c('avg', 'Fiş başı indirim', 'money'), c('share', 'Pay', 'percent'),
        ...(by === 'staff' && hasLimit ? [c('alert', 'Eşik uyarısı')] : [])],
      rows,
      totals: { receipts: rows.reduce((a, r) => a + r.receipts, 0), discount: total, before, rate: pct(total, before), share: total ? 100 : 0 },
      cards: [
        { key: 'discount', label: 'Toplam indirim', value: total, kind: 'money' },
        { key: 'reasons', label: 'Sebep sayısı', value: reasons.n, kind: 'number', hint: 'Sebebi girilmeyenler tek grup sayılır' },
        { key: 'applications', label: 'Uygulama sayısı', value: rows.reduce((a,r) => a+r.applications, 0), kind: 'number' },
        { key: 'receipts', label: 'İndirimli fiş', value: rows.reduce((a, r) => a + r.receipts, 0), kind: 'number' },
        { key: 'rate', label: 'Ortalama oran', value: pct(total, before), kind: 'percent' },
        { key: 'manual', label: 'Elle indirim', value: num(manual?.discount), kind: 'money', hint: `${num(manual?.n)} fiş · toplamın %${pct(num(manual?.discount), total)} kadarı` },
        { key: 'overLimit', label: 'Eşiği aşan personel', value: hasLimit ? over.length : null, kind: hasLimit ? 'number' : 'text', hint: hasLimit ? `Eşik: ${limitText}` : 'Eşik tanımlı değil (Satış raporu eşikleri)' },
      ],
      sections: [...(hasLimit ? [{
        title: 'Eşiği aşan personel',
        columns: [c('label', 'Garson'), c('receipts', 'Fiş', 'number'), c('discount', 'İndirim', 'money'), c('rate', 'İndirim oranı', 'percent'), c('alert', 'Neden')],
        rows: over,
      }] : []), {
        title: 'Elle ve tanımlı indirim',
        columns: [c('label', 'Tür'), c('receipts', 'Fiş', 'number'), c('discount', 'İndirim', 'money'), c('share', 'Pay', 'percent')],
        rows: [
          { label: 'Tanımlı indirim (adı olan)', receipts: num(defined?.n), discount: num(defined?.discount), share: pct(num(defined?.discount), total) },
          { label: 'Elle indirim (adsız)', receipts: num(manual?.n), discount: num(manual?.discount), share: pct(num(manual?.discount), total), _link: { slug: 'items', params: { discountGroup: 'name', discountLabel: 'Manuel İndirim' } } },
        ],
      }],
      chart: { labels: rows.slice(0, 10).map((r) => String(r.label)), series: [{ name: 'İndirim', values: rows.slice(0, 10).map((r) => r.discount) }], kind: 'money' },
      notes: ['Elle indirim: kasada adı seçilmeden tutar ya da yüzde olarak girilen indirim. Garsona ve sebebe göre kırılımlarda da yukarıdaki ayrım geçerlidir.'],
    };
  }

  private async treats(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const by = ['product', 'staff', 'day'].includes(ctx.q.groupBy ?? '') ? ctx.q.groupBy! : 'product';
    const key = by === 'product' ? sql`i.name` : by === 'staff' ? ITEM_STAFF : sql`to_char(s.business_date, 'YYYY-MM-DD')`;
    const W = and([this.ids(ctx.scope), this.days(range), DONE, TREATED, ...this.itemFilters(ctx.q)]);
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${key} AS label, COALESCE(SUM(${TREATED_QTY}), 0)::float8 AS quantity,
        COALESCE(SUM(${TREATED_VALUE}), 0)::float8 AS value,
        COUNT(*) FILTER (WHERE ${FREE_ITEM})::int AS free, COUNT(*) FILTER (WHERE i.treat_part > 0)::int AS partial, COUNT(DISTINCT s.id)::int AS receipts
      ${FROM} JOIN sale_items i ON i.sale_id = s.id WHERE ${W} GROUP BY 1`);
    const sorted = raw.map((r) => ({ label: String(r.label), quantity: num(r.quantity), value: num(r.value), receipts: num(r.receipts) }))
      .sort((a, b) => (by === 'day' ? b.label.localeCompare(a.label) : b.value - a.value)).slice(0, MAX_ROWS);
    const total = sorted.reduce((a, r) => a + r.value, 0);
    const state = await this.costState(ctx);
    const stockOn = state === 'OK' || state === 'MIXED_CURRENCY';
    // Yetkisi yetmeyen kişinin yanıtında maliyet alanları hiç bulunmaz.
    const hidden = state === 'NO_PERMISSION';
    // Ürün satış raporunun `treatCost` sütunuyla aynı hesap.
    const found = state === 'OK' ? await this.costParts(ctx, key, and([this.ids(ctx.scope), this.days(range), DONE]), and([sql`(i.treat OR (${FREE_ITEM} AND i.quantity = 1))`, ...this.itemFilters(ctx.q)])) : null;
    const costs = productCosts(found?.parts ?? [], sorted.map((r) => r.label), false, found?.basis);
    const { method, byBranch } = costs.info;
    const foreign = costs.totals.reasons.includes('OTHER_CURRENCY');
    const rows = sorted.map((r) => {
      const x = costs.of(r.label);
      return {
        label: r.label, quantity: qty(r.quantity), value: r.value, ...(hidden ? {} : { cost: x.cost, coverage: stockOn ? `${x.covered}/${x.lines}` : null }),
        receipts: r.receipts, share: pct(r.value, total),
        // s-rapor: maliyeti bilinmeyen ürün satırı reçete sayfasına bağlanır (ürün adıyla aranır).
        ...(stockOn && by === 'product' && x.covered < x.lines ? { _recipe: recipeLink(r.label) } : {}),
      };
    });
    const { covered: known, lines } = costs.totals;
    const { cost } = costs.totals;
    return {
      range,
      columns: [c('label', { product: 'Ürün', staff: 'Garson', day: 'İş günü' }[by]!), c('quantity', 'Adet', 'number'), c('value', 'Liste değeri', 'money'),
        ...(stockOn ? [c('cost', 'Reçete maliyeti', 'money'), c('coverage', 'Maliyeti bilinen kalem')] : []), c('receipts', 'Fiş', 'number'), c('share', 'Pay', 'percent')],
      rows,
      totals: { quantity: qty(rows.reduce((a, r) => a + r.quantity, 0)), value: total, ...(stockOn ? { cost, coverage: `${known}/${lines}` } : {}), share: total ? 100 : 0 },
      cards: [
        { key: 'value', label: 'İkram değeri', value: total, kind: 'money', hint: 'Liste fiyatıyla; müşteriden alınmadı' },
        ...(stockOn ? [
          { key: 'cost', label: 'Reçete maliyeti', value: costs.totals.cost, kind: 'money' as const, hint: foreign ? 'Alış maliyeti başka para biriminde' : known < lines ? 'Yalnız maliyeti bilinen kalemler; gerçek maliyet daha yüksek' : 'Bütün kalemlerin maliyeti biliniyor' },
          { key: 'coverage', label: 'Maliyet kapsaması', value: `${known}/${lines} kalem`, kind: 'text' as const, hint: `%${pct(known, lines)} kalemin maliyeti biliniyor` },
        ] : []),
        { key: 'quantity', label: 'İkram adedi', value: qty(rows.reduce((a, r) => a + r.quantity, 0)), kind: 'number' },
      ],
      chart: { labels: rows.slice(0, 10).map((r) => r.label), series: [{ name: 'Liste değeri', values: rows.slice(0, 10).map((r) => r.value) }, ...(stockOn && known ? [{ name: 'Reçete maliyeti', values: rows.slice(0, 10).map((r) => r.cost ?? null) }] : [])], kind: 'money' },
      notes: [
        'İkram, müşteriden alınmayan üründür: ciroya katılmaz, liste fiyatıyla ayrı gösterilir.',
        ...(raw.some((r) => num(r.free)) ? ['Ücretsiz ürün kuponunda bedava verilen bir adet sayılır. Aynı satırda birden çok adet satıldıysa o adedin maliyeti hesaba katılmaz.'] : []),
        ...(raw.some((r) => num(r.partial)) ? [PARTIAL_TREAT_NOTE] : []),
        stockOn ? method === 'LAST' && byBranch === undefined
          ? 'Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler "maliyeti bilinen kalem" sayısına girmez.'
          : costs.info.text
          : hidden ? COST_PERMISSION_NOTE : 'Reçete maliyeti için stok modülü gerekir; açıldığında maliyet ve kapsama sütunları görünür.',
        ...(foreign ? [COST_CURRENCY_NOTE] : []),
      ],
    };
  }

  /** Raporda maliyet gösterilebilir mi: stok bölümü açık, kişi her şubede maliyeti görüyor, kapsam tek para biriminde. */
  private async costState(ctx: Ctx): Promise<CostState> {
    const { branches } = ctx.scope;
    if (!(await isModuleEnabled(ctx.tx, 'STOCK')) || branches.some((b) => ctx.access.moduleBlockedAt('STOCK', b.id))) return 'STOCK_OFF';
    if (!seesCost(ctx.access, branches)) return 'NO_PERMISSION';
    // Kayıtlı satışların birimi baştan denetlenir (409); burada satışı olmayan karışık kapsam kalır.
    if (ctx.money.currency === null && branches.length) return 'MIXED_CURRENCY';
    ctx.costShown = true;
    return 'OK';
  }

  /** Raporun satış kalemleri, satış günündeki birim maliyetleriyle (bkz. product-cost-data.ts). */
  private costParts(ctx: Ctx, label: Sql, sales: Sql, items: Sql, join?: Sql, productKey?: Sql) {
    const businesses = [...new Map(ctx.scope.branches.map((b) => [b.businessId, { id: b.businessId, currency: b.currency }])).values()];
    const { costMethod: method, costScope } = ctx.q;
    return loadCostParts(ctx.tx, { label, productKey, from: FROM, join, sales, items, revenue: signed(ITEM_REVENUE), base: ITEM_BASE, method, byBranch: costScope && costScope === 'BRANCH' }, businesses, ctx.money.currency);
  }

  // ---- t-rapor2: kanal payları (s-rapor: gerçekleşen hakediş) ----

  private async channels(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx, 366);
    const W = and([this.ids(ctx.scope), this.days(range), DONE, ...this.saleFilters(ctx.q)]);
    const EXTERNAL_MARKET = sql`lower(COALESCE(s.channel, '')) ~ '(yemeksepeti|getir|trendyol|migros|uber|glovo)'`;
    const CHANNEL_RATE = sql`LEFT JOIN LATERAL (
      -- Dış kasadan gelen pazaryeri satışı: şubenin o günkü kanal oranı.
      -- Oran geçmişi yoksa kanal ayarındaki eski tek oran geçerlidir (0: girilmedi).
      SELECT h.rate_bp FROM (
        SELECT c.platform, c.valid_from, c.rate_bp FROM pos_channel_commissions c WHERE c.account_id=s.account_id AND c.branch_id=s.branch_id
        UNION ALL
        SELECT p.platform, DATE '2000-01-01', NULLIF((ds.settings->'platforms'->p.platform->>'commissionBp')::int, 0)
        FROM pos_delivery_settings ds CROSS JOIN unnest(${COMMISSION_PLATFORMS}::text[]) AS p(platform)
        WHERE ds.account_id=s.account_id AND ds.branch_id=s.branch_id
          AND NOT EXISTS (SELECT 1 FROM pos_channel_commissions x WHERE x.account_id=s.account_id AND x.branch_id=s.branch_id AND x.platform=p.platform)
      ) h
      WHERE dv.dchannel IS NULL AND ${EXTERNAL_MARKET} AND h.valid_from <= s.business_date
        AND position(lower(h.platform) IN lower(s.channel)) > 0
      ORDER BY h.valid_from DESC LIMIT 1) cr ON true`;
    const MARKET = sql`(dv.platform IS NOT NULL OR COALESCE(dv.commission_bp, 0) > 0
      OR (dv.dchannel IS NULL AND ${EXTERNAL_MARKET}))`;
    // Kendi satış kanalı (kendi sipariş türü): işletmede oranı girilmişse kendi adıyla ayrılır, girilmemişse türünün satırında kalır.
    const rated = await ctx.tx.posChannelCommission.findMany({
      where: { platform: { startsWith: OWN_CHANNEL }, rateBp: { not: null }, validFrom: { lte: new Date(`${range.toDay}T00:00:00Z`) }, branch: { businessId: { in: [...new Set(ctx.scope.branches.map((b) => b.businessId))] } } },
      select: { platform: true, branch: { select: { businessId: true } } },
    });
    const ownKeys = [...new Set(rated.map((r) => `${r.branch.businessId}|${r.platform}`))];
    // Platformdan gelen sipariş kendi kanalında kalır.
    const OWN = ownKeys.length
      ? sql`(ot.type_name IS NOT NULL AND s.business_id::text || ${`|${OWN_CHANNEL}`}::text || ot.type_name = ANY(${ownKeys}::text[])
          AND dv.platform IS NULL AND (dv.dchannel IS NULL OR dv.dchannel <> ALL(${COMMISSION_PLATFORMS}::text[])))`
      : sql`FALSE`;
    const OWN_NAME = ownKeys.length ? sql`CASE WHEN ${OWN} THEN ot.type_name END` : sql`NULL::text`;
    const OWN_RATE = ownKeys.length ? sql`${OWN_TYPE} LEFT JOIN LATERAL (
      SELECT c.rate_bp FROM pos_channel_commissions c
      WHERE ${OWN} AND c.account_id = s.account_id AND c.branch_id = s.branch_id AND c.platform = ${OWN_CHANNEL}::text || ot.type_name
        -- İade, satıldığı günün oranıyla düşülür.
        AND c.valid_from <= COALESCE(CASE WHEN s.type = 'RETURN' THEN (SELECT o.business_date FROM sales o WHERE o.id = ot.sale_id AND o.account_id = s.account_id) END, s.business_date)
      ORDER BY c.valid_from DESC LIMIT 1) ow ON true` : sql``;
    const GROUP = sql`CASE WHEN ${OWN} THEN 'channel' WHEN ${IS_DELIVERY} THEN (CASE WHEN ${MARKET} THEN 'market' ELSE 'own' END)
      WHEN lower(COALESCE(s.channel, '')) ~ '(kiosk|qr|self)' THEN 'self'
      WHEN s.order_type = 'TAKEAWAY' THEN 'takeaway' ELSE 'hall' END`;
    const RATE = ownKeys.length ? sql`CASE WHEN ${OWN} THEN ow.rate_bp ELSE COALESCE(dv.commission_bp, cr.rate_bp) END` : sql`COALESCE(dv.commission_bp, cr.rate_bp)`;
    const COMMISSION = sql`ROUND(${SIGNED}::numeric * COALESCE(${RATE}, 0) / 10000)`;
    // isletme-48: oranı girilmemiş pazaryeri fişi; yüzde 0 sayılmaz, komisyon sonrası tutar boş kalır.
    const MISSING = sql`COUNT(*) FILTER (WHERE (${MARKET} OR ${OWN}) AND ${RATE} IS NULL)::int`;
    // Yıllık aralıkta fişler üç kez okunmasın: özet, grafik ve platformlar aynı satırlardan toplanır.
    const bucket = this.autoBucket(ctx, range);
    const bk = this.bucket(bucket);
    const raw = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${bk.key} AS k, ${GROUP} AS g, CASE WHEN ${IS_DELIVERY} THEN (CASE WHEN ${OWN} THEN ${OWN_NAME} ELSE ${PLATFORM} END) END AS label, ${OWN_NAME} AS own, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts,
        COALESCE(SUM(s.guest_count) FILTER (WHERE s.type = 'SALE'), 0)::int AS guests, COALESCE(SUM(${SIGNED}), 0)::float8 AS net, ${GROSS} AS gross, COALESCE(SUM(${COMMISSION}), 0)::float8 AS commission, ${MISSING} AS missing
      ${FROM} ${deliveries(ctx.scope, range)} ${CHANNEL_RATE} ${OWN_RATE} WHERE ${W} GROUP BY 1, 2, 3, 4`);
    const collect = (rows: Row[], keyOf: (r: Row) => string) => {
      const out = new Map<string, { receipts: number; guests: number; net: number; gross: number; commission: number; missing: number; market: boolean }>();
      for (const r of rows) {
        const k = keyOf(r);
        const cur = out.get(k) ?? { receipts: 0, guests: 0, net: 0, gross: 0, commission: 0, missing: 0, market: false };
        out.set(k, { receipts: cur.receipts + num(r.receipts), guests: cur.guests + num(r.guests), net: cur.net + num(r.net), gross: cur.gross + num(r.gross), commission: cur.commission + num(r.commission), missing: cur.missing + num(r.missing), market: cur.market || r.g === 'market' });
      }
      return out;
    };
    // Kendi kanalının anahtarı adını da taşır: her kanal ayrı satırdır.
    const groupOf = (r: Row) => (r.g === 'channel' ? `channel:${r.own}` : String(r.g));
    const groups = collect(raw, groupOf);
    const series = collect(raw, (r) => `${groupOf(r)}|${r.k}`);
    const platforms = [...collect(raw.filter((r) => r.label !== null && r.g !== 'channel'), (r) => String(r.label))].map(([label, r]) => ({ label, ...r })).sort((a, b) => b.net - a.net).slice(0, MAX_ROWS);
    // Teslimat ücreti satışta ayrı kalemdir; ciro satırlarının içindedir, burada KDV'siyle ayrıca gösterilir.
    // Ücret hiç alınmadıysa kalemler taranmaz.
    const charged = await ctx.tx.posDelivery.findFirst({ where: { branchId: { in: ctx.scope.branchIds }, deliveryFee: { gt: 0 } }, select: { id: true } });
    const feeRows = !charged ? [] : await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT ${PLATFORM} AS label, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts, SUM(${signed(ITEM_REVENUE)})::float8 AS fee, SUM(${signed(ITEM_REVENUE)} - ${ITEM_BASE})::float8 AS vat
      ${FROM} ${deliveries(ctx.scope, range)} JOIN sale_items i ON i.account_id = s.account_id AND i.sale_id = s.id AND i.product_key = ${FEE_KEY}
      WHERE ${W} GROUP BY 1 ORDER BY 3 DESC LIMIT ${MAX_ROWS}`);
    // s-rapor: elle girilen gerçek hakedişler. Yalnız dönemi rapor aralığının
    // tamamen içinde kalan kayıtlar sayılır; kısmen taşanlar notta belirtilir.
    const settlementRows = await ctx.tx.channelSettlement.findMany({
      where: { branchId: { in: ctx.scope.branchIds }, periodFrom: { lte: new Date(`${range.toDay}T00:00:00Z`) }, periodTo: { gte: new Date(`${range.fromDay}T00:00:00Z`) } },
      select: { platform: true, periodFrom: true, periodTo: true, payoutAmount: true, commissionAmount: true },
    });
    const settle = settlementSummary(settlementRows.map((r) => ({ platform: r.platform, from: r.periodFrom.toISOString().slice(0, 10), to: r.periodTo.toISOString().slice(0, 10), payout: r.payoutAmount, commission: r.commissionAmount })), range);
    const foreign = this.foreign(ctx);
    const LABEL: Record<string, string> = { hall: 'Salon (masada)', takeaway: 'Gel-al', self: 'Self servis (kiosk, QR)', market: 'Paket · pazaryeri', own: 'Paket · komisyonsuz' };
    const ownChannels = [...groups].filter(([g]) => g.startsWith('channel:')).sort((a, b) => b[1].net - a[1].net).map(([g]) => g);
    const order = ['hall', 'takeaway', 'self', 'market', 'own', ...ownChannels];
    /** Kendi kanalının paket siparişleri: paket toplamına ve asistanın paket yanıtına girer. */
    const ownDeliveries = collect(raw.filter((r) => r.g === 'channel' && r.label !== null), groupOf);
    const nameOf = (g: string) => LABEL[g] ?? g.slice('channel:'.length);
    const total = [...groups.values()].reduce((a, r) => a + r.net, 0);
    const get = (g: string) => groups.get(g);
    const rows = order.filter((g) => get(g)).map((g) => {
      const r = get(g)!;
      const net = num(r.net), receipts = num(r.receipts);
      // `group`: adı çevrilse de değişmeyen anahtar; asistan paket satırlarını buradan tanır.
      return { group: g in LABEL ? g : 'channel', label: g in LABEL ? labelText(LABEL[g]) : nameOf(g), receipts, guests: num(r.guests), net, share: pct(net, total), avg: average(r.gross, receipts), ...afterCommission(r) };
    });
    const missing = [...groups.values()].reduce((a, r) => a + r.missing, 0);
    const ownMissing = ownChannels.reduce((a, g) => a + num(get(g)?.missing), 0);
    const marketMissing = missing - ownMissing;
    const all = afterCommission({ net: total, commission: [...groups.values()].reduce((a, r) => a + r.commission, 0), missing });
    const delivery = num(get('market')?.net) + num(get('own')?.net) + [...ownDeliveries.values()].reduce((a, r) => a + r.net, 0);
    const keys = this.bucketKeys(bucket, range);
    const present = order.filter((g) => get(g));
    const unit = moneyUnit(ctx.money.currency);
    return {
      range,
      bucket,
      columns: [c('label', 'Kanal'), c('receipts', 'Fiş', 'number'), c('guests', 'Kişi', 'number'), c('net', 'Ciro', 'money'), c('share', 'Pay', 'percent'), c('avg', 'Ortalama hesap', 'money'), c('commission', 'Tahmini komisyon', 'money'), c('after', 'Komisyon sonrası', 'money')],
      rows,
      totals: { receipts: rows.reduce((a, r) => a + r.receipts, 0), guests: rows.reduce((a, r) => a + r.guests, 0), net: total, share: total ? 100 : 0, avg: average([...groups.values()].reduce((a, r) => a + r.gross, 0), rows.reduce((a, r) => a + r.receipts, 0)), ...all },
      cards: [
        { key: 'hall', label: 'Salon payı', value: pct(num(get('hall')?.net), total), kind: 'percent' },
        { key: 'takeaway', label: 'Gel-al payı', value: pct(num(get('takeaway')?.net), total), kind: 'percent' },
        { key: 'self', label: 'Self servis payı', value: pct(num(get('self')?.net), total), kind: 'percent' },
        { key: 'delivery', label: 'Paket payı', value: pct(delivery, total), kind: 'percent', hint: `${(delivery / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` },
        { key: 'market', label: 'Pazaryeri cirosu', value: num(get('market')?.net), kind: 'money', hint: marketMissing ? 'Komisyon oranı girilmedi' : `Tahmini komisyon ${(num(get('market')?.commission) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${unit}` },
        { key: 'own', label: 'Komisyonsuz paket', value: num(get('own')?.net), kind: 'money', hint: 'Telefon, kendi sitesi, kendi kuryesi' },
        ...(ownChannels.length ? [{ key: 'channel', label: 'Kendi kanallarınızın payı', value: pct(ownChannels.reduce((a, g) => a + num(get(g)?.net), 0), total), kind: 'percent' as const, ...(ownMissing ? { hint: 'Komisyon oranı girilmedi' } : {}) }] : []),
      ],
      sections: [{
        title: 'Paket platformları',
        columns: [
          c('label', 'Platform / kanal'), c('type', 'Tür'), c('receipts', 'Fiş', 'number'), c('net', 'Ciro', 'money'), c('commission', 'Tahmini komisyon', 'money'), c('after', 'Komisyon sonrası', 'money'),
          c('actualCommission', 'Gerçekleşen kesinti', 'money'), c('payout', 'Gerçekleşen hakediş', 'money'), c('diff', 'Fark (hakediş − tahmin)', 'money'),
        ],
        rows: [
          ...platforms.map((p) => {
            const st = settle.byPlatform.get(platformKey(String(p.label)));
            const { after, ...estimate } = afterCommission(p);
            return {
              label: p.label, type: p.market ? 'Pazaryeri' : 'Komisyonsuz', receipts: num(p.receipts), net: num(p.net), ...estimate, after,
              actualCommission: foreign ? null : (st?.commission ?? null), payout: st && !foreign ? st.payout : null, diff: st && !foreign && after !== null ? st.payout - after : null,
            };
          }),
          // Kendi kanalının bütün satışı; paket olan bölümü `delivery*` alanlarında.
          ...ownChannels.map((g) => {
            const p = get(g)!, st = settle.byPlatform.get(platformKey(nameOf(g))), d = ownDeliveries.get(g);
            const { after, ...estimate } = afterCommission(p), part = afterCommission(d ?? { net: 0, commission: 0, missing: 0 });
            return {
              label: nameOf(g), type: 'Kendi kanalı', receipts: p.receipts, net: p.net, ...estimate, after,
              actualCommission: foreign ? null : (st?.commission ?? null), payout: st && !foreign ? st.payout : null, diff: st && !foreign && after !== null ? st.payout - after : null,
              deliveryReceipts: d?.receipts ?? 0, deliveryNet: d?.net ?? 0, deliveryCommission: part.commission, deliveryAfter: part.after,
            };
          }),
          // Satışı olmayan ama hakedişi girilmiş platform da görünsün.
          ...[...settle.byPlatform.entries()]
            .filter(([k]) => !platforms.some((p) => platformKey(String(p.label)) === k) && !ownChannels.some((g) => platformKey(nameOf(g)) === k))
            .map(([, st]) => ({ label: st.label, type: 'Pazaryeri', receipts: 0, net: 0, commission: 0, after: 0, actualCommission: foreign ? null : st.commission, payout: foreign ? null : st.payout, diff: foreign ? null : st.payout })),
        ],
      }, ...(feeRows.length ? [{
        title: 'Teslimat ücreti',
        columns: [c('label', 'Platform / kanal'), c('receipts', 'Fiş', 'number'), c('fee', 'Teslimat ücreti (KDV dahil)', 'money'), c('vat', 'KDV', 'money')],
        rows: feeRows.map((r) => ({ label: String(r.label), receipts: num(r.receipts), fee: num(r.fee), vat: num(r.vat) })),
      }] : [])],
      chart: {
        labels: keys.map((k) => bk.label(k)),
        series: present.map((g) => ({ name: nameOf(g), values: keys.map((k) => num(series.get(`${g}|${k}`)?.net)) })),
        kind: 'money',
        stacked: true,
      },
      notes: [
        'Kanal sırası: paket siparişler (satış türü paket ya da teslimat kaydı olan), self servis (kanal adında kiosk/QR), gel-al, kalan her şey salon.',
        'Pazaryeri: platformdan gelen ya da komisyon oranı tanımlı paket siparişler. "Tahmini komisyon" teslimat ayarındaki orandan hesaplanır; "Gerçekleşen hakediş" platformun ödediği ve elle girilen tutardır, fark ikisinin uyuşmazlığını gösterir.',
        ...(ownChannels.length ? ['Komisyon oranı girilen kendi satış kanalınız ayrı satırdır; masada, gel-al ya da paket satılmış olsa da o satırlara katılmaz. Komisyonu, iadede de satış günündeki oranla hesaplanır. Kartlardaki paket payı bu kanalın paketlerini de sayar.'] : []),
        ...(ownMissing ? [`${ownMissing} fişte kendi satış kanalınızın komisyon oranı girilmemiş. Komisyon sonrası tutar hesaplanmadı; oranı paket sipariş ayarlarından daha eski bir başlangıç tarihiyle girin.`] : []),
        ...(marketMissing ? [`${marketMissing} pazaryeri fişinde komisyon oranı girilmemiş. Bu kanalların komisyonu ve komisyon sonrası tutarı hesaplanmadı; oranı paket sipariş ayarlarından başlangıç tarihiyle girin.`] : []),
        ...(foreign && settle.byPlatform.size ? [SETTLEMENT_CURRENCY_NOTE] : []),
        ...(settle.partial ? [`Dönemi rapor aralığını aşan ${settle.partial} hakediş kaydı karşılaştırmaya katılmadı; aralığı kaydın dönemini kapsayacak biçimde seçin.`] : []),
      ],
    };
  }

  // ---- S17: personel × kategori/ürün ----

  private async staffMatrix(ctx: Ctx): Promise<ReportResult> {
    const range = await this.range(ctx);
    const by = ctx.q.groupBy === 'product' ? 'product' : 'category';
    const measure = ctx.q.measure === 'quantity' ? 'quantity' : 'revenue';
    const key = by === 'product' ? sql`i.name` : sql`COALESCE(i.category, 'Kategorisiz')`;
    const value = measure === 'quantity' ? signed(ITEM_UNITS) : signed(ITEM_REVENUE);
    const W = and([this.ids(ctx.scope), this.days(range), DONE, ...this.itemFilters(ctx.q)]);
    const raw = await ctx.tx.$queryRaw<{ staff: string; d: string; v: number }[]>(sql`
      SELECT ${ITEM_STAFF} AS staff, ${key} AS d, COALESCE(SUM(${value}), 0)::float8 AS v ${FROM} JOIN sale_items i ON i.sale_id = s.id WHERE ${W} GROUP BY 1, 2`);
    const dimTotals = new Map<string, number>();
    for (const r of raw) dimTotals.set(r.d, (dimTotals.get(r.d) ?? 0) + num(r.v));
    const exporting = ctx.limit === EXPORT_ROWS;
    const ordered = [...dimTotals.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
    const shown = exporting ? ordered : ordered.slice(0, by === 'product' ? 15 : 12);
    const rest = ordered.length - shown.length;
    const round = (v: number) => (measure === 'quantity' ? qty(v) : Math.round(v));
    const kind: ColKind = measure === 'quantity' ? 'number' : 'money';
    const byStaff = new Map<string, Row>();
    for (const r of raw) {
      const row = byStaff.get(r.staff) ?? byStaff.set(r.staff, { staff: r.staff, total: 0, other: 0 }).get(r.staff)!;
      const i = shown.indexOf(r.d);
      if (i >= 0) row[`c_${i}`] = num(row[`c_${i}`]) + num(r.v);
      else row.other = num(row.other) + num(r.v);
      row.total = num(row.total) + num(r.v);
    }
    const rows = [...byStaff.values()]
      .map((r) => {
        const out: Row = { staff: r.staff, total: round(num(r.total)) };
        shown.forEach((_, i) => (out[`c_${i}`] = round(num(r[`c_${i}`]))));
        if (rest) out.other = round(num(r.other));
        for (const key of Object.keys(out)) if (key.startsWith('c_') || key === 'other') out[`share_${key}`] = pct(num(out[key]), num(out.total));
        return out;
      })
      .sort((a, b) => (a.staff === NO_STAFF ? 1 : b.staff === NO_STAFF ? -1 : num(b.total) - num(a.total)));
    const columns = [c('staff', 'Garson'), ...shown.map((d, i) => c(`c_${i}`, d, kind)), ...(rest ? [c('other', `Diğer (${rest})`, kind)] : []), c('total', 'Toplam', kind)];
    const totals = this.sum(rows, columns);
    for (const k of Object.keys(totals)) totals[k] = round(num(totals[k]));
    const named = rows.filter((r) => r.staff !== NO_STAFF);
    // u-rapor-satis (39–40): her hücrenin, o sütunda garson başına ortalamadan sapması (%).
    const outliers = staffDeviation(named, columns.slice(1).map((col) => col.key));
    return {
      range,
      sections: measure === 'revenue' ? [await this.receiptCheck(ctx,range,num(totals.total))] : [],
      columns,
      rows,
      totals,
      cards: [
        { key: 'total', label: measure === 'quantity' ? 'Toplam adet' : 'Toplam tutar', value: num(totals.total), kind },
        { key: 'staff', label: 'Garson', value: named.length, kind: 'number' },
        { key: 'top', label: 'En çok satan', value: named[0] ? String(named[0].staff) : null, kind: 'text' },
        { key: 'dims', label: by === 'product' ? 'Ürün' : 'Kategori', value: ordered.length, kind: 'number' },
        { key: 'outliers', label: 'Ortalamadan belirgin sapan hücre', value: outliers, kind: 'number', hint: `Sütun ortalamasından en az %${DEVIATION_MARK} fark` },
      ],
      chart: { labels: rows.slice(0, 12).map((r) => String(r.staff)), series: [{ name: measure === 'quantity' ? 'Adet' : 'Tutar', values: rows.slice(0, 12).map((r) => num(r.total)) }], kind },
      notes: [
        'Kalemi giren garson gelmişse o, gelmemişse fişin garsonu esas alınır.',
        `Hücre rengi: garsonun o sütundaki değeri, sütunun garson başına ortalamasından en az %${DEVIATION_MARK} yüksekse yeşil, düşükse kırmızı. "Garson bilgisi yok" satırı ortalamaya katılmaz.`,
        ...(rest ? [`En çok satan ${shown.length} ${by === 'product' ? 'ürün' : 'kategori'} ayrı sütundadır; kalanı "Diğer" sütununda toplanır. Tamamı için dışa aktarın.`] : []),
      ],
    };
  }
}

/**
 * u-rapor-satis (37): ortalama hesap hangi fişlerle hesaplandı. İşletme
 * ayarı (Ödeme › "Cari ödemeler ve ikramlar ortalamaya katılmasın") kaç
 * işletmede açıksa ona göre tek cümle.
 */
/**
 * Kapatma turu (37): "Cari ödemeler ve ikramlar ortalamaya katılmasın" açıkken
 * ortalamadan düşen fişler (yukarıdaki sorgu: `p.method = 'ACCOUNT'` ödemesi olan
 * ve toplamı 0 olan fişler).
 */
export const AVERAGE_EXCLUDED = ['Cariye yazılan (veresiye) ödemesi olan fişler', 'Tamamı ikram (0 TL) fişler'] as const;

export function averageBasis(excluded: number, total: number): string {
  if (!excluded) return 'Ortalama hesap: bütün tamamlanmış satış fişleri';
  const text = 'cariye yazılan ve tamamı ikram fişler hariç (işletme ayarı)';
  return excluded === total ? `Ortalama hesap: ${text}` : `Ortalama hesap: ${total} işletmenin ${excluded} tanesinde ${text}; diğerlerinde bütün fişler`;
}

/** Personel matrisinde renk eşiği: sütun ortalamasından en az bu kadar yüzde sapma. */
export const DEVIATION_MARK = 25;

/**
 * u-rapor-satis (39–40): her sütunda garson başına ortalama alınır; her
 * hücreye ortalamadan sapması (%) `dev_<sütun>` olarak yazılır. Dönen: eşiği
 * aşan hücre sayısı. Tek garson varsa kıyas yapılmaz.
 */
export function staffDeviation(rows: Row[], keys: string[]): number {
  if (rows.length < 2) return 0;
  let marked = 0;
  for (const key of keys) {
    const mean = rows.reduce((a, r) => a + num(r[key]), 0) / rows.length;
    if (!mean) continue;
    for (const r of rows) {
      const dev = Math.round(((num(r[key]) - mean) / Math.abs(mean)) * 1000) / 10;
      r[`dev_${key}`] = dev;
      if (Math.abs(dev) >= DEVIATION_MARK) marked += 1;
    }
  }
  return marked;
}

/** Platform adını eşleştirme anahtarına çevirir (büyük/küçük harf, boşluk farkı yok). */
export const platformKey = (label: string) => label.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');

/**
 * Elle girilen hakedişleri platform başına toplar. Yalnız dönemi rapor
 * aralığının tamamen içinde kalan kayıtlar sayılır; taşanlar `partial`.
 * Kesinti tutarı kayıtlardan biri boşsa bilinmiyor (null) sayılır.
 */
export function settlementSummary(rows: { platform: string; from: string; to: string; payout: number; commission: number | null }[], range: { fromDay: string; toDay: string }) {
  const byPlatform = new Map<string, { label: string; payout: number; commission: number | null; count: number }>();
  let partial = 0;
  for (const r of rows) {
    if (r.from < range.fromDay || r.to > range.toDay) {
      partial += 1;
      continue;
    }
    const k = platformKey(r.platform);
    const cur = byPlatform.get(k) ?? { label: r.platform.trim(), payout: 0, commission: 0 as number | null, count: 0 };
    cur.payout += r.payout;
    cur.commission = cur.commission === null || r.commission === null ? null : cur.commission + r.commission;
    cur.count += 1;
    byPlatform.set(k, cur);
  }
  return { byPlatform, partial };
}
