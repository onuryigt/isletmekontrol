/**
 * Dış asistanın (MCP) yazma araçları: tanımlar, girdi şemaları ve girdi
 * çözümleme. Saf modül; veritabanına dokunmaz.
 *
 * Kurallar:
 *  - Araçlar yalnız bağlantıda "yazma" açıkken, o araca izin verilmişse ve
 *    bağlantı sahibinin güncel yetkisi yetiyorsa listelenir.
 *  - Hiçbir araç kesinleşmiş kayıt üretmez: fatura ve tahsilat TASLAK olarak,
 *    vardiya TASLAK planına yazılır; cari kart açma ve güncelleme, fatura satırı
 *    eşlemesi, stok kartı ve stok maliyeti panelde onaylanana kadar yalnız ÖNERİ
 *    olarak bekler.
 *  - Tutarlar TL (ondalıklı) alınır, kuruşa çevrilir.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { isUUID, validate } from 'class-validator';

import type { Access } from '../access/access';
import { CreateInvoiceDto, CreatePartyDto, UpdatePartyDto } from '../finance/ledger.dto';
import { LineMatchPatchDto, SaveLineMatchDto } from '../finance/line-matches.dto';
import { LINE_MATCH_PERMS } from '../finance/line-matches';
import type { ModuleKey } from '../modules/modules';
import { MAX_BARCODES, type ProductType } from '../stock/stock';
import { MAX_RECIPE_LINES } from '../stock/stock-calc';
import { CreateCategoryDto, CreateProductDto } from '../stock/stock.dto';
import { OptionRecipeDto } from '../pos/options-extra.dto';
import { CostRecordDto, CreateRecipeDto, UpdateRecipeDto } from '../stock/stock2.dto';
import { CreateShiftDraftDto } from '../workforce/shift-drafts.dto';

export type WriteKind = 'INVOICE_DRAFT' | 'COLLECTION_DRAFT' | 'PARTY_CREATE' | 'PARTY_UPDATE' | 'SHIFT_DRAFT' | 'LINE_MATCH' | 'STOCK_ITEM' | 'STOCK_CATEGORY' | 'RECIPE' | 'LINE_MATCH_UPDATE' | 'LINE_MATCH_REMOVE' | 'STOCK_COST' | 'RECIPE_UPDATE' | 'OPTION_RECIPE';

export const WRITE_KIND_LABEL: Record<WriteKind, string> = {
  INVOICE_DRAFT: 'Fatura taslağı',
  COLLECTION_DRAFT: 'Tahsilat taslağı',
  PARTY_CREATE: 'Cari kart açma',
  PARTY_UPDATE: 'Cari kart güncelleme',
  SHIFT_DRAFT: 'Vardiya taslağı',
  LINE_MATCH: 'Fatura satırı eşlemesi',
  STOCK_ITEM: 'Stok kartı açma',
  STOCK_CATEGORY: 'Stok kategorisi açma',
  RECIPE: 'Reçete yazma',
  LINE_MATCH_UPDATE: 'Fatura satırı eşlemesi düzeltme',
  LINE_MATCH_REMOVE: 'Fatura satırı eşlemesi kaldırma',
  STOCK_COST: 'Stok maliyeti girme',
  RECIPE_UPDATE: 'Reçete düzeltme',
  OPTION_RECIPE: 'Seçenek malzemesi',
};

export type WriteStatus = 'PENDING' | 'APPLIED' | 'REJECTED' | 'UNDONE' | 'FAILED';

export const WRITE_STATUS_LABEL: Record<WriteStatus, string> = {
  PENDING: 'Onay bekliyor',
  APPLIED: 'Taslak yazıldı',
  REJECTED: 'Reddedildi',
  UNDONE: 'Geri alındı',
  FAILED: 'Yazılamadı',
};

/** Onay isteyen öneri uygulanınca taslak değil, kayıttır. */
export const writeStatusLabel = (status: WriteStatus, kind: string): string | undefined =>
  status === 'APPLIED' && WRITE_TOOLS.some((t) => t.kind === kind && t.needsApproval) ? 'Uygulandı' : WRITE_STATUS_LABEL[status];

/** Yazma araçlarının dayandığı izinler (biri yeterli). */
export const INVOICE_PERMS = ['INVOICE_CREATE'] as const;
export const PARTY_PERMS = ['INVOICE_CREATE', 'FINANCE_MANAGE'] as const;
export const SHIFT_PERMS = ['SHIFT_MANAGE'] as const;
export const STOCK_ITEM_PERMS = ['STOCK_MANAGE'] as const;
export const OPTION_RECIPE_PERMS = ['POS_MANAGE'] as const;

export interface WriteToolDef {
  name: string;
  title: string;
  description: string;
  /** Yazma türü; kimlik arama aracında null (salt okunur). */
  kind: WriteKind | null;
  /** Panelde onay bekler mi? */
  needsApproval: boolean;
  perms: readonly string[];
  /** İzinden ayrı olarak açık olması gereken modül. */
  module?: ModuleKey;
  inputSchema: Record<string, unknown>;
}

const uuid = { type: 'string', format: 'uuid' };
const day = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'YYYY-AA-GG' };
const text = (max: number, description?: string) => ({ type: 'string', maxLength: max, ...(description ? { description } : {}) });
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

