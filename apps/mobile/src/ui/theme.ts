/**
 * Web'deki tasarım diliyle ("Sakin operasyon", docs/tasarim-dili.md) aynı
 * renkler. Kaynak: apps/web/src/design/tokens.ts (açık tema). Renk durum
 * içindir; ekran türleri (giriş-çıkış, vardiya…) ayrı renk almaz.
 */
export const colors = {
  primary: '#1A1917',
  primaryDark: '#33312E',
  accent: '#1F5FBF',
  bg: '#F6F5F2',
  card: '#FFFFFF',
  text: '#1A1917',
  muted: '#5C5A55',
  border: '#E7E5E0',
  success: '#0F7A2E',
  danger: '#B42318',
  warning: '#8A5300',
  info: '#1F5FBF',
  attendance: '#1A1917',
  shift: '#1A1917',
  tasks: '#1A1917',
  leave: '#1A1917',
  notifications: '#1A1917',
  count: '#1A1917',
};

export const space = (n: number) => n * 8;
