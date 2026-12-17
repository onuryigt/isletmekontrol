import 'reflect-metadata';
import { marketplaces } from '../delivery/bridge';
import { defaults } from '../delivery/settings';
import { marketplaceCheck } from './readiness.controller';

describe('Paket kanalı kurulum durumu', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each(marketplaces)('%s durumunu yapılandırmadan okur, anahtarı döndürmez ve mağazayı çağırmaz', key => {
    jest.replaceProperty(process, 'env', { ...process.env, DELIVERY_PLATFORM_DRIVER:'bridge', DELIVERY_BRIDGE_ORIGIN:'https://partner.example' });
    const remote = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Ağ çağrısı beklenmiyor'));
    const cfg = structuredClone(defaults);
    const items = new Set(['i1']);
    expect(marketplaceCheck(key, cfg, items).status).toBe('optional');
    cfg.platforms[key] = {
      platform:key, enabled:true, remoteBranch:'a123', autoAccept:false, secret:'do-not-leak',
      minutes:15, alertMinutes:15, commissionBp:0, mappings:[{code:'A',itemId:'i1'}],
    };
    expect(marketplaceCheck(key, cfg, items).status).toBe('blocked');
    cfg.platforms[key].driver = 'bridge';
    expect(marketplaceCheck(key, cfg, new Set()).status).toBe('missing');
    const result = marketplaceCheck(key, cfg, items);
    expect(result).toMatchObject({ key, status:'configured', required:false });
    expect(JSON.stringify(result)).not.toContain('do-not-leak');
    cfg.platforms[key].remoteBranch = 'hatalı kod';
    expect(marketplaceCheck(key, cfg, items).status).toBe('blocked');
    cfg.platforms[key].remoteBranch = 'a123';
    process.env.DELIVERY_BRIDGE_ORIGIN = 'http://insecure.example';
    expect(marketplaceCheck(key, cfg, items).status).toBe('blocked');
    expect(remote).not.toHaveBeenCalled();
  });
});
