/**
 * Taş zemin, beyaz kutu, mürekkep gezinme alanı ve tek vurgu rengi safran
 * (docs/tasarim-dili.md). Safranın üstündeki yazı her zaman mürekkeptir;
 * safran açık zeminde yazı ya da ince çizgi olmaz.
 */
export const brandColors = {
  ink: '#16262C',
  ink2: '#2D4048',
  ink3: '#42575F',
  onInk: '#FFFFFF',
  onInk2: '#B3C1C5',
  night: '#0A1113',
  stone: '#EFEEEA',
  saffron: '#FFC233',
  saffronPressed: '#EDA90C',
  saffronSoft: '#FFF0C9',
  saffronNight: '#4A3B14',
} as const;

// Saydam görseller JPEG'e çevrilirken zemin, seçili temadan bağımsız kalır.
export const JPEG_MATTE = '#FFFFFF';

export const demoColors = { background: brandColors.saffronSoft, text: brandColors.ink } as const;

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
  bg: brandColors.stone,
  surface: '#FFFFFF',
  surface2: brandColors.stone,
  line: '#DCDBD5',
  line2: '#C6C5BD',
  controlLine: '#737F83',
  ink: brandColors.ink,
  ink2: '#596468',
  ink3: '#596468',
  accent: brandColors.ink,
  accentSoft: '#E6E5DF',
  series1: brandColors.ink,
  series0: '#737F83',
  good: brandColors.ink,
  goodSoft: '#E6E5DF',
  warn: brandColors.ink,
  warnSoft: brandColors.saffronSoft,
  crit: '#A3271B',
  critSoft: '#F7E4DF',
  button: brandColors.saffron,
  buttonText: brandColors.ink,
};

export const darkTokens: DesignTokens = {
  bg: '#111A1D',
  surface: '#1D2A2E',
  surface2: '#162124',
  line: '#314147',
  line2: '#42575F',
  controlLine: '#85959B',
  ink: '#F1F3F3',
  ink2: '#A5B2B6',
  ink3: '#A5B2B6',
  accent: '#F1F3F3',
  accentSoft: '#2D3D43',
  series1: brandColors.saffron,
  series0: '#85959B',
  good: '#F1F3F3',
  goodSoft: '#2D3D43',
  warn: brandColors.saffron,
  warnSoft: brandColors.saffronNight,
  crit: '#FFA597',
  critSoft: '#4A2420',
  button: brandColors.saffron,
  buttonText: brandColors.ink,
};

export type ColorMode = 'light' | 'dark';

export const tokensFor = (mode: ColorMode): DesignTokens => (mode === 'dark' ? darkTokens : lightTokens);

/** Koyu gezinme alanı: açık görünümde mürekkep, koyu görünümde sayfadan daha koyu. */
export const navTokens = (mode: ColorMode): DesignTokens => ({
  ...darkTokens,
  bg: mode === 'dark' ? brandColors.night : brandColors.ink,
  surface: mode === 'dark' ? brandColors.night : brandColors.ink,
  surface2: mode === 'dark' ? '#233136' : brandColors.ink2,
  line: mode === 'dark' ? '#233136' : brandColors.ink2,
  line2: brandColors.ink3,
  ink: brandColors.onInk,
  ink2: brandColors.onInk2,
  ink3: brandColors.onInk2,
  accent: brandColors.onInk,
  accentSoft: mode === 'dark' ? '#233136' : brandColors.ink2,
});

/** Bir bütünün payları (ödeme türü, ürün): yan yana dilimler açıklık farkıyla ayrılır. */
export const shareScale = (mode: ColorMode): readonly string[] => mode === 'dark'
  ? [brandColors.saffron, '#7F8F95', '#F1F3F3', '#C9A24A', '#637880', '#A5B2B6']
  : [brandColors.ink, brandColors.saffron, '#737F83', '#C6C5BD', '#42575F', '#B98A1E'];

/** İkiden çok seride ek kategoriler için komşu tonları birbirinden uzak tut. */
export const extraSeriesColor = (mode: ColorMode, index: number) =>
  `hsl(${(30 + index * 137.5) % 360}, 60%, ${mode === 'dark' ? 66 : 38}%)`;

/**
 * Yazı ailesi: Onest (Latin, Türkçe ve Kiril), Arapçada Noto Sans Arabic.
 * İkisi de `design/font` içinden gelir; sonrası dosya yüklenene kadarki yedektir.
 */
export const FONT_BODY = '"Onest Variable", "Noto Sans Arabic Variable", system-ui, -apple-system, "Segoe UI", Roboto, Tahoma, Arial, sans-serif';
export const FONT_DISPLAY = FONT_BODY;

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
export const loyaltyCardInk = (bg: string) => contrastRatio(bg, brandColors.onInk) >= 4.5 ? brandColors.onInk : '#000000';