const ingredientList = (minItems: number, description?: string) => ({
  type: 'array',
  minItems,
  maxItems: MAX_RECIPE_LINES,
  ...(description ? { description } : {}),
  items: obj({ urunId: uuid, miktar: { type: 'number', exclusiveMinimum: 0 }, birimId: uuid, fireYuzde: { type: 'number', minimum: 0, exclusiveMaximum: 100 } }, ['urunId', 'miktar', 'birimId']),
});

const partyFields = {
  isSupplier: { type: 'boolean' },
  isCustomer: { type: 'boolean' },
  contactName: text(80),
  phone: text(30),
  email: text(120),
  address: text(300),
  city: text(60),
  taxOffice: text(80),
  taxId: text(20, 'VKN (10 hane) ya da TCKN (11 hane)'),
  iban: text(40),
  paymentTermDays: { type: 'integer', minimum: 0, maximum: 365 },
  note: text(1000),
};

export const WRITE_TOOLS: WriteToolDef[] = [
  {
    name: 'kayit_ara',
    title: 'Şube, cari ya da personel kimliği bul',
    description: 'Yazma araçlarına verilecek kimlikleri bulur. tur: "sube" (şube ve işletme kimlikleri), "cari" (ad ya da vergi numarasıyla), "personel" (adla), "stok" (stok kartları), "birim", "stok_kategorisi", "eslenmemis_satir" (stok kartına bağlanmamış alış faturası satırları), "satis_urunu" (menüde ya da satışta görülen ürünler ve reçetesi olup olmadığı), "recete" (var olan reçeteler ve malzemeleri), "secenek" (satıştaki boy, çeşit ve ekstralar). "stok" ve sonrası isletmeId ister. Bağlantıya verilen izne göre bir kısmı açıktır. En çok 20 sonuç; yalnız yetkinizin gördüğü kayıtlar. Salt okunur.',
    kind: null,
    needsApproval: false,
    perms: [...new Set([...INVOICE_PERMS, ...PARTY_PERMS, ...SHIFT_PERMS, ...STOCK_ITEM_PERMS, ...OPTION_RECIPE_PERMS])],
    inputSchema: obj({ tur: { type: 'string', enum: ['sube', 'cari', 'personel', 'stok', 'birim', 'stok_kategorisi', 'eslenmemis_satir', 'satis_urunu', 'esleme', 'recete', 'secenek'] }, ara: text(60, 'Aranacak metin (isteğe bağlı)'), isletmeId: uuid }, ['tur']),
  },
  {
    name: 'fatura_taslagi_yaz',
    title: 'Fatura taslağı yaz',
    description:
      'Alış ya da satış faturasını TASLAK olarak kaydeder. Onaya gönderilmez, cari bakiyeyi ve stoğu etkilemez; panelde biri kontrol edip onaya gönderir. Tutarlar TL, KDV oranı yüzde.',
    kind: 'INVOICE_DRAFT',
    needsApproval: false,
    perms: INVOICE_PERMS,
    inputSchema: obj(
      {
        tur: { type: 'string', enum: ['alis', 'satis'] },
        subeId: uuid,
        cariId: { ...uuid, description: 'Cari kart kimliği (kayit_ara ile bulun)' },
        belgeNo: text(60),
        belgeTarihi: day,
        vadeTarihi: day,
        aciklama: text(500),
        satirlar: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: obj(
            {
              urun: text(160),
              miktar: { type: 'number', exclusiveMinimum: 0 },
              birim: text(20, 'ör. adet, kg, lt'),
              birimFiyat: { type: 'number', minimum: 0, description: 'TL, KDV hariç' },
              kdvOrani: { type: 'integer', minimum: 0, maximum: 100 },
            },
            ['urun', 'miktar', 'birim', 'birimFiyat', 'kdvOrani'],
          ),
        },
      },
      ['tur', 'subeId', 'belgeNo', 'belgeTarihi', 'satirlar'],
    ),
  },
  {
    name: 'tahsilat_taslagi_yaz',
    title: 'Tahsilat taslağı yaz',
    description: 'Müşteriden alınan ödemeyi TASLAK tahsilat olarak kaydeder. Onaylanana kadar cari bakiyeye ve kasaya yansımaz. Tutar TL.',
    kind: 'COLLECTION_DRAFT',
    needsApproval: false,
    perms: INVOICE_PERMS,
    inputSchema: obj(
      {
        subeId: uuid,
        cariId: uuid,
        tutar: { type: 'number', exclusiveMinimum: 0, description: 'TL' },
        tarih: day,
        odemeYontemi: { type: 'string', enum: ['nakit', 'kart', 'havale', 'diger'] },
        aciklama: text(500),
      },
      ['subeId', 'cariId', 'tutar', 'tarih', 'odemeYontemi'],
    ),
  },
  {
    name: 'cari_kart_oner',
    title: 'Yeni cari kart öner',
    description: 'Yeni tedarikçi ya da müşteri kartı ÖNERİR. Kart, panelde yetkili biri onaylayınca açılır.',
    kind: 'PARTY_CREATE',
    needsApproval: true,
    perms: PARTY_PERMS,
    inputSchema: obj({ isletmeId: uuid, ad: text(120), ...partyFields }, ['isletmeId', 'ad']),
  },
  {
    name: 'cari_kart_guncelleme_oner',
    title: 'Cari kart güncellemesi öner',
    description: 'Var olan cari kartta değişiklik ÖNERİR. Yalnız verilen alanlar değişir; panelde onaylanınca uygulanır ve geri alınabilir.',
    kind: 'PARTY_UPDATE',
    needsApproval: true,
    perms: PARTY_PERMS,
    inputSchema: obj({ cariId: uuid, ad: text(120), ...partyFields }, ['cariId']),
  },
  {
    name: 'vardiya_taslagi_yaz',
    title: 'Vardiya taslağı yaz',
    description: 'Taslak vardiya planına bir vardiya ekler. Personele duyurulmaz; yönetici planı onaylayınca yayımlanır. Saatler ISO 8601 (ör. 2027-03-02T09:00:00+03:00).',
    kind: 'SHIFT_DRAFT',
    needsApproval: false,
    perms: SHIFT_PERMS,
    inputSchema: obj({ subeId: uuid, personelId: uuid, baslangic: text(40), bitis: text(40), not: text(200) }, ['subeId', 'personelId', 'baslangic', 'bitis']),
  },
  {
    name: 'satir_eslemesi_oner',
    title: 'Fatura satırı eşlemesi öner',
    description:
      'Alış faturasındaki bir satır adını stok kartına bağlayan kuralı ÖNERİR. Kural panelde onaylanınca kurulur ve geri alınabilir. cariId verilmezse kural bütün tedarikçilere uygulanır. carpan: faturadaki bir birimde kaç stok birimi olduğu (ör. 25 kg\'lık çuval için 25).',
    kind: 'LINE_MATCH',
    needsApproval: true,
    perms: LINE_MATCH_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        isletmeId: uuid,
        satirAdi: text(160, 'Faturadaki satır adı, aynen'),
        cariId: { ...uuid, description: 'Tedarikçinin cari kart kimliği' },
        barkod: text(60),
        tedarikciKodu: text(60, 'Tedarikçinin satırdaki ürün kodu'),
        urunId: { ...uuid, description: 'Stok kartı kimliği (kayit_ara ile bulun)' },
        birimId: uuid,
        carpan: { type: 'number', exclusiveMinimum: 0, maximum: 100_000 },
      },
      ['isletmeId', 'satirAdi', 'urunId', 'birimId'],
    ),
  },
  {
    name: 'stok_kalemi_oner',
    title: 'Yeni stok kartı öner',
    description: 'Yeni stok kartı ÖNERİR; miktar ve maliyet yazmaz. Kart panelde onaylanınca açılır ve geri alınabilir. Önce kayit_ara ile aynı ürünün olmadığına bakın.',
    kind: 'STOCK_ITEM',
    needsApproval: true,
    perms: STOCK_ITEM_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        isletmeId: uuid,
        ad: text(120),
        kategoriId: uuid,
        birimId: { ...uuid, description: 'Stok birimi' },
        tur: { type: 'string', enum: ['hammadde', 'yari_mamul', 'mamul'] },
        kod: text(40, 'Verilmezse sıradaki kod yazılır'),
        barkodlar: { type: 'array', maxItems: MAX_BARCODES, items: text(80) },
        marka: text(80),
        kritikSeviye: { type: 'number', minimum: 0 },
        not: text(1000),
      },
      ['isletmeId', 'ad', 'kategoriId', 'birimId'],
    ),
  },
  {
    name: 'stok_kategorisi_oner',
    title: 'Yeni stok kategorisi öner',
    description: 'Yeni stok kategorisi ÖNERİR. Kategori panelde onaylanınca açılır ve boşsa geri alınabilir. Önce kayit_ara ile aynı kategorinin olmadığına bakın.',
    kind: 'STOCK_CATEGORY',
    needsApproval: true,
    perms: STOCK_ITEM_PERMS,
    module: 'STOCK',
    inputSchema: obj({ isletmeId: uuid, ad: text(80), ustKategoriId: { ...uuid, description: 'Altına açılacağı kategori (isteğe bağlı)' } }, ['isletmeId', 'ad']),
  },
  {
    name: 'recete_oner',
    title: 'Yeni reçete öner',
    description:
      'Reçetesi olmayan bir satış ürünü ya da yarı mamul için reçete ÖNERİR; var olan reçetenin üstüne yazmaz. urunAnahtari (kayit_ara tur: satis_urunu) ile yariMamulId alanlarından yalnız biri verilir. Miktarlar verim kadar ürün içindir. Reçete panelde onaylanınca kurulur, o andan sonra satış stoktan düşer; geri alınabilir.',
    kind: 'RECIPE',
    needsApproval: true,
    perms: STOCK_ITEM_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        isletmeId: uuid,
        urunAnahtari: text(220, 'Satış ürününün anahtarı, aynen'),
        yariMamulId: { ...uuid, description: 'Türü yarı mamul olan stok kartı' },
        verim: { type: 'number', exclusiveMinimum: 0, description: 'Bu malzemelerle kaç birim çıkar; verilmezse 1' },
        malzemeler: ingredientList(1),
        not: text(500),
      },
      ['isletmeId', 'malzemeler'],
    ),
  },
  {
    name: 'satir_eslemesi_guncelle_oner',
    title: 'Fatura satırı eşlemesini düzeltmeyi öner',
    description:
      'Var olan fatura satırı eşlemesinde değişiklik ÖNERİR. Yalnız verilen alanlar değişir, tedarikçi değişmez; panelde onaylanınca uygulanır ve geri alınabilir. urunId değişiyorsa birimId ve carpan da verilir. Kimliği kayit_ara (tur: esleme) ile bulun.',
    kind: 'LINE_MATCH_UPDATE',
    needsApproval: true,
    perms: LINE_MATCH_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        eslesmeId: { ...uuid, description: 'Eşleşme kimliği (kayit_ara tur: esleme)' },
        satirAdi: text(160, 'Faturadaki satır adı, aynen'),
        barkod: text(60),
        tedarikciKodu: text(60, 'Tedarikçinin satırdaki ürün kodu'),
        urunId: { ...uuid, description: 'Yeni stok kartı kimliği' },
        birimId: uuid,
        carpan: { type: 'number', exclusiveMinimum: 0, maximum: 100_000 },
      },
      ['eslesmeId'],
    ),
  },
  {
    name: 'satir_eslemesi_kaldir_oner',
    title: 'Fatura satırı eşlemesini kaldırmayı öner',
    description: 'Yanlış ya da gereksiz fatura satırı eşlemesinin arşive taşınmasını ÖNERİR. Önceki faturalar değişmez; panelde onaylanınca uygulanır ve geri alınabilir. Kimliği kayit_ara (tur: esleme) ile bulun.',
    kind: 'LINE_MATCH_REMOVE',
    needsApproval: true,
    perms: LINE_MATCH_PERMS,
    module: 'STOCK',
    inputSchema: obj({ eslesmeId: { ...uuid, description: 'Eşleşme kimliği (kayit_ara tur: esleme)' } }, ['eslesmeId']),
  },
  {
    name: 'stok_maliyeti_oner',
    title: 'Stok maliyeti girmeyi öner',
    description: 'Stok kartına yeni birim maliyet ÖNERİR; stok miktarını değiştirmez. Panelde onaylanınca maliyet geçmişine yazılır ve geri alınabilir. Kartta daha yeni maliyet varsa yalnız geçmişe yazılır. Tutar TL ve verilen birim içindir.',
    kind: 'STOCK_COST',
    needsApproval: true,
    perms: STOCK_ITEM_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        urunId: { ...uuid, description: 'Stok kartı kimliği (kayit_ara ile bulun)' },
        birimId: { ...uuid, description: 'Maliyetin birimi' },
        birimMaliyet: { type: 'number', exclusiveMinimum: 0, description: 'TL, KDV hariç' },
        gecerlilikTarihi: { ...day, description: 'YYYY-AA-GG; verilmezse bugün, gelecekte olamaz' },
        not: text(300),
      },
      ['urunId', 'birimId', 'birimMaliyet'],
    ),
  },
  {
    name: 'recete_guncelle_oner',
    title: 'Reçete düzeltmeyi öner',
    description:
      'Var olan reçetenin malzemelerini değiştirmeyi ÖNERİR. "malzemeler" reçetenin yeni tam listesidir: yazılmayan malzeme çıkar, yazılmayan fire oranı eski değerinde kalır. Seçenek malzemeleri, satış fiyatı ve ek maliyetler değişmez. Şimdiki malzemeleri kayit_ara (tur: recete) ile okuyun. Panelde onaylanınca uygulanır, geri alınabilir.',
    kind: 'RECIPE_UPDATE',
    needsApproval: true,
    perms: STOCK_ITEM_PERMS,
    module: 'STOCK',
    inputSchema: obj(
      {
        receteId: { ...uuid, description: 'Reçete kimliği (kayit_ara tur: recete)' },
        malzemeler: ingredientList(1, 'Yeni tam liste'),
        verim: { type: 'number', exclusiveMinimum: 0, description: 'Yalnız yarı mamulde; verilmezse değişmez' },
        not: text(500, 'Verilmezse değişmez'),
      },
      ['receteId', 'malzemeler'],
    ),
  },
  {
    name: 'secenek_recetesi_oner',
    title: 'Seçenek ya da ekstra malzemesi öner',
    description:
      'Satıştaki bir seçeneğin (boy, çeşit, ekstra) stoktan düşecek malzemelerini ÖNERİR. "malzemeler" seçeneğin yeni tam listesidir; boş liste malzemeleri kaldırır. Seçeneğin grubunu kullanan bütün ürünlerin reçetesine yazılır, ürünlerin ana malzemeleri değişmez. Panelde onaylanınca uygulanır, geri alınabilir.',
    kind: 'OPTION_RECIPE',
    needsApproval: true,
    perms: OPTION_RECIPE_PERMS,
    module: 'POS',
    inputSchema: obj({ secenekId: { ...uuid, description: 'Seçenek kimliği (kayit_ara tur: secenek)' }, malzemeler: ingredientList(0, 'Yeni tam liste') }, ['secenekId', 'malzemeler']),
  },
];

