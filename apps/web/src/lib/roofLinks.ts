const PUBLIC_SITE = 'https://roofpos.com';
const PANEL = 'https://app.roofpos.com';
const REGISTER = 'https://pos.roofpos.com';

function isPublicSite(origin: string) {
  return origin === PUBLIC_SITE || origin === 'https://www.roofpos.com';
}

const origin = typeof window === 'undefined' ? '' : window.location.origin;
export const roofStorefront = isPublicSite(origin);
export const siteOrigin = roofStorefront ? PUBLIC_SITE : origin;

// Yalnız tanıtım sitesinden çıkarken adresi değiştir. Test ve eski kurulumlar kendi içinde kalır.
const account = roofStorefront ? PANEL : '';
export const siteLinks = {
  login: account + '/giris',
  signup: account + '/kayit',
  panel: account + '/panel',
  cashRegister: REGISTER + '/satis',
};

// Başka bir cihaz kodla eşleşir. Bu cihazdaki anahtar ise kaydedildiği adreste kalmalı.
export function pairingAddress(from: string, localPath: string) {
  return from === PANEL || isPublicSite(from) ? siteLinks.cashRegister : from + localPath;
}
