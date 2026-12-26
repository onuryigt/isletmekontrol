/**
 * Tam katalog dışa aktarımı (xlsx/csv).
 *
 * "Ürünler" sayfası her ürün için üst/alt kategori (alt kategori çok
 * seviyede "Alt > Alt2" yolu), ad, kod, asıl ve ek
 * barkodlar, birim, fiyat, KDV, tür, satış durumu, satış ekranında
 * görünürlük, arşiv durumu, seçim grupları, şube fiyatları ve kanal (ör.
 * paket) fiyatlarını yazar. Başlıkları "Yeni ürünleri içe al" tanır: dosya
 * başka bir işletmeye taşınabilir. xlsx'te ayrıca "Kategoriler" ve "Seçim
 * grupları" sayfaları olur; csv yalnız ürünleri taşır.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BARCODE_ORDER } from '../db/barcodes';
import { PrismaService } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx } from '../timesheet/xlsx';
import { CatalogExportQueryDto } from './catalog-import.dto';
import { I18N_LANGS, i18nOf } from './catalog-extras';
import { byItem } from './catalog-rows';
import { applyDuePrices } from './price-schedule';
import { allergenName } from './allergens';
import { ancestors, flattenTree } from './menu-tree';

const PERM = 'POS_MANAGE';

const CHANNEL_LABEL: Record<string, string> = { DELIVERY: 'paket', TAKEAWAY: 'gel al', DINE_IN: 'salon' };
const yesNo = (v: boolean) => (v ? 'Evet' : 'Hayır');
const unitText = (u: string) => (u === 'KG' ? 'kg' : u === 'LODGING' ? 'gece' : 'adet');
/** menu2: dosyada alt kategori yolu ayracı (içe aktarma "›" ve ">" ikisini de okur). */
const EXPORT_SEPARATOR = ' > ';
/** Yalnız metin yazılmış diller sütun olur: "Ürün (de)". Çevirisi olmayan işletmenin dosyası değişmez. */
function langColumns<T>(title: string, rows: readonly T[], of: (row: T) => unknown) {
  const filled = new Set(rows.flatMap((r) => Object.keys(i18nOf(of(r)))));
  return I18N_LANGS.filter((l) => filled.has(l)).map((l) => ({ header: `${title} (${l})`, value: (r: T) => i18nOf(of(r))[l] ?? '' }));
}
const money = (k: number | null | undefined) => (k === null || k === undefined ? null : k / 100);

export function catalogFileBase(name: string) {
  const s = name
    .toLocaleLowerCase('tr')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `katalog-${s.slice(0, 40) || 'isletme'}`;
}

@Injectable()
export class PosCatalogExportService {
  constructor(private readonly db: PrismaService) {}