export const WRITE_TOOL_NAMES = new Set(WRITE_TOOLS.map((t) => t.name));

/** Bağlantıda tek tek izin verilebilen araçlar. Kimlik araması bunlardan biriyle birlikte gelir. */
export const GRANTABLE_WRITE_TOOLS = WRITE_TOOLS.filter((t) => t.kind !== null).map((t) => t.name);

/**
 * Araç seçimi gelmeden önce yazması açılmış bağlantının kullandığı araçlar. Liste
 * donmuştur: sonradan eklenen araç eski bağlantıya kendiliğinden açılmaz.
 */
export const CLASSIC_WRITE_TOOLS: readonly string[] = ['fatura_taslagi_yaz', 'tahsilat_taslagi_yaz', 'cari_kart_oner', 'cari_kart_guncelleme_oner', 'vardiya_taslagi_yaz'];

/** Bağlantının izinli yazma araçları (yazma açıkken geçerlidir). */
export const grantedWriteTools = (stored: string[]): string[] => (stored.length ? stored : [...CLASSIC_WRITE_TOOLS]);

export function writeTool(name: string): WriteToolDef | undefined {
  return WRITE_TOOLS.find((t) => t.name === name);
}

/** Kimlik aramasının türü ve onu gerektiren yazma araçları. */
const LOOKUPS: Record<string, readonly string[]> = {
  cari: ['fatura_taslagi_yaz', 'tahsilat_taslagi_yaz', 'cari_kart_oner', 'cari_kart_guncelleme_oner', 'satir_eslemesi_oner'],
  personel: ['vardiya_taslagi_yaz'],
  stok: ['satir_eslemesi_oner', 'stok_kalemi_oner', 'recete_oner', 'satir_eslemesi_guncelle_oner', 'stok_maliyeti_oner', 'recete_guncelle_oner', 'secenek_recetesi_oner'],
  birim: ['satir_eslemesi_oner', 'stok_kalemi_oner', 'recete_oner', 'satir_eslemesi_guncelle_oner', 'stok_maliyeti_oner', 'recete_guncelle_oner', 'secenek_recetesi_oner'],
  stok_kategorisi: ['stok_kalemi_oner', 'stok_kategorisi_oner'],
  eslenmemis_satir: ['satir_eslemesi_oner'],
  satis_urunu: ['recete_oner'],
  esleme: ['satir_eslemesi_guncelle_oner', 'satir_eslemesi_kaldir_oner'],
  recete: ['recete_guncelle_oner'],
  secenek: ['secenek_recetesi_oner'],
};

