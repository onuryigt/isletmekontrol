export type DisplayDesign = {
  layout: 'LOGO' | 'SLIDES' | 'SPLIT';
  showLogo: boolean;
  background: string;
  welcome: string;
  fit: 'contain' | 'cover';
};

export const DEFAULT_DESIGN: DisplayDesign = {
  layout: 'SLIDES', showLogo: true, background: '#101918', welcome: '', fit: 'contain',
};

/** Kaydedilen JSON ve panel girdisi aynı doğrulamadan geçer. CSS veya uzak kaynak kabul edilmez. */
export function parseDesign(value: unknown): DisplayDesign | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some(k => !Object.hasOwn(DEFAULT_DESIGN, k))) return null;
  const { layout, showLogo, background, welcome, fit } = value as Partial<DisplayDesign>;
  if (layout !== 'SLIDES' && layout !== 'SPLIT' && layout !== 'LOGO') return null;
  if (typeof showLogo !== 'boolean' || (fit !== 'cover' && fit !== 'contain')) return null;
  if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) return null;
  if (typeof welcome !== 'string' || welcome.trim().length > 100 || welcome.includes('\0')) return null;
  return { layout, showLogo, background, welcome: welcome.trim(), fit };
}
