/**
 * Stok ekranı testlerinin ortak örnek verileri: izin setleri, birimler,
 * depolar, ürünler, hareketler ve sahte API yolları.
 */
import type { MyAccess } from '../../../api/types';
import type { LevelStatus, LookupProduct, Movement, ProductList, StockOverview, UnitRef, WarehouseList, WasteList } from '../../../lib/stock';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';

export const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
export const STOCK_KEYS = ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST'];

/** Hesap sahibi: modül açık, bütün stok izinleri var. */
export function stockAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(STOCK_KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { STOCK: true } } as MyAccess;
}

/** Şube müdürü: görür, giriş yapar, zayi girer; tanım ve düzeltme yapamaz. */
export function branchManagerAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Şube Müdürü' }, permissions: { ...a.permissions, STOCK_VIEW: 'BRANCH', STOCK_ENTRY: 'BRANCH', STOCK_WASTE: 'BRANCH' }, modules: { STOCK: true } } as MyAccess;
}

/** Vardiya sorumlusu: yalnızca zayi girer. */
export function wasteOnlyAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Vardiya Sorumlusu' }, permissions: { ...a.permissions, STOCK_WASTE: 'BRANCH' }, modules: { STOCK: true } } as MyAccess;
}

export const G: UnitRef = { id: 'u-g', name: 'Gram', abbreviation: 'g', family: 'WEIGHT', ratio: 1 };
export const KG: UnitRef = { id: 'u-kg', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1000 };
export const ADET: UnitRef = { id: 'u-adet', name: 'Adet', abbreviation: 'adet', family: 'PIECE', ratio: 1 };
export const KOLI: UnitRef = { id: 'u-koli', name: 'Koli', abbreviation: 'koli', family: 'PIECE', ratio: 24 };
export const WH_MAIN = 'w-main';
export const WH_BAR = 'w-bar';

export const warehouses: WarehouseList = {
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }], // i18n-ignore: test verisi
  items: [
    { id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: true, archived: false, stockedProducts: 2, canManage: true }, // i18n-ignore: test verisi
    { id: WH_BAR, name: 'Bar deposu', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: false, archived: false, stockedProducts: 0, canManage: true }, // i18n-ignore: test verisi
  ],
};

export const meta = {
  unitFamilies: [
    { key: 'WEIGHT', label: 'Ağırlık', base: 'g' }, // i18n-ignore: test verisi
    { key: 'PIECE', label: 'Adet', base: 'adet' }, // i18n-ignore: test verisi
  ],
  productTypes: [
    { key: 'RAW', label: 'Hammadde' }, // i18n-ignore: test verisi
    { key: 'SEMI', label: 'Yarı mamul' }, // i18n-ignore: test verisi
    { key: 'FINISHED', label: 'Mamul' }, // i18n-ignore: test verisi
  ],
  movementTypes: [],
  adjustReasons: [
    { key: 'COUNT_DIFF', label: 'Sayım farkı' }, // i18n-ignore: test verisi
    { key: 'OTHER', label: 'Diğer' }, // i18n-ignore: test verisi
  ],
  resetConfirmWord: 'SIFIRLA',
  productColumns: [
    { key: 'code', header: 'Stok kodu' }, // i18n-ignore: test verisi
    { key: 'name', header: 'Ürün adı' }, // i18n-ignore: test verisi
    { key: 'category', header: 'Kategori' }, // i18n-ignore: test verisi
    { key: 'unit', header: 'Stok birimi' }, // i18n-ignore: test verisi
  ],
  openingColumns: [
    { key: 'code', header: 'Stok kodu' }, // i18n-ignore: test verisi
    { key: 'name', header: 'Ürün adı' }, // i18n-ignore: test verisi
    { key: 'quantity', header: 'Miktar' }, // i18n-ignore: test verisi
  ],
};