/** İşletmesi verilmeden aranamayan türler. */
export const BUSINESS_LOOKUPS = ['stok', 'birim', 'stok_kategorisi', 'eslenmemis_satir', 'satis_urunu', 'esleme', 'recete', 'secenek'];

/** İzinli araçlarla aranabilen türler: vardiya yazan bağlantı carileri listeleyemez. */
export function lookupKinds(granted: readonly string[]): string[] {
  return ['sube', ...Object.keys(LOOKUPS).filter((k) => LOOKUPS[k].some((name) => granted.includes(name)))];
}

/** Kişinin bu aracı kullanacak izni var mı? */
export function canUseWriteTool(t: WriteToolDef, has: (perm: string) => boolean): boolean {
  return t.perms.some((p) => has(p));
}

/** Verilen izin listesinden kişinin bugünkü yetkisiyle kullanabildiği yazma araçları. */
export function usableWriteTools(access: Access, granted: readonly string[] = GRANTABLE_WRITE_TOOLS): WriteToolDef[] {
  return WRITE_TOOLS.filter((t) => t.kind !== null && granted.includes(t.name) && (!t.module || access.moduleEnabled(t.module)) && canUseWriteTool(t, (p) => access.has(p)));
}

/** Kimlik araması, bağlantının arayabildiği türlerle. */
export function withLookupKinds(t: WriteToolDef, kinds: string[]): WriteToolDef {
  const schema = t.inputSchema as { properties: Record<string, unknown> };
  const { isletmeId, ...rest } = schema.properties;
  return { ...t, inputSchema: { ...schema, properties: { ...rest, tur: { type: 'string', enum: kinds }, ...(kinds.some((k) => BUSINESS_LOOKUPS.includes(k)) ? { isletmeId } : {}) } } };
}