/** TV'de şubenin seçtiği tema ve mutfak ekranında yerel gece kipi panel temasından bağımsızdır. */
export const POS_BOARD_COLORS: Record<string, { bg: string; ink: string; ready: string }> = {
  DARK: { bg: '#101820', ink: '#F4F6F9', ready: '#69EDA1' },
  LIGHT: { bg: '#FAFAFA', ink: '#172536', ready: '#006741' },
  CONTRAST: { bg: '#000000', ink: '#FFFFFF', ready: '#FFFF00' },
  BLUE_ORANGE: { bg: '#092d56', ink: '#f9fbff', ready: '#ffae54' },
  WARM: { bg: '#fff2df', ink: '#47200e', ready: '#a63309' },
  BRAND: { bg: brandColors.ink, ink: brandColors.onInk, ready: brandColors.saffron },
};
/** Numaratörde sipariş türü rozetlerinin varsayılan renkleri, rozet yazısı ve logodan renk önerisinin sabitleri. */
export const POS_BOARD_BADGE_COLORS = {
  TAKEAWAY: '#E07A1F', DINE_IN: '#2E9E6B', DELIVERY: '#7C5CE0', KIOSK: '#2F7FD8', ink: '#FFFFFF',
} as const;
export const POS_BOARD_SUGGEST = {
  white: '#FFFFFF', black: '#000000', ready: '#FFD166',
} as const;
export const POS_KDS_NIGHT = {
  bg: darkTokens.bg, surface: darkTokens.surface, ink: darkTokens.ink, accent: brandColors.saffron,
} as const;

/**
 * Satış ekranı (POS-1) kategori ve ürün düğmesi renkleri: koyu yazıyla değil,
 * beyaz yazıyla okunacak orta tonlar (her biri beyaza karşı 4.5:1 üstü).
 * Seçilen renk sunucuda #RRGGBB olarak saklanır.
 */
export const POS_TILE_COLORS = ['#1F5FBF', '#0F7A2E', '#B42318', '#8A5300', '#6D28D9', '#0E7490', '#BE185D', '#5C5A55'] as const;

/**
 * Kasada hata ve sonuç renksizdir: ne olduğu ve ne yapılacağı yazıyla
 * söylenir, dikkat isteyen satır açık safran zemindedir. Panelde silme ve
 * hata için kırmızı kalır (bkz. `crit`).
 */
export const registerTokens = (mode: ColorMode): DesignTokens => mode === 'dark'
  ? { ...darkTokens, crit: darkTokens.ink, critSoft: brandColors.saffronNight }
  : { ...lightTokens, crit: lightTokens.ink, critSoft: brandColors.saffronSoft };

export const registerActions = {
  ticketDark: darkTokens.surface, ticketLight: lightTokens.surface,
  panel: brandColors.ink, ink: brandColors.ink, cash: brandColors.saffron, card: brandColors.stone, payment: brandColors.saffron,
} as const;

/** Görselin üstündeki yazı, geçişsiz koyu şeritte durur. */
export const customerDisplayColors = {
  background: brandColors.ink, light: '#ffffff', dark: '#000000',
  header: '#16262CD9', caption: '#16262CD9',
} as const;

/** Fotoğraf üzerindeki beyaz menü ve başlık için düz koyu örtü. */
export const storefrontShade = '#16262C73';

/**
 * Temadan bağımsız "kâğıt" renkleri: yazdırılan barkod, indirilen grafik
 * görselinin zemini, e-posta önizlemesinin zemini (e-posta istemcide beyaz
 * açılır).
 */
export const PAPER_COLORS = { paper: '#FFFFFF', ink: '#000000' } as const;

/** Asistan yanıtındaki küçük çubuk grafiğin artı ve eksi renkleri. */
export const ASSISTANT_CHART_COLORS = { positive: '#737F83', negative: '#B5493D' } as const;

/** Takvim gövdesinde gün sütunlarını ayıran ince çizgiler. */
export const columnStripes = (line: string, span: number) => `repeating-linear-gradient(to right, ${line} 0 1px, transparent 1px calc(100% / ${span}))`;

/** Salon krokisinde döşeme, mobilya ve hesap durumu renkleri. */
export const floorPalette = {
  light: {
    floor: brandColors.stone, wall: '#C6C5BD', grout: '#16262c0a', chair: '#DCDBD5', frame: '#C6C5BD',
    bill: { bg: brandColors.saffron, fg: brandColors.ink, border: brandColors.saffronPressed },
  },
  dark: {
    floor: '#162124', wall: '#42575F', grout: '#ffffff08', chair: '#314147', frame: '#42575F',
    bill: { bg: brandColors.saffron, fg: brandColors.ink, border: brandColors.saffronPressed },
  },
  leaf: '#737F83', leafLight: '#A5B2B6', leafShadow: '#0002', frameShadow: '#16262c24',
  edgeShadow: '#16262c12', planShadow: '#16262c1a', cardShadow: '#16262c0a',
} as const;
export const floorTiles = (tile: string) => `linear-gradient(${tile} 1px, transparent 1px), linear-gradient(90deg, ${tile} 1px, transparent 1px)`;
