import { describe, expect, it } from 'vitest';

import { roofShortcut } from './roofShortcuts';

describe('ana ekran kısayolları', () => {
  it.each([
    ['hq.roofpos.com', '/panel', 'HQ'], ['HQ.roofpos.com', '/satis', 'HQ'], ['team.roofpos.com', '/giris', 'Team'],
    ['roofpos.com', '/', 'site'], ['www.roofpos.com', '/fiyatlar', 'site'], ['app.roofpos.com', '/panel', 'app'],
    ['pos.roofpos.com', '/', 'pos'], ['pos.roofpos.com', '/satis/', 'pos'], ['app.roofpos.com', '/satis', 'pos'],
    ['pos.roofpos.com', '/satis/paket', 'delivery'], ['pos.roofpos.com', '/satis/musteri-ekrani', 'display'],
    ['app.roofpos.com', '/m/kurye', 'courier'], ['app.roofpos.com', '/m', 'staff'], ['app.roofpos.com', '/m/vardiya', 'staff'],
    ['app.roofpos.com', '/mutfak', 'kitchen'], ['app.roofpos.com', '/uye', 'member'], ['menu.roofpos.com', '/menu/kafe', 'menu'],
  ])('%s%s → %s', (host, path, key) => expect(roofShortcut(host, path)).toBe(key));

  it.each(['kasa.example.com', 'test.example.com', 'localhost', 'hq.roofpos.com.example.com', 'xhq.roofpos.com', 'api.roofpos.com'])('%s eski kısayolunu korur', (host) => {
    for (const path of ['/', '/panel', '/satis', '/m/kurye']) expect(roofShortcut(host, path)).toBeNull();
  });
});