/** Onay ekranında ve bağlantı ayarında gösterilen araç. */
export const writeToolView = (t: WriteToolDef) => ({ name: t.name, title: t.title, description: t.description, kind: t.kind, needsApproval: t.needsApproval });

export const writeToolRequired = () => new BadRequestException({ statusCode: 400, code: 'AI_WRITE_TOOL_REQUIRED', message: 'Yazma izni için en az bir araç seçin.' });

/** Tekrarsız, sabit sırada. */
export const chosenWriteTools = (names: readonly string[]): string[] => GRANTABLE_WRITE_TOOLS.filter((n) => names.includes(n));

/** Kişi kendi bağlantısına, kendisinin yapamadığı işlemin aracını veremez. */
export function assertOwnWriteTools(access: Access, names: readonly string[]) {
  const usable = usableWriteTools(access, names);
  if (usable.length === names.length) return;
  throw new ForbiddenException({ statusCode: 403, code: 'AI_WRITE_TOOL_DENIED', message: 'Seçtiğiniz yazma araçlarından birini kullanma yetkiniz yok.' });
}

/** Yeni bağlantının yazma izni. Araç listesi verildiyse o belirler; verilmediyse eski ekranın aç/kapa anahtarı. */
export function newWriteGrant(access: Access, input: { write?: boolean; writeTools?: string[] }): { writeEnabled: boolean; writeTools: string[] } {
  if (input.writeTools === undefined) return { writeEnabled: !!input.write, writeTools: [] };
  const writeTools = chosenWriteTools(input.writeTools);
  if (input.write && !writeTools.length) throw writeToolRequired();
  assertOwnWriteTools(access, writeTools);
  return { writeEnabled: writeTools.length > 0 && input.write !== false, writeTools };
}

