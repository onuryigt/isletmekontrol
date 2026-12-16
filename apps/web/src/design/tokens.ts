/**
 * Tasarım dili "Sakin operasyon" renk tokenları (docs/tasarim-dili.md).
 *
 * Bu dosya renk tanımlarının TEK kaynağıdır: bileşenler sabit renk yazmaz,
 * `theme.palette.ds.*` ya da MUI palet adlarını (text.primary, divider…)
 * kullanır. Koyu tema açık temanın ters çevrilmişi değildir; değerler ayrı
 * seçildi ve hepsi metin için 4.5:1 karşıtlığı geçer (design.test.ts).
 */
export interface DesignTokens {
  /** Sayfa zemini (sıcak taş gri). */
  bg: string;
  /** Kart, tablo, menüde seçili öğe. */
  surface: string;
  /** Tablo başlığı, bilgi şeridi, segment kabı. */
  surface2: string;
  /** Kart kenarı, tablo çizgisi. */
  line: string;
  /** Input ve ikincil düğme kenarı, toplam satırı çizgisi. */
  line2: string;
  /** Ana metin ve birincil düğme zemini. */
  ink: string;
  /** İkincil metin. */
  ink2: string;
  /** Etiket, eksen, açıklama. */
  ink3: string;
  /** Bağlantı metni ve odak halkası. */
  accent: string;
  /** İlerleme çubuğu izi, seçili satır. */
  accentSoft: string;
  /** Grafikte bu dönem. */
  series1: string;
  /** Grafikte karşılaştırma dönemi. */
  series0: string;
  /** Önde, yolunda, olumlu fark. */
  good: string;
  goodSoft: string;
  /** Dikkat, geride, sınır üstü. */
  warn: string;
  warnSoft: string;
  /** Kritik: kasa açığı, Z tutmuyor. */
  crit: string;
  critSoft: string;
  /** Birincil düğme zemini ve yazısı. */
  button: string;
  buttonText: string;
}

export const lightTokens: DesignTokens = {
  bg: '#F6F5F2',
  surface: '#FFFFFF',
  surface2: '#FAF9F7',
  line: '#E7E5E0',
  line2: '#D3D0C9',
  ink: '#1A1917',
  ink2: '#5C5A55',
  ink3: '#6E6B65',
  accent: '#1F5FBF',
  accentSoft: '#EAF1FC',
  series1: '#257DE0',
  series0: '#9A968E',
  good: '#0F7A2E',
  goodSoft: '#E6F3E9',
  warn: '#8A5300',
  warnSoft: '#FBF1DA',
  crit: '#B42318',
  critSoft: '#FCEBE9',
  button: '#1A1917',
  buttonText: '#FFFFFF',
};

export const darkTokens: DesignTokens = {
  bg: '#0E0E0D',
  surface: '#171716',
  surface2: '#1D1D1B',
  line: '#2A2927',
  line2: '#3A3936',
  ink: '#EDECE8',
  ink2: '#A6A39C',
  ink3: '#8D8A84',
  accent: '#6AA5F5',
  accentSoft: '#16253D',
  series1: '#338CED',
  series0: '#6B6964',
  good: '#5BC77A',
  goodSoft: '#14281A',
  warn: '#E9B04A',
  warnSoft: '#2E240F',
  crit: '#F27A72',
  critSoft: '#331816',
  button: '#EDECE8',
  buttonText: '#141413',
};

export type ColorMode = 'light' | 'dark';

export const tokensFor = (mode: ColorMode): DesignTokens => (mode === 'dark' ? darkTokens : lightTokens);

/** İkiden çok seride ek kategoriler için komşu tonları birbirinden uzak tut. */
export const extraSeriesColor = (mode: ColorMode, index: number) =>
  `hsl(${(30 + index * 137.5) % 360}, 60%, ${mode === 'dark' ? 66 : 38}%)`;

/** Yazı aileleri: gövde Inter, başlık ve büyük rakamlar Inter Tight. */
export const FONT_BODY = '"Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const FONT_DISPLAY = '"Inter Tight Variable", "Inter Tight", "Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** WCAG göreli parlaklık ve karşıtlık oranı (testler ve araçlar için). */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = hex.replace('#', '');
    const ch = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** POS-3: masa renk zamanlayıcısının varsayılan renkleri (uzun açık: sarı, çok uzun: kırmızı). */
export const POS_TIMER_COLORS = { warn: '#E6A700', crit: '#D14343' } as const;

/** Sadakat kartının kayıtlı teması panelin açık veya koyu görünümünden bağımsızdır. */
export const POS_LOYALTY_COLORS = {
  Kahve: '#50342b', Latte: '#896142', Espresso: '#301e1a', Nane: '#0b655b',
  'Gece Yarısı': '#172444', 'Viva Magenta': '#a61748', 'Cloud Dancer': '#e8ebed',
} as const;

/** İşletmenin seçtiği özel zeminde de en az 4,5:1 karşıtlık sağla. */
export const loyaltyCardInk = (bg: string) => contrastRatio(bg, lightTokens.buttonText) >= 4.5 ? lightTokens.buttonText : '#000000';

/** TV'de şubenin seçtiği tema ve mutfak ekranında yerel gece kipi panel temasından bağımsızdır. */
export const POS_BOARD_COLORS: Record<string, { bg: string; ink: string; ready: string }> = {
  DARK: { bg: '#101820', ink: '#F4F6F9', ready: '#69EDA1' },
  LIGHT: { bg: '#FAFAFA', ink: '#172536', ready: '#006741' },
  CONTRAST: { bg: '#000000', ink: '#FFFFFF', ready: '#FFFF00' },
  BLUE_ORANGE: { bg: '#092d56', ink: '#f9fbff', ready: '#ffae54' },
  WARM: { bg: '#fff2df', ink: '#47200e', ready: '#a63309' },
  BRAND: { bg: '#043745', ink: '#FFFFFF', ready: '#7CFFED' },
};
export const POS_KDS_NIGHT = { bg: '#10161D', surface: '#202A36', ink: '#FFFFFF', accent: '#B9DFFF' } as const;

/**
 * Satış ekranı (POS-1) kategori ve ürün düğmesi renkleri: koyu yazıyla değil,
 * beyaz yazıyla okunacak orta tonlar (her biri beyaza karşı 4.5:1 üstü).
 * Seçilen renk sunucuda #RRGGBB olarak saklanır.
 */
export const POS_TILE_COLORS = ['#1F5FBF', '#0F7A2E', '#B42318', '#8A5300', '#6D28D9', '#0E7490', '#BE185D', '#5C5A55'] as const;

/** Kasa, panelden bağımsız olarak aydınlık ve loş servis alanlarına uyarlanır. */
export const registerTokens = (mode: ColorMode): DesignTokens => mode === 'dark' ? {
  ...darkTokens, bg: '#111314', surface: '#1B2022', surface2: '#252C30', line: '#303436', line2: '#43494B',
  ink: '#F8FAFA', ink2: '#C2C9C9', ink3: '#A2ABAB', button: '#00F5B8', buttonText: '#062A20',
  accent: '#52E2B7', accentSoft: '#173A32', good: '#52E2B7', goodSoft: '#173A32', series1: '#00F5B8',
} : {
  ...lightTokens, bg: '#F3F6F5', surface2: '#F6F9F8', button: '#007759', accent: '#006E51',
  accentSoft: '#DBF6ED', good: '#007759', goodSoft: '#E0F6ED', series1: '#007759',
};

export const registerActions = {
  panel: '#1C2529', ink: '#13242D', cash: '#BCEACA', card: '#B9D9FF', payment: '#FFC483',
} as const;