  exportCatalog(access: Access, q: CatalogExportQueryDto) {
    if (!access.coversBusiness(PERM, q.businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
    const withArchived = q.includeArchived === true;
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: q.businessId }, select: { name: true, archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await applyDuePrices(tx, access.accountId, q.businessId);
      const archived = withArchived ? {} : { archivedAt: null };
      const [cats, items, barcodes, groups, branches] = await Promise.all([
        tx.posMenuCategory.findMany({ where: { businessId: q.businessId, ...archived }, select: { id: true, name: true, parentId: true, sortOrder: true, showOnPos: true, archivedAt: true, showOnQr: true, showOnKiosk: true, courseNo: true, nameI18n: true } }),
        tx.posMenuItem.findMany({
          where: { businessId: q.businessId, ...archived },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        tx.posMenuItemBarcode.findMany({ where: { businessId: q.businessId }, orderBy: BARCODE_ORDER, select: { itemId: true, barcode: true } }),
        tx.posOptionGroup.findMany({
          where: { businessId: q.businessId, ...archived },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: { options: { where: withArchived ? {} : { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
        }),
        tx.branch.findMany({ where: { businessId: q.businessId, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } }),
      ]);
      const visible = branches.filter((b) => access.coversBranch(PERM, b));
      const [prices, groupLinks] = await Promise.all([
        tx.posMenuItemPrice.findMany({ where: { branchId: { in: visible.map((b) => b.id) } }, select: { itemId: true, branchId: true, price: true, available: true } }),
        tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { sortOrder: 'asc' }, select: { itemId: true, groupId: true } }),
      ]);
      const channelRows = visible.length
        ? await tx.posChannelPrice.findMany({ where: { branchId: { in: visible.map((b) => b.id) }, target: { startsWith: 'item:' } }, select: { branchId: true, channel: true, target: true, price: true } })
        : [];
      const channelPrice = new Map(channelRows.map((c) => [`${c.target.slice(5)}|${c.branchId}|${c.channel}`, c.price]));
      const channels = [...new Set(channelRows.map((c) => c.channel))].sort();

      const [pricesOf, barcodesOf, groupsOf] = [byItem(prices), byItem(barcodes), byItem(groupLinks)];
      const catOf = new Map(cats.map((c) => [c.id, c]));
      const groupName = new Map(groups.map((g) => [g.id, g.name]));
      // menu2: çok seviyeli ağaç. "Üst kategori" kök, "Alt kategori" kökün altındaki yol
      // ("Alt > Alt2"); iki seviyeli dosyalar eskisiyle aynı kalır, içe aktarma ikisini de okur.
      const flat = flattenTree(cats.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr')));
      const rank = new Map(flat.map((f, n) => [f.category.id, n]));
      const findPlace = (id: string | null) => {
        const c = id ? catOf.get(id) : undefined;
        if (!c) return { root: '', sub: '', order: [Number.MAX_SAFE_INTEGER, 0], visible: true };
        const chain = [...ancestors(cats, c.id), c];
        return { root: chain[0].name, sub: chain.slice(1).map((x) => x.name).join(EXPORT_SEPARATOR), order: [rank.get(c.id) ?? 0, 0], visible: chain.every((x) => x.showOnPos) };
      };
      // Yer kategori başına bir kez bulunur, ürün başına değil.
      const places = new Map<string | null, ReturnType<typeof findPlace>>();
      const place = (id: string | null) => {
        const known = places.get(id) ?? findPlace(id);
        places.set(id, known);
        return known;
      };
      const rows = items
        .map((i, idx) => ({ i, idx, p: place(i.menuCategoryId) }))
        .sort((x, y) => x.p.order[0] - y.p.order[0] || x.p.order[1] - y.p.order[1] || x.idx - y.idx);
      const allergenText = (codes: string[]) => codes.map(allergenName).join(', ');

      type Row = (typeof rows)[number];
      const columns: CsvColumn<Row>[] = [
        { header: 'Kimlik', value: (r) => r.i.id },
        { header: 'Üst kategori', value: (r) => r.p.root },
        { header: 'Alt kategori', value: (r) => r.p.sub },
        { header: 'Ürün', value: (r) => r.i.name },
        { header: 'Kod', value: (r) => r.i.code },
        { header: 'Barkod', value: (r) => r.i.barcode },
        { header: 'Ek barkodlar', value: (r) => barcodesOf(r.i.id).map((b) => b.barcode).join(', ') },
        { header: 'Birim', value: (r) => unitText(r.i.saleUnit) },
        { header: 'Fiyat (TL)', value: (r) => money(r.i.price) },
        { header: 'KDV (%)', value: (r) => r.i.taxRateBp / 100 },
        { header: 'Tür', value: (r) => (r.i.kind === 'SET' ? 'Menü' : 'Ürün') },
        { header: 'Satışta', value: (r) => yesNo(r.i.active) },
        { header: 'Satış ekranında görünür', value: (r) => yesNo(r.p.visible) },
        { header: 'Arşivde', value: (r) => yesNo(!!r.i.archivedAt) },
        { header: 'Seçim grupları', value: (r) => groupsOf(r.i.id).map((g) => groupName.get(g.groupId)).filter(Boolean).join(', ') },
        // menu2
        { header: 'Açıklama', value: (r) => r.i.description ?? '' },
        { header: 'Alerjenler', value: (r) => allergenText(r.i.allergens) },
        { header: 'Kalori (kcal)', value: (r) => r.i.calories },
        { header: 'Servis sırası', value: (r) => r.i.courseNo },
        { header: 'Favori', value: (r) => yesNo(r.i.favorite) },
      ];
      const FIXED = columns.length;
      for (const b of visible) {
        columns.push({ header: `${b.name} fiyatı (TL)`, value: (r) => money(pricesOf(r.i.id).find((p) => p.branchId === b.id)?.price) });
        columns.push({ header: `${b.name} satışta`, value: (r) => yesNo(pricesOf(r.i.id).find((p) => p.branchId === b.id)?.available ?? true) });
        for (const ch of channels) {
          columns.push({ header: `${b.name} ${CHANNEL_LABEL[ch] ?? ch.toLocaleLowerCase('tr')} fiyatı (TL)`, value: (r) => money(channelPrice.get(`${r.i.id}|${b.id}|${ch}`)) });
        }
      }

      columns.push(...langColumns<Row>('Ürün', rows, (r) => r.i.nameI18n), ...langColumns<Row>('Açıklama', rows, (r) => r.i.descriptionI18n));

      await audit(tx, access, { action: 'pos.price_list_exported', entityType: 'Business', entityId: q.businessId, meta: { kind: 'catalog', items: rows.length, format: q.format ?? 'xlsx', includeArchived: withArchived } });
      const base = catalogFileBase(business.name);
      if ((q.format ?? 'xlsx') === 'csv') return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows) as Buffer | string };

      const productCells = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as string | number | null))];
      const catRows = cats
        .map((c) => ({ c, p: place(c.id) }))
        .sort((x, y) => x.p.order[0] - y.p.order[0] || x.p.order[1] - y.p.order[1]);
      const openCount = new Map<string | null, number>();
      for (const i of items) if (!i.archivedAt) openCount.set(i.menuCategoryId, (openCount.get(i.menuCategoryId) ?? 0) + 1);
      const catLangs = langColumns('Kategori', cats, (c) => c.nameI18n);
      const catCells: (string | number | null)[][] = [
        ['Üst kategori', 'Alt kategori', 'Sıra', 'Satış ekranında', 'Arşivde', 'Ürün sayısı', 'Kimlik', 'Seviye', 'QR menüde', 'Kioskta', 'Servis sırası', ...catLangs.map((l) => l.header)],
        ...catRows.map(({ c, p }) => [p.root, p.sub, c.sortOrder, c.showOnPos ? 'Görünür' : 'Gizli', yesNo(!!c.archivedAt), openCount.get(c.id) ?? 0, c.id, ancestors(cats, c.id).length + 1, c.showOnQr ? 'Görünür' : 'Gizli', c.showOnKiosk ? 'Görünür' : 'Gizli', c.courseNo, ...catLangs.map((l) => l.value(c))]),
      ];
      const options = groups.flatMap((g) => g.options);
      const groupLangs = [...langColumns('Grup', groups, (g) => g.nameI18n), ...langColumns('Soru', groups, (g) => g.promptI18n)];
      const optionLangs = [...(options.some((o) => o.multiplierMilli) ? [{ header: 'Boy çarpanı', value: (o: (typeof options)[number]) => (o.multiplierMilli === null ? null : o.multiplierMilli / 1000) }] : []), ...langColumns('Seçenek', options, (o) => o.nameI18n)];
      const groupCells: (string | number | null)[][] = [['Grup', 'Soru', 'Tür', 'En az seçim', 'En çok seçim', 'Seçenek', 'Ek fiyat (TL)', 'Varsayılan', 'Satışta', 'Barkod', 'Arşivde', ...groupLangs.map((l) => l.header), ...optionLangs.map((l) => l.header)]];
      for (const g of groups) {
        const head = [g.name, g.prompt ?? '', g.kind === 'PORTION' ? 'Porsiyon' : 'Seçenek', g.minSelect, g.maxSelect ?? 'Sınırsız'];
        const texts = groupLangs.map((l) => l.value(g));
        if (!g.options.length) groupCells.push([...head, '', null, '', '', '', yesNo(!!g.archivedAt), ...texts]);
        for (const o of g.options) groupCells.push([...head, o.name, money(o.priceDelta), yesNo(o.isDefault), yesNo(o.active), o.barcode ?? '', yesNo(!!(g.archivedAt || o.archivedAt)), ...texts, ...optionLangs.map((l) => l.value(o))]);
      }
      const body = buildXlsx([
        { name: 'Ürünler', rows: productCells, widths: [38, 24, 24, 36, 10, 16, 24, 8, 12, 8, 8, 9, 12, 9, 30, 40, 30, 12, 12, 8, ...columns.slice(FIXED).map(() => 16)] },
        { name: 'Kategoriler', rows: catCells, widths: [28, 36, 8, 14, 9, 11, 38, 8, 11, 11, 12] },
        { name: 'Seçim grupları', rows: groupCells, widths: [28, 32, 11, 11, 11, 28, 12, 11, 9, 16, 9] },
      ]);
      return { filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: body as Buffer | string };
    }, { timeoutMs: 30_000 });
  }
}
