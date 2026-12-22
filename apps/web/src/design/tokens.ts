/** Marka ve kasa aynı renk ailesini kullanır. Açık yüzeylerde koyu mint
 * seçilir. Neon mint üzerinde yalnızca koyu yazı kullanılır. */
export const brandColors = {
  mint: '#00F5B8',
  mintHover: '#62FFD8',
  ink: '#062A20',
  graphite: '#111314',
  deepMint: '#006E51',
} as const;

// Saydam görseller JPEG'e çevrilirken zemin, seçili temadan bağımsız kalır.
export const JPEG_MATTE = '#FFFFFF';

export const demoColors = { background: '#ffdfaf', text: '#462406' } as const;

export interface DesignTokens {
  /** Sayfa zemini. */
  bg: string;
  /** Kart, tablo, menüde seçili öğe. */
  surface: string;
  /** Tablo başlığı, bilgi şeridi, segment kabı. */
  surface2: string;
  /** Kart kenarı, tablo çizgisi. */
  line: string;
  /** Toplam satırı ve grup ayırıcıları. */
  line2: string;
  /** Etkileşimli alan sınırı, zeminde en az 3:1. */
  controlLine: string;
  /** Ana metin. */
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
  bg: '#F3F6F5',
  surface: '#FFFFFF',
  surface2: '#F6F9F8',
  line: '#DFE6E3',
  line2: '#C4D0CC',
  controlLine: '#778782',
  ink: '#12231F',
  ink2: '#425A54',
  ink3: '#536B65',
  accent: brandColors.deepMint,
  accentSoft: '#DBF6ED',
  series1: brandColors.deepMint,
  series0: '#748580',
  good: '#196B35',
  goodSoft: '#E6F3E9',
  warn: '#8A5300',
  warnSoft: '#FBF1DA',
  crit: '#B42318',
  critSoft: '#FCEBE9',
  button: brandColors.deepMint,
  buttonText: '#FFFFFF',
};

export const darkTokens: DesignTokens = {
  bg: brandColors.graphite,
  surface: '#1B2022',
  surface2: '#252C30',
  line: '#333B3D',
  line2: '#465152',
  controlLine: '#788886',
  ink: '#F8FAFA',
  ink2: '#C2C9C9',
  ink3: '#A2ABAB',
  accent: '#52E2B7',
  accentSoft: '#173A32',
  series1: brandColors.mint,
  series0: '#849592',
  good: '#86DB8C',
  goodSoft: '#14281A',
  warn: '#E9B04A',
  warnSoft: '#2E240F',
  crit: '#FF928B',
  critSoft: '#331816',
  button: brandColors.mint,
  buttonText: brandColors.ink,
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
  Zeytin: '#4b5320', Kiremit: '#9c3d22', Lavanta: '#5d4a8c', Okyanus: '#0d4f7a', Kömür: '#262626',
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
  BRAND: { bg: brandColors.graphite, ink: darkTokens.ink, ready: brandColors.mint },
};
/** Numaratörde sipariş türü rozetlerinin varsayılan renkleri, rozet yazısı ve logodan renk önerisinin sabitleri. */
export const POS_BOARD_BADGE_COLORS = {
  TAKEAWAY: '#E07A1F', DINE_IN: '#2E9E6B', DELIVERY: '#7C5CE0', KIOSK: '#2F7FD8', ink: '#FFFFFF',
} as const;
export const POS_BOARD_SUGGEST = {
  white: '#FFFFFF', black: '#000000', ready: '#FFD166',
} as const;
export const POS_KDS_NIGHT = {
  bg: darkTokens.bg, surface: darkTokens.surface2, ink: darkTokens.ink, accent: brandColors.mint,
} as const;

/**
 * Satış ekranı (POS-1) kategori ve ürün düğmesi renkleri: koyu yazıyla değil,
 * beyaz yazıyla okunacak orta tonlar (her biri beyaza karşı 4.5:1 üstü).
 * Seçilen renk sunucuda #RRGGBB olarak saklanır.
 */
