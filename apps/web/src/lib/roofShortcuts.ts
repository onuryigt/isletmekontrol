import { roofPortal } from './staffSite';

// Kısayolun başlangıç adresi sabittir. Eşleme kodu, şube ve oturum bilgisi kaydedilmez.
export const roofShortcuts = {
  site: { name: 'Roof POS', start: '/' },
  app: { name: 'Roof POS Panel', start: '/' },
  HQ: { name: 'Roof POS HQ', start: '/panel' },
  Team: { name: 'Roof POS Team', start: '/panel' },
  pos: { name: 'Roof POS Kasa', start: '/satis' },
  delivery: { name: 'Roof POS Paket', start: '/satis/paket' },
  courier: { name: 'Roof POS Kurye', start: '/m/kurye' },
  staff: { name: 'Roof POS Personel', start: '/m/?kaynak=ana-ekran' },
  kitchen: { name: 'Roof POS Mutfak', start: '/mutfak' },
  kiosk: { name: 'Roof POS Kiosk', start: '/kiosk' },
  display: { name: 'Roof POS Müşteri Ekranı', start: '/satis/musteri-ekrani' },
  menu: { name: 'Roof POS Menü', start: '/menu' },
} as const;

type Shortcut = keyof typeof roofShortcuts;

export function roofShortcut(host: string, pathname: string): Shortcut | 'member' | null {
  const portal = roofPortal(host);
  if (portal) return portal;
  const site = host === 'roofpos.com' || host === 'www.roofpos.com';
  if (!site && !['app.roofpos.com', 'pos.roofpos.com', 'menu.roofpos.com'].includes(host)) return null;
  const path = pathname.toLowerCase().replace(/\/+$/, '');
  switch (path) {
    case '/uye': return 'member';
    case '/satis': return 'pos';
    case '/satis/paket': return 'delivery';
    case '/satis/musteri-ekrani': return 'display';
    case '/m/kurye': return 'courier';
    case '/mutfak': return 'kitchen';
    case '/kiosk': return 'kiosk';
  }
  if (path === '/m' || path.startsWith('/m/')) return 'staff';
  if (path === '/menu' || path.startsWith('/menu/') || host === 'menu.roofpos.com') return 'menu';
  if (site) return 'site';
  return host === 'pos.roofpos.com' ? 'pos' : 'app';
}