export const units = {
  canManage: true,
  items: [G, KG, ADET, KOLI].map((u) => ({ ...u, familyLabel: u.family === 'WEIGHT' ? 'Ağırlık' : 'Adet', example: `1 ${u.abbreviation}`, builtin: u.id !== 'u-koli', productCount: 1, archived: false })), // i18n-ignore: test verisi
};

export const product = (over: Partial<ProductList['items'][number]> = {}): ProductList['items'][number] => ({
  id: 'p-un',
  businessId: BUSINESS_ID,
  name: 'Un',
  code: 'STK-0001',
  type: 'RAW',
  typeLabel: 'Hammadde',
  category: { id: 'c-kuru', name: 'Kuru gıda' },
  unit: G,
  displayUnit: KG,
  criticalLevel: 5000,
  maxLevel: null,
  listPrice: null,
  lastCost: 2.5,
  lastCostAt: '2026-12-10',
  barcodes: ['8690000000017'],
  brand: 'Söke', // i18n-ignore: test verisi
  notes: null,
  archived: false,
  createdAt: '2026-12-01T08:00:00Z',
  createdByName: 'Ayşe Yılmaz', // i18n-ignore: test verisi
  updatedAt: '2026-12-10T08:00:00Z',
  quantity: 3000,
  stockValue: 7500,
  criticalBranchIds: [BRANCH_ID],
  critical: true,
  ...over,
});

export const productList = (over: Partial<ProductList> = {}): ProductList => ({
  items: [product(), product({ id: 'p-sut', name: 'Süt', code: 'STK-0002', unit: ADET, displayUnit: null, criticalLevel: null, lastCost: 4500, barcodes: [], brand: null, quantity: 48, stockValue: 216000, criticalBranchIds: [], critical: false })],
  truncated: false,
  categories: [{ id: 'c-kuru', name: 'Kuru gıda' }],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy' }],
  total: { count: 2, criticalCount: 1, stockValue: 223500, unpricedCount: 0, archivedCount: 1 },
  canManage: true,
  ...over,
});

export const lookup: { items: LookupProduct[]; units: UnitRef[] } = {
  items: [
    { id: 'p-un', name: 'Un', code: 'STK-0001', barcodes: ['86900017'], brand: 'Söke', categoryName: 'Kuru gıda', unitId: 'u-g', displayUnitId: 'u-kg', family: 'WEIGHT', lastCost: 2.5 }, // i18n-ignore: test verisi
    { id: 'p-sut', name: 'Süt', code: 'STK-0002', barcodes: ['86900024'], brand: null, categoryName: 'Süt ürünleri', unitId: 'u-adet', displayUnitId: null, family: 'PIECE', lastCost: 4500 }, // i18n-ignore: test verisi
  ],
  units: [G, KG, ADET, KOLI],
};

export const movement = (over: Partial<Movement> = {}): Movement => ({
  id: 'm-1',
  createdAt: '2026-12-12T09:30:00Z',
  businessDate: '2026-12-12',
  type: 'PURCHASE',
  typeLabel: 'Stok girişi', // i18n-ignore: test verisi
  productId: 'p-un',
  productName: 'Un',
  productCode: 'STK-0001',
  unit: 'g',
  warehouseId: WH_MAIN,
  warehouseName: 'Ana depo',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy', // i18n-ignore: test verisi
  quantity: 25000,
  balanceAfter: 28000,
  enteredQuantity: 25,
  enteredUnit: 'kg',
  unitCost: 2.5,
  value: 62500,
  sourceType: 'ENTRY',
  sourceId: 'e-1',
  reasonCode: null,
  reasonLabel: null,
  note: null,
  createdByName: 'Ali Kaya',
  ...over,
});

