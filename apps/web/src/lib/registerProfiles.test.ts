import { describe, expect, it } from 'vitest';
import { applyProfile, profiles } from './registerProfiles';
import { DEFAULT_SETTINGS } from './posFloor';
import { effectiveOf } from '../pages/panel/pos/settingsLayers';

describe('Kasa profilleri', () => {
  it.each(profiles)('$name satış yolunu açık bırakır ve diğer ayarlara dokunmaz', p => {
    const previous = { autoLockSec: 120, singleFiscalReceipt: true };
    const layer = applyProfile(p, previous);
    expect(layer).toMatchObject(previous);
    expect(previous).toEqual({ autoLockSec: 120, singleFiscalReceipt: true });
    const cfg = effectiveOf(DEFAULT_SETTINGS, layer);
    expect(cfg.startPage === 'QUICK' ? cfg.quickSales : cfg.tableSales).toBe(true);
    expect(cfg.deliveryShortcut).toBe(p.settings.deliveryShortcut);
  });
  it('eski sunucunun tanımadığı ayarları göndermez', () => {
    expect(applyProfile(profiles[0], {}, ['quickSales'])).toEqual({ quickSales: true });
  });
});
