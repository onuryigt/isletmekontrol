import { HEADERS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DEFAULT_PRICING, pricingFromEnv } from '../billing/pricing';
import { PERMISSION_KEY } from '../common/decorators';
import { MARKET_VERSION, marketCatalog, marketRequirements } from './market';
import { MODULE_KEYS } from './modules';
import { ModulesController } from './modules.controller';

describe('Modül marketi', () => {
  it('hesap yönetimi yetkisi gerektirir ve hesap verisini önbelleğe aldırmaz', () => {
    const end = ModulesController.prototype.market;
    expect(Reflect.getMetadata(PATH_METADATA, end)).toBe('market');
    expect(Reflect.getMetadata(PERMISSION_KEY, end)).toBe('ACCOUNT_MANAGE');
    expect(Reflect.getMetadata(HEADERS_METADATA, end)).toContainEqual({ name: 'Cache-Control', value: 'no-store' });
  });

  it('abonelik fiyatını ve müşterinin kullanım hakkını açma ayarından ayrı sunar', () => {
    const pricing = pricingFromEnv({ BILLING_PRICING_JSON: '{"modulePricesKurus":{"STOCK":12001},"vatPercent":18}' });
    const catalog = marketCatalog({
      entitlement: { keys: ['POS', 'SALES'], basis: 'SUBSCRIPTION' },
      switchedOn: ['SALES', 'API_ACCESS'], active: ['SALES'],
    }, pricing, false);
    expect(catalog).toMatchObject({ purchasePath: '/panel/abonelik', canPurchase: false, currency: 'TRY', vatPercent: 18 });
    expect(catalog.modules.map(m => m.key)).toEqual(MODULE_KEYS);
    expect(catalog.modules.find(m => m.key === 'POS')).toMatchObject({
      entitled: true, enabled: false, standard: true, monthlyKurus: 0, requires: ['SALES'], basis: 'SUBSCRIPTION',
    });
    expect(catalog.modules.find(m => m.key === 'STOCK')).toMatchObject({ entitled: false, standard: false, monthlyKurus: 12001 });
    expect(catalog.modules.find(m => m.key === 'API_ACCESS')).toMatchObject({
      entitled: false, enabled: false, basis: null, actionPath: '/panel/market/api', actionPermission: 'API_MANAGE',
    });
    expect(catalog.integrations.find(m => m.key === 'ANDROID_CALLER_ID')).toMatchObject({ entitled: true, enabled: false });
    expect(catalog.integrations.find(m => m.key === 'GOPOS')).toMatchObject({ entitled: false, enabled: false });
  });

  it('modüller açık olsa bile dört pazaryerini doğrulanmamış olarak işaretler', () => {
    const catalog = marketCatalog({
      entitlement: { keys: MODULE_KEYS, basis: 'TRIAL' }, switchedOn: MODULE_KEYS, active: MODULE_KEYS,
    }, DEFAULT_PRICING, true);
    expect(catalog.canPurchase).toBe(true);
    for (const key of ['GETIR', 'MIGROS', 'TRENDYOL', 'YEMEKSEPETI']) {
      expect(catalog.integrations.find(m => m.key === key)).toMatchObject({
        status: 'unverified', requires: ['SALES', 'POS', 'CHANNELS'], monthlyKurus: null, enabled: true,
      });
    }
    const items = [...catalog.modules, ...catalog.integrations];
    expect(new Set(items.map(m => m.key)).size).toBe(items.length);
    for (const item of items) {
      expect(item.actionPath).toMatch(/^\/panel\//);
      expect(item.version).toBe(MARKET_VERSION);
    }
    expect(marketRequirements('GOPOS')).toEqual(['SALES', 'POS_HUB']);
    expect(marketRequirements('GOPOS_CUSTOMERS')).toEqual(['SALES', 'POS']);
    expect(marketRequirements('POS')).toEqual(['SALES', 'POS']);
    expect(marketRequirements('unknown')).toBeNull();
  });
});
