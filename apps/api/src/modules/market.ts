import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { moduleText } from './module-text';
import { modulePriceKurus, type PricingConfig } from '../billing/pricing';
import type { ModuleState } from './module-state';
import { isModuleKey, isStandardModule, ModuleKey, moduleCategoryLabel, MODULES } from './modules';

// Katalog sürümü, üçüncü tarafın API sürümünden ve şubenin kurulum kaydından bağımsızdır.
export const MARKET_VERSION = '1.0.0';

const actions: Record<ModuleKey, [string, string]> = {
  SALES: ['/panel/satislar', 'SALES_VIEW'],
  BONUS: ['/panel/prim', 'BONUS_MANAGE'],
  POS_HUB: ['/panel/kasa-merkezi', 'POS_HUB_MANAGE'],
  FINANCE: ['/panel/finans/raporlar', 'FINANCE_VIEW'],
  STOCK: ['/panel/stok/genel', 'STOCK_VIEW'],
  API_ACCESS: ['/panel/market/api', 'API_MANAGE'],
  LOYALTY: ['/panel/sadakat/program', 'LOYALTY_MANAGE'],
  AI: ['/panel/yapay-zeka', 'AI_USE'],
  POS: ['/panel/satis-ekrani/kurulum', 'POS_MANAGE'],
  QR: ['/panel/satis-ekrani/paket/menu', 'POS_MANAGE'],
  CHANNELS: ['/panel/satis-ekrani/paket/ayarlar', 'POS_MANAGE'],
  RESERVATION: ['/panel/satis-ekrani/rezervasyonlar', 'POS_RESERVATION'],
};

type Integration = {
  key: string; label: string; category: string; description: string;
  status: 'available' | 'pilot' | 'unverified'; version: string;
  requires: readonly ModuleKey[]; prerequisites: readonly string[];
  actionPath: string; actionPermission: string;
};

const delivery = {
  version: MARKET_VERSION, requires: ['SALES', 'POS'], actionPermission: 'POS_MANAGE',
  actionPath: '/panel/satis-ekrani/paket/ayarlar',
} as const;
const hub = {
  version: MARKET_VERSION, requires: ['SALES', 'POS_HUB'], actionPermission: 'POS_HUB_MANAGE',
  actionPath: '/panel/kasa-merkezi', category: 'Kasa bağlantıları',
} as const;

export const MARKET_INTEGRATIONS: readonly Integration[] = [
  ...Object.entries({
    YEMEKSEPETI: 'Yemeksepeti', GETIR: 'Getir Yemek', MIGROS: 'Migros Yemek', TRENDYOL: 'Trendyol Yemek',
  }).map(([key, label]) => ({
    ...delivery, requires: ['SALES', 'POS', 'CHANNELS'] as const, key, label, category: 'Paket servis', status: 'unverified' as const,
    description: 'Test mağazasında sipariş ve durum akışını aracı servisle sınayın. Canlı platform bağlantısı doğrulanmadı.',
    prerequisites: ['Yetkili iş ortağının platforma özel bağlantı servisi', 'Test mağazası, şubeye özel anahtar ve ürün kodu eşlemeleri'],
  })),
  {
    ...delivery, key: 'ANDROID_CALLER_ID', label: 'Android Caller ID', category: 'Paket servis', status: 'pilot',
    description: 'Eşlenen telefona gelen aramada kasada müşteri kaydını bulun.',
    prerequisites: ['Telefonla sipariş özelliği', 'Uyumlu Android cihaz, arama izinleri ve şube eşlemesi'],
  },
  {
    ...delivery, requires: ['SALES', 'POS', 'QR'], key: 'QR_MENU', label: 'QR menü', category: 'Dijital menü', status: 'available',
    description: 'Müşterilerinizin telefondan göreceği ürünleri ve fiyatları belirleyin.',
    prerequisites: ['Şube kataloğu ve menüde görünür ürünler'], actionPath: '/panel/satis-ekrani/paket/menu',
  },
  {
    ...hub, key: 'GOPOS', label: 'GoPOS satış geçmişi', status: 'pilot',
    description: 'Kapanmış bir günü önizleyin. Satışları aktardıktan sonra gün sonu toplamını karşılaştırın.',
    prerequisites: ['Yetkili GoPOS şube anahtarı ve storeGoId', 'Kontrol için kapanmış gün ve gün sonu raporu'],
    actionPath: '/panel/kasa-merkezi?aktar=gopos',
  },
  {
    ...delivery, key: 'GOPOS_CUSTOMERS', label: 'GoPOS müşteri ve adres aktarımı', category: 'Veri aktarımı', status: 'pilot',
    description: 'Dosyadaki müşteri ve adresleri kontrol edin. Onayladığınızda yalnız yeni kayıtlar eklenir.',
    prerequisites: ['Yetkili müşteri dışa aktarımı', 'Ad ve geçerli cep telefonu içeren dosya'],
    actionPath: '/panel/satis-ekrani/kurulum?adim=aktarim',
  },
  {
    ...hub, key: 'KARDO', label: 'Kardo POS', status: 'pilot',
    description: 'Kasa satışlarını belirlediğiniz aralıkla alın. Her istek Kardo kredisi harcayabilir.',
    prerequisites: ['Kardo API paketi ve yeterli sağlayıcı kredisi', 'Şube bağlantı bilgileri'],
  },
  {
    ...hub, key: 'LOCAL_AGENT', label: 'Yerel kasa ajanı', status: 'available',
    description: 'Kasanın klasöre bıraktığı satış dosyalarını ilgili şubeye gönderin.',
    prerequisites: ['Kasa bilgisayarında ajan ve şube anahtarı', 'Dışa aktarım klasörü ve uygun dosya biçimi'],
  },
];