// ---------------------------------------------------------------------------
// Girdi çözümleme
// ---------------------------------------------------------------------------

export class WriteInputError extends Error {}

type Args = Record<string, unknown>;

const str = (a: Args, k: string, required = false): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === '') {
    if (required) throw new WriteInputError(`"${k}" alanı gerekli.`);
    return undefined;
  }
  if (typeof v !== 'string') throw new WriteInputError(`"${k}" metin olmalı.`);
  // Veritabanı bu karakteri saklayamaz; yazma sırasında değil burada geri çevrilir.
  if (v.includes('\u0000')) throw new WriteInputError(`"${k}" geçersiz karakter içeriyor.`);
  return v.trim();
};

const id = (a: Args, k: string): string => {
  const v = str(a, k, true)!;
  if (!isUUID(v)) throw new WriteInputError(`"${k}" geçerli bir kimlik olmalı.`);
  return v;
};

const num = (a: Args, k: string, required = false): number | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === '') {
    if (required) throw new WriteInputError(`"${k}" alanı gerekli.`);
    return undefined;
  }
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new WriteInputError(`"${k}" sayı olmalı.`);
  return n;
};

/** TL → kuruş; en çok iki ondalık. */
export function toKurus(tl: number, field: string): number {
  if (!Number.isFinite(tl) || tl < 0) throw new WriteInputError(`"${field}" sıfır ya da artı bir tutar olmalı.`);
  const k = Math.round(tl * 100);
  if (Math.abs(k - tl * 100) > 1e-6 * Math.max(1, Math.abs(tl * 100))) throw new WriteInputError(`"${field}" en çok iki ondalık hane alır.`);
  return k;
}

const allowedKeys = (a: Args, t: WriteToolDef) => {
  const props = Object.keys(((t.inputSchema as { properties?: Args }).properties ?? {}) as Args);
  const extra = Object.keys(a).filter((k) => !props.includes(k));
  if (extra.length) throw new WriteInputError(`Tanınmayan alan: ${extra.join(', ')}.`);
};

export async function check<T extends object>(cls: new () => T, plain: Record<string, unknown>): Promise<T> {
  const inst = plainToInstance(cls, plain);
  const errors = await validate(inst, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) {
    const msgs = errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...(e.children ?? []).flatMap((c) => (c.children ?? []).flatMap((cc) => Object.values(cc.constraints ?? {})))]);
    throw new WriteInputError(`Girdi geçersiz: ${msgs.slice(0, 3).join(' ') || errors[0].property}`);
  }
  return inst;
}

const METHOD: Record<string, 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER'> = { nakit: 'CASH', kart: 'CARD', havale: 'BANK_TRANSFER', diger: 'OTHER' };

const STOCK_TYPE: Record<string, ProductType> = { hammadde: 'RAW', yari_mamul: 'SEMI', mamul: 'FINISHED' };

export const fmtTl = (k: number) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';

export interface ParsedWrite {
  kind: WriteKind;
  /** Servise giden gövde (kuruşa çevrilmiş). */
  payload: Record<string, unknown>;
  /** Günlükte görünen kısa özet (kişisel veri içermez). */
  summary: string;
  /** Güncellemede hedef kart. */
  targetId?: string;
}

function partyBody(a: Args) {
  const body: Record<string, unknown> = {};
  const map: Record<string, string> = { ad: 'name' };
  for (const k of ['ad', ...Object.keys(partyFields)]) {
    if (a[k] === undefined) continue;
    body[map[k] ?? k] = a[k];
  }
  return body;
}

/** Malzeme listesi: reçete ve seçenek araçlarında aynı biçimdedir. */
function ingredients(a: Args, min: number) {
  const rows = a.malzemeler;
  if (!Array.isArray(rows)) throw new WriteInputError('"malzemeler" bir liste olmalı.');
  if (rows.length < min) throw new WriteInputError('En az bir malzeme gerekli.');
  if (rows.length > MAX_RECIPE_LINES) throw new WriteInputError(`En çok ${MAX_RECIPE_LINES} malzeme yazılabilir.`);
  return rows.map((r, i) => {
    if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new WriteInputError(`${i + 1}. malzeme geçersiz.`);
    const row = r as Args;
    const extra = Object.keys(row).filter((k) => !['urunId', 'miktar', 'birimId', 'fireYuzde'].includes(k));
    if (extra.length) throw new WriteInputError(`${i + 1}. malzemede tanınmayan alan: ${extra.join(', ')}.`);
    const waste = num(row, 'fireYuzde');
    return { productId: str(row, 'urunId', true), quantity: num(row, 'miktar', true), unitId: str(row, 'birimId', true), ...(waste !== undefined ? { wastePercent: waste } : {}) };
  });
}

