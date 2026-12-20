import { corsOrigins } from './bootstrap';
import { platformStaffUrl, staffAppUrl } from './mail/mail';

describe('personel adresi: köken ve bağlantı kökü', () => {
  it('ayar boşken eski davranış: CORS listesi aynen, personel kökü yok', () => {
    expect(corsOrigins({})).toEqual([]);
    expect(corsOrigins({ CORS_ORIGINS: 'https://app.ornek.com' })).toEqual(['https://app.ornek.com']);
    expect(staffAppUrl({})).toBeNull();
    expect(platformStaffUrl({ APP_URL: 'https://app.ornek.com/' })).toBe('https://app.ornek.com');
  });

  it('aynı alan adı kurulumunda (CORS_ORIGINS boş) personel adresi CORS açmaz', () => {
    expect(corsOrigins({ STAFF_SITE_ADDRESS: 'crm.ornek.com' })).toEqual([]);
  });

  it('CORS listesi doluysa personel kökeni eklenir; başka köken eklenmez', () => {
    const list = corsOrigins({ CORS_ORIGINS: 'https://app.ornek.com', STAFF_SITE_ADDRESS: 'crm.ornek.com' });
    expect(list).toEqual(['https://app.ornek.com', 'https://crm.ornek.com']);
    expect(list).not.toContain('https://kotu.ornek.com');
    expect(list).not.toContain('http://crm.ornek.com');
    // Zaten listedeyse iki kez yazılmaz.
    expect(corsOrigins({ CORS_ORIGINS: 'https://app.ornek.com,https://crm.ornek.com', STAFF_SITE_ADDRESS: 'https://crm.ornek.com/' })).toEqual([
      'https://app.ornek.com',
      'https://crm.ornek.com',
    ]);
  });

  it('platform ekibine giden bağlantılar personel adresini kullanır', () => {
    expect(staffAppUrl({ STAFF_SITE_ADDRESS: 'crm.ornek.com' })).toBe('https://crm.ornek.com');
    expect(staffAppUrl({ STAFF_SITE_ADDRESS: 'http://crm.localhost:5173/' })).toBe('http://crm.localhost:5173');
    expect(platformStaffUrl({ APP_URL: 'https://app.ornek.com', STAFF_SITE_ADDRESS: 'crm.ornek.com' })).toBe('https://crm.ornek.com');
  });
});
