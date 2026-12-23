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

// Kasadan panele yalnız sabit yollarla geçilir. Cihaz kodu ve oturum bilgileri adresler arasında taşınmaz.
export const registerSite = origin === REGISTER;
const registerDestinations = {
  home: '/panel',
  terminals: '/panel/satis-ekrani/terminaller',
  help: '/panel/yardim',
  log: '/panel/satis-ekrani/islem-gunlugu',
  businesses: '/panel/isletmeler',
  assistant: '/panel/yapay-zeka?sekme=asistan',
  billing: '/panel/abonelik',
  attendance: '/panel/giris-cikis',
  tasks: '/m/gorevler',
  scan: '/m/qr',
  shift: '/m/vardiya',
} as const;

export function registerLink(key: keyof typeof registerDestinations) {
  return (registerSite ? PANEL : '') + registerDestinations[key];
}

export function isRegisterReturn(path: string) {
  if (origin !== PANEL) return false;
  if (Object.values(registerDestinations).some(destination => destination === path)) return true;
  // Yalnız tek bir işletme kimliği taşınır. Serbest sorgu ve ek hedef kabul edilmez.
  return /^\/panel\/isletmeler\?logo=[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/.test(path);
}