export const POS_TILE_COLORS = ['#1F5FBF', '#0F7A2E', '#B42318', '#8A5300', '#6D28D9', '#0E7490', '#BE185D', '#5C5A55'] as const;

/** Kasa, panelden bağımsız olarak aydınlık ve loş servis alanlarına uyarlanır. */
export const mandarin = { action: '#FF7824', pressed: '#EF6916', ink: '#1C1D27', link: '#A33A00' } as const;
const registerLight: DesignTokens = {
  ...lightTokens, bg: '#F6F6F8', surface2: '#F5F5F7', line: '#E4E4E9', line2: '#CDCDD5',
  ink: mandarin.ink, ink2: '#474852', ink3: '#60616C', controlLine: '#80818B',
  accent: mandarin.link, accentSoft: '#FFF0E6', button: mandarin.action, buttonText: mandarin.ink,
  series1: mandarin.link, series0: '#777883',
};
const registerDark: DesignTokens = {
  ...darkTokens, bg: '#14151A', surface: '#1D1E25', surface2: '#272830', line: '#363740', line2: '#484953',
  ink2: '#C9CAD2', ink3: '#ADAEB8', accent: '#FF995B', accentSoft: '#3C291F',
  button: mandarin.action, buttonText: mandarin.ink, series1: mandarin.action,
};
export const registerTokens = (mode: ColorMode): DesignTokens => mode === 'dark' ? registerDark : registerLight;

export const registerActions = {
  ticketDark: registerDark.surface, ticketLight: registerLight.surface,
  panel: mandarin.ink, ink: '#13242D', cash: '#BCEACA', card: '#B9D9FF', payment: '#FFC483',
} as const;

export const customerDisplayColors = {
  background: '#101918', light: '#ffffff', dark: '#000000',
  header: 'linear-gradient(#000d, #0009 65%, transparent)',
  caption: 'linear-gradient(transparent, #000b 40%, #000e)',
} as const;

/** Fotoğraf üzerindeki beyaz menü ve başlık için koyu örtü. */
export const storefrontShade = `linear-gradient(180deg, ${brandColors.graphite}, transparent 28%)`;

/**
 * Temadan bağımsız "kâğıt" renkleri: yazdırılan barkod, indirilen grafik
 * görselinin zemini, e-posta önizlemesinin zemini (e-posta istemcide beyaz
 * açılır).
 */
export const PAPER_COLORS = { paper: '#FFFFFF', ink: '#000000' } as const;

/** Asistan yanıtındaki küçük çubuk grafiğin artı ve eksi renkleri. */
export const ASSISTANT_CHART_COLORS = { positive: '#2F6FDF', negative: '#C0504D' } as const;

/** Takvim gövdesinde gün sütunlarını ayıran ince çizgiler. */
export const columnStripes = (line: string, span: number) => `repeating-linear-gradient(to right, ${line} 0 1px, transparent 1px calc(100% / ${span}))`;

/** Salon krokisinde döşeme, mobilya ve hesap durumu renkleri. */
export const floorPalette = {
  light: {
    floor: '#f8f5ef', wall: '#bfb8ae', grout: '#69532d0d', chair: '#e7dac8', frame: '#d4c4af',
    bill: { bg: '#eaf2ff', fg: '#215bb1', border: '#5584ce' },
  },
  dark: {
    floor: '#252425', wall: '#514d49', grout: '#ffffff08', chair: '#61554c', frame: '#786b60',
    bill: { bg: '#1c304e', fg: '#a2c8ff', border: '#739fe0' },
  },
  leaf: '#52795c', leafLight: '#80a378', leafShadow: '#0002', frameShadow: '#20130124',
  edgeShadow: '#20130112', planShadow: '#2113001a', cardShadow: '#2113000a',
} as const;
export const floorTiles = (tile: string) => `linear-gradient(${tile} 1px, transparent 1px), linear-gradient(90deg, ${tile} 1px, transparent 1px)`;
export const loginShade = 'linear-gradient(180deg, rgba(0,0,0,.58), transparent 45%, rgba(0,0,0,.76))';