export const levels = (over: Partial<LevelStatus> = {}): LevelStatus => ({
  businessId: BUSINESS_ID,
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', canAdjust: true }],
  warehouses: [
    { id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, branchName: 'Kadıköy', isSales: true }, // i18n-ignore: test verisi
    { id: WH_BAR, name: 'Bar deposu', branchId: BRANCH_ID, branchName: 'Kadıköy', isSales: false }, // i18n-ignore: test verisi
  ],
  shownWarehouseIds: [WH_MAIN, WH_BAR],
  categories: [{ id: 'c-kuru', name: 'Kuru gıda' }],
  items: [
    {
      productId: 'p-un', name: 'Un', code: 'STK-0001', category: { id: 'c-kuru', name: 'Kuru gıda' }, unit: G, displayUnit: KG, criticalLevel: 5000, maxLevel: null, lastCost: 2.5, lastCostAt: '2026-12-10', archived: false,
      quantity: 3000, byWarehouse: [{ warehouseId: WH_MAIN, quantity: 2500 }, { warehouseId: WH_BAR, quantity: 500 }], stockValue: 7500, hasLevel: true, criticalBranchIds: [BRANCH_ID], critical: true,
    },
  ],
  truncated: false,
  total: { count: 1, criticalCount: 1, zeroCount: 0, negativeCount: 0, stockValue: 7500, unpricedCount: 0 },
  ...over,
});

export const wasteList = (over: Partial<WasteList> = {}): WasteList => ({
  from: '2026-12-01',
  to: '2026-12-13',
  page: 1,
  pageSize: 100,
  count: 1,
  items: [
    {
      id: 'z-1', wasteDate: '2026-12-12', status: 'ACTIVE', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', quantity: 3, unit: 'adet', baseQuantity: 3, baseUnit: 'adet', costAmount: 13500, // i18n-ignore: test verisi
      reasonId: 'r-skt', reasonName: 'Son kullanma tarihi geçti', note: 'Dolap arızası', warehouseId: WH_MAIN, warehouseName: 'Ana depo', branchId: BRANCH_ID, branchName: 'Kadıköy', hasPhoto: false, batchId: null, // i18n-ignore: test verisi
      createdByName: 'Ali Kaya', createdAt: '2026-12-12T18:00:00Z', cancelledAt: null, cancelledByName: null, cancelReason: null, canCancel: true,
    },
  ],
  total: { count: 1, cost: 13500, unpricedCount: 0 },
  groupBy: 'reason',
  groups: [{ key: 'r-skt', label: 'Son kullanma tarihi geçti', count: 1, quantity: null, unit: null, cost: 13500 }], // i18n-ignore: test verisi
  reasons: [{ id: 'r-skt', name: 'Son kullanma tarihi geçti', businessId: BUSINESS_ID, archived: false }],
  canCreate: true,
  seesCost: true,
  ...over,
});

export const overview = (over: Partial<StockOverview> = {}): StockOverview => ({
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', stockValue: 223500 }],
  productCount: 2,
  warehouseCount: 2,
  stockValue: 223500,
  unpricedCount: 0,
  criticalCount: 1,
  critical: [{ productId: 'p-un', name: 'Un', code: 'STK-0001', branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 3000, criticalLevel: 5000, unit: 'g' }], // i18n-ignore: test verisi
  recentMovements: [movement(), movement({ id: 'm-2', type: 'WASTE', typeLabel: 'Zayi', productId: 'p-sut', productName: 'Süt', quantity: -3, unit: 'adet', enteredQuantity: 3, enteredUnit: 'adet' })], // i18n-ignore: test verisi
  wasteWeek: { from: '2026-12-07', to: '2026-12-13', count: 1, cost: 13500, previousCount: 2, previousCost: 20000, byReason: [{ reasonId: 'r-skt', name: 'Son kullanma tarihi geçti', count: 1, cost: 13500 }] },
  entryMonth: { from: '2026-12-01', to: '2026-12-13', count: 4, total: 850000 },
  can: { entry: true, waste: true, adjust: true, manage: true },
  ...over,
});

export const baseRoutes = (access: MyAccess) => ({
  ...signedInRoutes(access),
  'GET /stock/warehouses': warehouses,
  'GET /stock/meta': meta,
  'GET /stock/units': units,
});