// Kurulum ve yükseltme işlemleri istemcinin belirttiği modüllere güvenmez.
export function marketRequirements(key: string): ModuleKey[] | null {
  const item = MARKET_INTEGRATIONS.find((entry) => entry.key === key);
  if (!item && !isModuleKey(key)) return null;
  const required = new Set<ModuleKey>();
  function add(module: ModuleKey) {
    if (required.has(module)) return;
    required.add(module);
    MODULES.find((m) => m.key === module)?.requires.forEach(add);
  }
  if (isModuleKey(key)) add(key);
  else item?.requires.forEach(add);
  return MODULES.filter((m) => required.has(m.key)).map((m) => m.key);
}

export function marketCatalog(state: ModuleState, pricing: PricingConfig, isOwner: boolean, closed: readonly string[] = []) {
  const { entitlement, active } = state;
  return {
    version: MARKET_VERSION, purchasePath: '/panel/abonelik', canPurchase: isOwner,
    currency: pricing.currency, vatPercent: pricing.vatPercent,
    modules: MODULES.map((m) => {
      const entitled = entitlement.keys.includes(m.key);
      const [actionPath, actionPermission] = actions[m.key];
      return {
        key: m.key, ...moduleText(m), category: t(currentLanguage(), moduleCategoryLabel(m.category)),
        version: MARKET_VERSION, status: 'available' as const, requires: [...m.requires],
        entitled, basis: entitled ? entitlement.basis : null, enabled: active.includes(m.key),
        standard: isStandardModule(m.key),
        open: isStandardModule(m.key) || !closed.includes(m.key), monthlyKurus: modulePriceKurus(pricing, m.key), actionPath, actionPermission, prerequisites: [],
      };
    }),
    integrations: MARKET_INTEGRATIONS.map((item) => {
      const requires = marketRequirements(item.key)!;
      // Bu alanlar sadece hesap modüllerini gösterir. Şube izni ve sağlayıcı bağlantısı ayrı denetlenir.
      const lang = currentLanguage();
      return { ...item, label: t(lang, item.label), category: t(lang, item.category), description: t(lang, item.description),
        prerequisites: item.prerequisites.map((p) => t(lang, p)), requires, open: !closed.includes(item.key), monthlyKurus: null,
        entitled: requires.every((key) => entitlement.keys.includes(key)),
        enabled: requires.every((key) => active.includes(key)),
      };
    }),
  };
}