export async function parseWrite(t: WriteToolDef, raw: unknown): Promise<ParsedWrite> {
  if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) throw new WriteInputError('Araç argümanları bir nesne olmalı.');
  const a = (raw ?? {}) as Args;
  allowedKeys(a, t);
  switch (t.name) {
    case 'fatura_taslagi_yaz': {
      const tur = str(a, 'tur', true);
      if (tur !== 'alis' && tur !== 'satis') throw new WriteInputError('"tur" alis ya da satis olmalı.');
      const rows = a.satirlar;
      if (!Array.isArray(rows) || !rows.length) throw new WriteInputError('En az bir satır gerekli.');
      if (rows.length > 100) throw new WriteInputError('En çok 100 satır yazılabilir.');
      const lines = rows.map((r, i) => {
        if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new WriteInputError(`${i + 1}. satır geçersiz.`);
        const row = r as Args;
        const extra = Object.keys(row).filter((k) => !['urun', 'miktar', 'birim', 'birimFiyat', 'kdvOrani'].includes(k));
        if (extra.length) throw new WriteInputError(`${i + 1}. satırda tanınmayan alan: ${extra.join(', ')}.`);
        return {
          productName: str(row, 'urun', true),
          quantity: num(row, 'miktar', true),
          unit: str(row, 'birim', true),
          unitPrice: toKurus(num(row, 'birimFiyat', true)!, 'birimFiyat'),
          vatRate: num(row, 'kdvOrani', true),
        };
      });
      const payload: Record<string, unknown> = {
        branchId: str(a, 'subeId', true),
        kind: tur === 'alis' ? 'PURCHASE' : 'SALES',
        partyType: tur === 'alis' ? 'SUPPLIER' : 'CUSTOMER',
        partyId: str(a, 'cariId') ?? null,
        documentNo: str(a, 'belgeNo', true),
        documentDate: str(a, 'belgeTarihi', true),
        dueDate: str(a, 'vadeTarihi') ?? null,
        description: str(a, 'aciklama') ?? null,
        lines,
      };
      await check(CreateInvoiceDto, payload);
      const net = lines.reduce((s, l) => s + Math.round((l.quantity as number) * (l.unitPrice as number)), 0);
      return { kind: 'INVOICE_DRAFT', payload, summary: `${tur === 'alis' ? 'Alış' : 'Satış'} faturası taslağı, ${lines.length} satır, KDV hariç yaklaşık ${fmtTl(net)}` };
    }
    case 'tahsilat_taslagi_yaz': {
      const yontem = str(a, 'odemeYontemi', true)!;
      if (!METHOD[yontem]) throw new WriteInputError('"odemeYontemi" nakit, kart, havale ya da diger olmalı.');
      const amount = toKurus(num(a, 'tutar', true)!, 'tutar');
      if (amount < 1) throw new WriteInputError('"tutar" sıfırdan büyük olmalı.');
      const payload: Record<string, unknown> = {
        branchId: str(a, 'subeId', true),
        kind: 'COLLECTION',
        partyType: 'CUSTOMER',
        partyId: str(a, 'cariId', true),
        documentDate: str(a, 'tarih', true),
        amount,
        paymentMethod: METHOD[yontem],
        description: str(a, 'aciklama') ?? null,
      };
      await check(CreateInvoiceDto, payload);
      return { kind: 'COLLECTION_DRAFT', payload, summary: `Tahsilat taslağı, ${fmtTl(amount)}, ${yontem}` };
    }
    case 'cari_kart_oner': {
      const payload: Record<string, unknown> = { businessId: str(a, 'isletmeId', true), ...partyBody(a) };
      if (!payload.name) throw new WriteInputError('"ad" alanı gerekli.');
      await check(CreatePartyDto, payload);
      const role = [payload.isSupplier ? 'tedarikçi' : null, payload.isCustomer ? 'müşteri' : null].filter(Boolean).join(' ve ') || 'tedarikçi';
      return { kind: 'PARTY_CREATE', payload, summary: `Yeni cari kart önerisi (${role})` };
    }
    case 'cari_kart_guncelleme_oner': {
      const targetId = str(a, 'cariId', true)!;
      const payload = partyBody(a);
      if (!Object.keys(payload).length) throw new WriteInputError('Değiştirilecek en az bir alan verin.');
      await check(UpdatePartyDto, payload);
      return { kind: 'PARTY_UPDATE', payload, targetId, summary: `Cari kart güncelleme önerisi: ${Object.keys(payload).length} alan` };
    }
    case 'vardiya_taslagi_yaz': {
      const payload: Record<string, unknown> = {
        branchId: str(a, 'subeId', true),
        membershipId: str(a, 'personelId', true),
        startsAt: str(a, 'baslangic', true),
        endsAt: str(a, 'bitis', true),
        ...(str(a, 'not') ? { note: str(a, 'not') } : {}),
      };
      await check(CreateShiftDraftDto, payload);
      return { kind: 'SHIFT_DRAFT', payload, summary: 'Vardiya taslağı' };
    }
    case 'satir_eslemesi_oner': {
      const payload: Record<string, unknown> = {
        businessId: str(a, 'isletmeId', true),
        lineText: str(a, 'satirAdi', true),
        supplierPartyId: str(a, 'cariId') ?? null,
        barcode: str(a, 'barkod') ?? null,
        supplierCode: str(a, 'tedarikciKodu') ?? null,
        productId: str(a, 'urunId', true),
        unitId: str(a, 'birimId', true),
        multiplier: num(a, 'carpan') ?? 1,
      };
      await check(SaveLineMatchDto, payload);
      return { kind: 'LINE_MATCH', payload, summary: `Fatura satırı eşleme önerisi: "${payload.lineText as string}"` };
    }
    case 'stok_kalemi_oner': {
      const tur = str(a, 'tur') ?? 'hammadde';
      if (!STOCK_TYPE[tur]) throw new WriteInputError('"tur" hammadde, yari_mamul ya da mamul olmalı.');
      if (a.barkodlar !== undefined && !Array.isArray(a.barkodlar)) throw new WriteInputError('"barkodlar" bir liste olmalı.');
      const payload: Record<string, unknown> = {
        businessId: str(a, 'isletmeId', true),
        name: str(a, 'ad', true),
        categoryId: str(a, 'kategoriId', true),
        unitId: str(a, 'birimId', true),
        type: STOCK_TYPE[tur],
        ...(str(a, 'kod') ? { code: str(a, 'kod') } : {}),
        ...(a.barkodlar ? { barcodes: a.barkodlar } : {}),
        ...(str(a, 'marka') ? { brand: str(a, 'marka') } : {}),
        ...(num(a, 'kritikSeviye') !== undefined ? { criticalLevel: num(a, 'kritikSeviye') } : {}),
        ...(str(a, 'not') ? { notes: str(a, 'not') } : {}),
      };
      await check(CreateProductDto, payload);
      return { kind: 'STOCK_ITEM', payload, summary: `Yeni stok kartı önerisi: "${payload.name as string}"` };
    }
    case 'stok_kategorisi_oner': {
      const payload: Record<string, unknown> = { businessId: str(a, 'isletmeId', true), name: str(a, 'ad', true), ...(str(a, 'ustKategoriId') ? { parentId: str(a, 'ustKategoriId') } : {}) };
      await check(CreateCategoryDto, payload);
      return { kind: 'STOCK_CATEGORY', payload, summary: `Yeni stok kategorisi önerisi: "${payload.name as string}"` };
    }
    case 'recete_oner': {
      const productKey = str(a, 'urunAnahtari');
      const stockProductId = str(a, 'yariMamulId');
      if (!productKey === !stockProductId) throw new WriteInputError('"urunAnahtari" ve "yariMamulId" alanlarından yalnız birini verin.');
      const lines = ingredients(a, 1);
      const payload: Record<string, unknown> = {
        businessId: str(a, 'isletmeId', true),
        ...(productKey ? { kind: 'MENU', productKey } : { kind: 'SEMI', stockProductId }),
        ...(num(a, 'verim') !== undefined ? { yieldQuantity: num(a, 'verim') } : {}),
        ...(str(a, 'not') ? { note: str(a, 'not') } : {}),
        lines,
      };
      await check(CreateRecipeDto, payload);
      return { kind: 'RECIPE', payload, summary: 'Reçete önerisi' };
    }
    case 'satir_eslemesi_guncelle_oner': {
      const targetId = id(a, 'eslesmeId');
      const given = { lineText: str(a, 'satirAdi'), barcode: str(a, 'barkod'), supplierCode: str(a, 'tedarikciKodu'), productId: str(a, 'urunId'), unitId: str(a, 'birimId'), multiplier: num(a, 'carpan') };
      const payload: Record<string, unknown> = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined));
      if (!Object.keys(payload).length) throw new WriteInputError('Değiştirilecek en az bir alan verin.');
      // Eski kartın birimi ve çarpanı yeni kartta yanlış miktar yazar.
      if (given.productId && (!given.unitId || given.multiplier === undefined)) throw new WriteInputError('"urunId" değişiyorsa "birimId" ve "carpan" da gerekli.');
      await check(LineMatchPatchDto, payload);
      return { kind: 'LINE_MATCH_UPDATE', payload, targetId, summary: 'Eşleşme düzeltme önerisi' };
    }
    case 'satir_eslemesi_kaldir_oner':
      return { kind: 'LINE_MATCH_REMOVE', payload: {}, targetId: id(a, 'eslesmeId'), summary: 'Eşleşme kaldırma önerisi' };
    case 'stok_maliyeti_oner': {
      const productId = id(a, 'urunId');
      const cost = { unitId: str(a, 'birimId', true), unitCost: toKurus(num(a, 'birimMaliyet', true)!, 'birimMaliyet'), ...(str(a, 'gecerlilikTarihi') ? { effectiveDate: str(a, 'gecerlilikTarihi') } : {}), ...(str(a, 'not') ? { note: str(a, 'not') } : {}) };
      await check(CostRecordDto, cost);
      return { kind: 'STOCK_COST', payload: { productId, ...cost }, targetId: productId, summary: 'Stok maliyeti önerisi' };
    }
    case 'recete_guncelle_oner': {
      const targetId = id(a, 'receteId');
      const payload: Record<string, unknown> = { lines: ingredients(a, 1), ...(num(a, 'verim') !== undefined ? { yieldQuantity: num(a, 'verim') } : {}), ...(str(a, 'not') ? { note: str(a, 'not') } : {}) };
      await check(UpdateRecipeDto, payload);
      return { kind: 'RECIPE_UPDATE', payload, targetId, summary: 'Reçete düzeltme önerisi' };
    }
    case 'secenek_recetesi_oner': {
      const targetId = id(a, 'secenekId');
      const payload: Record<string, unknown> = { lines: ingredients(a, 0) };
      await check(OptionRecipeDto, payload);
      return { kind: 'OPTION_RECIPE', payload, targetId, summary: 'Seçenek malzemesi önerisi' };
    }
    default:
      throw new WriteInputError('Bu araç yazma aracı değil.');
  }
}

/** Güncelleme önerisinde gösterilecek / geri dönülecek alanlar. */
export const PARTY_EDITABLE = ['name', ...Object.keys(partyFields)] as const;
