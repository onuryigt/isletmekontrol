import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { Button, ThemeProvider } from '@mui/material';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BrandMark } from './BrandMark';
import { ColorModeButton } from '../components/ColorModeButton';
import { ColorModeSwitch } from '../components/ColorModeSwitch';
import { Meter, StatTile, StatusBadge } from '../components/ui';
import { COLOR_PREF_KEY, ColorModeProvider, useColorMode } from '../lib/colorMode';
import { fmtMoneyWhole, fmtPct, fmtSignedPct } from '../lib/format';
import { makeTheme } from '../theme';
import {
  brandColors, contrastRatio, darkTokens, type DesignTokens, FONT_BODY, FONT_DISPLAY, lightTokens,
  navTokens, POS_BOARD_COLORS, POS_KDS_NIGHT, registerActions, registerTokens, shareScale, tableFills,
} from './tokens';

const MODES: [string, DesignTokens][] = [
  ['açık', lightTokens],
  ['koyu', darkTokens],
  ['kasa açık', registerTokens('light')],
  ['kasa koyu', registerTokens('dark')],
];

describe('tasarım tokenları', () => {
  it.each(MODES)('%s temada metin renkleri zeminde okunur (WCAG AA 4.5:1)', (_, t) => {
    for (const bg of [t.bg, t.surface, t.surface2, t.accentSoft]) {
      for (const fg of [t.ink, t.ink2, t.ink3, t.accent, t.good, t.crit, t.warn]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      for (const fg of [t.controlLine, t.series0, t.series1]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(t.buttonText, t.button)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(MODES)('%s temada durum yazıları kendi açık zemininde okunur', (_, t) => {
    expect(contrastRatio(t.good, t.goodSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.warn, t.warnSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.crit, t.critSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.accent, t.accentSoft)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s panel ve kasada marka, etkileşim ve durumlar aynı standardı izler', (mode) => {
    const theme = makeTheme(mode);
    const {palette, typography} = theme;
    const kasa = makeTheme(mode, registerTokens(mode)).palette;
    expect(kasa.primary.main).toBe(registerTokens(mode).ink);
    // Kasada hata renksizdir; panelde silme ve hata mürekkepten ayrılır.
    expect(kasa.error.main).toBe(registerTokens(mode).ink);
    expect(palette.error.main).not.toBe(palette.primary.main);
    expect(contrastRatio(kasa.primary.dark, kasa.primary.contrastText)).toBeGreaterThanOrEqual(4.5);
    expect(palette.primary.main).toBe(mode === 'dark' ? darkTokens.ink : brandColors.ink);
    expect(typography.fontFamily).toBe(FONT_BODY);
    expect(typography.h1.fontFamily).toBe(FONT_DISPLAY);
    for (const color of [palette.primary, palette.secondary, palette.error, palette.warning, palette.success, palette.info]) {
      expect(contrastRatio(color.main, color.contrastText)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(palette.primary.dark, palette.primary.contrastText)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s temada ana düğme ve basılı hali zeminle karşıtlık oluşturur', (mode) => {
    render(<ThemeProvider theme={makeTheme(mode)}><Button variant="contained">Kaydet</Button></ThemeProvider>);
    const t = mode === 'dark' ? darkTokens : lightTokens;
    const button = screen.getByRole('button', { name: 'Kaydet' });
    expect(button).toHaveStyle({ color: t.buttonText, backgroundColor: t.button, borderRadius: '9999px' });
    expect(contrastRatio(t.button, t.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.buttonText, t.buttonPressed)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s temada seçili düğmede de yazı ve dolgu birlikte değişir', (mode) => {
    const { ds } = makeTheme(mode).palette;
    render(<ThemeProvider theme={makeTheme(mode)}><Button variant="contained" aria-pressed>Açık</Button><Button variant="contained" aria-current="page">Görevler</Button></ThemeProvider>);
    for (const name of ['Açık', 'Görevler']) expect(screen.getByRole('button', { name })).toHaveStyle({ backgroundColor: ds.ink, color: mode === 'dark' ? brandColors.ink : '#FFFFFF' });
  });

  it('safran açık zeminde yazı rengi olmaz', () => {
    for (const t of [lightTokens, registerTokens('light')]) {
      const { ink, ink2, ink3, accent, good, crit, warn } = t;
      expect([ink, ink2, ink3, accent, good, crit, warn]).not.toContain(brandColors.saffron);
    }
  });

  it.each(['light', 'dark'] as const)('%s görünümde menünün yazıları ve bulunulan sayfa okunur', (mode) => {
    const nav = navTokens(mode);
    expect(nav.bg).toBe(mode === 'dark' ? darkTokens.bg : lightTokens.bg);
    for (const bg of [nav.bg, nav.surface2, nav.accentSoft]) for (const fg of [nav.ink, nav.ink2]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(brandColors.ink, brandColors.saffron)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s görünümde pay şeridinin komşu dilimleri birbirinden ayrılır', (mode) => {
    const scale = shareScale(mode);
    expect(new Set(scale).size).toBe(scale.length);
    scale.slice(1).forEach((c, i) => expect(contrastRatio(c, scale[i])).toBeGreaterThanOrEqual(1.5));
  });

  it.each(['light', 'dark'] as const)('%s temada pasif eylemin yazısı okunur ve dolgu etkin eylemden ayrıdır', (mode) => {
    const theme = makeTheme(mode);
    render(<ThemeProvider theme={theme}><Button disabled variant="contained">Kaydet</Button></ThemeProvider>);
    const button = screen.getByRole('button', {name: 'Kaydet'});
    expect(button).toBeDisabled();
    expect(button).toHaveStyle({ color: theme.palette.ds.ink2, backgroundColor: theme.palette.ds.surface2 });
  });

  it.each(['light', 'dark'] as const)('%s görünümde masa kutusunun yazıları okunur, dolu masa boş masadan ayrılır', (mode) => {
    const fills = tableFills[mode];
    for (const { bg, fg, sub } of Object.values(fills)) {
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(sub, bg)).toBeGreaterThanOrEqual(4.5);
    }
    // Pastel dolguya ek olarak masa kenarı da ayrışır.
    expect(new Set(Object.values(fills).map(x => x.bg)).size).toBe(3);
    expect(contrastRatio(fills.busy.border, fills.empty.bg)).toBeGreaterThanOrEqual(3);
    if (mode === 'light') {
      expect(fills.busy.bg).toBe('#DCF1E5');
      expect(fills.bill.bg).toBe('#FFEDB3');
    }
  });

  it('ödeme, mutfak ve sipariş ekranında tutar ve durumlar kolayca okunur', () => {
    for (const tint of [registerActions.cash, registerActions.card, registerActions.payment]) {
      expect(contrastRatio(tint, registerActions.ink)).toBeGreaterThanOrEqual(4.5);
    }
    const board = POS_BOARD_COLORS.BRAND;
    expect(board.ready).toBe(brandColors.saffron);
    expect(contrastRatio(board.ready, board.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(POS_KDS_NIGHT.accent, POS_KDS_NIGHT.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('temalar tokenları palete taşır', () => {
    expect(makeTheme('light').palette.background.default).toBe(lightTokens.bg);
    expect(makeTheme('dark').palette.background.default).toBe(darkTokens.bg);
    expect(makeTheme('dark').palette.ds.ink).toBe(darkTokens.ink);
    expect(makeTheme('light').palette.primary.main).toBe(lightTokens.ink);
  });
});

/** Ekran dosyalarında sabit renk yazılmaz: renkler tokenlardan gelir. */
describe('görünüm kuralları (docs/tasarim-dili.md)', () => {
  const root = join(__dirname, '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(root);
  const rel = (f: string) => f.slice(root.length + 1).replace(/\\/g, '/');
  /** Kuralı bozan satırlar; açıklama satırları sayılmaz. */
  const offenders = (pattern: RegExp, skip: (file: string, line: string) => boolean = () => false) => files.flatMap((f) =>
    readFileSync(f, 'utf8').split('\n')
      .map((line, i) => ({ line, at: `${rel(f)}:${i + 1}` }))
      .filter(({ line }) => pattern.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line) && !skip(rel(f), line))
      .map(({ at }) => at));
  // Tanıtım sitesi kendi işinde yenilenecek; burada yalnız logo ve renkler değişti.
  const site = (f: string) => f.startsWith('pages/site/');

  it('kaynak dosyalarda #rrggbb renk yok', () => {
    expect(offenders(/['"`]#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b/, (f) => f === 'design/tokens.ts' || f === 'theme.ts' || f.endsWith('.css'))).toEqual([]);
  });

  it('.css dosyalarında renk değişkenden gelir', () => {
    // Yalnız yedek değer (var(--ad,#renk)) ve misafirin seçilebilen menü temaları renk taşır.
    const fixed = files.filter((f) => f.endsWith('.css')).flatMap((f) => readFileSync(f, 'utf8').split('\n')
      .map((line, i) => ({ line: line.replace(/var\([^()]*#[0-9a-fA-F]{3,8}\)/g, ''), raw: line, at: `${rel(f)}:${i + 1}` }))
      .filter(({ line, raw }) => /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(line) && !/^\.p7\.(dark|olive|sea|spice) /.test(raw))
      .map(({ at }) => at));
    expect(fixed).toEqual([]);
  });

  it('renk geçişi yok (saat çizgisi deseni dışında)', () => {
    expect(offenders(/gradient\(/, (f, line) => site(f) || (f === 'design/tokens.ts' && /export const columnStripes /.test(line)))).toEqual([]);
  });

  it('eski neon nane, turuncu ve mor geri gelmez', () => {
    expect(offenders(/#(00F5B8|00DCA5|006E51|91FADA|56FACA|72FFDB|063B2B|062A20|FF7824|FFAE7C)\b|\b(mint|deepMint|mandarin)\b/i)).toEqual([]);
  });

  it('DESIGN.md ve uygulama açılış renkleri ortak temayı izler', () => {
    const guide = readFileSync(join(root, '../../../DESIGN.md'), 'utf8');
    const colors = (label: string) => guide.split('\n')
      .find((line) => line.split('|')[1]?.trim() === label)?.toUpperCase().match(/#[A-F0-9]{6}\b/g);
    expect(colors('Ana düğme ve yazısı')).toEqual([
      lightTokens.button, lightTokens.buttonText, darkTokens.button, darkTokens.buttonText,
    ]);
    expect(colors('Dolu masa')).toEqual([tableFills.light.busy.bg, tableFills.dark.busy.bg]);
    expect(colors('Hesap istendi')).toEqual([tableFills.light.bill.bg, tableFills.dark.bill.bg]);
    for (const name of ['manifest', 'satis', 'uye']) {
      const manifest = JSON.parse(readFileSync(join(root, '../public', `${name}.webmanifest`), 'utf8'));
      expect(manifest.background_color.toUpperCase()).toBe(lightTokens.bg);
      expect(manifest.theme_color.toUpperCase()).toBe(lightTokens.bg);
    }
  });

  it('Windows kabukları ve sunucu sayfaları eski neon rengi taşımaz; yazı lisansı derlemeye girer', () => {
    const repo = join(root, '../../..');
    const shells = readdirSync(join(repo, 'apps')).filter((d) => d.startsWith('windows-'))
      .flatMap((d) => readdirSync(join(repo, 'apps', d)).filter((n) => /\.(cs|py)$/.test(n)).map((n) => join(repo, 'apps', d, n)));
    expect(shells.length).toBeGreaterThan(3);
    for (const file of [...shells, join(repo, 'deploy/private-rc6/login.html'), join(repo, 'deploy/roofpos/status/index.html')])
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/\b0, *245, *184\b|#(00F5B8|00DCA5|FF7824)\b/i);
    const build = readFileSync(join(repo, 'apps/windows-pos/build.py'), 'utf8');
    expect(build).toContain('apps/web/src/design/font');
    expect(build).not.toContain('@fontsource');
  });

  it('cam, büyük harfli başlık, parıltı simgesi ve eski sabit köşe değerleri yok', () => {
    expect(offenders(/backdropFilter|backdrop-filter/, site)).toEqual([]);
    // Büyük harf yalnız elle yazılan kodlarda (monospace kutular) ve ay adının ilk harfinde.
    expect(offenders(/textTransform: 'uppercase'|text-transform: *uppercase/, (_file, line) => /monospace|first-letter|autoCapitalize/.test(line))).toEqual([]);
    expect(offenders(/AutoAwesome/, site)).toEqual([]);
    expect(offenders(/borderRadius: *'?(99|999)(px)?\b|border-radius: *999?px/, site)).toEqual([]);
    expect(offenders(/Georgia,|fontStyle: 'italic'/, site)).toEqual([]);
  });

  it('kartın ve satırın sol kenarında renkli çizgi yok', () => {
    expect(offenders(/border(Left|InlineStart)(Width)?: *['`]?[34]|border-(left|inline-start): *[34]/)).toEqual([]);
  });

  it('kutunun bir kenarında kalın renkli çizgi ya da iç gölgeden şerit yok', () => {
    const strip = /border(Left|Right|InlineStart|InlineEnd|Top)(Width)?: *(\{[^}]*?)?['"`]?([2-9]|1\d)(px)?\b|border-(left|right|inline-start|inline-end|top)(-width)?: *([2-9]|1\d)(px)?\b|inset *-?([2-9]|1\d)px 0(px)? 0|inset 0(px)? ([2-9]|1\d)px/;
    // Nötr ayırıcı (ds.line, divider) ve grafiğin çizgi örneği renkli kenar sayılmaz; sekmenin alt çizgisi de.
    const neutral = (f: string, line: string) => /ds\.line2?\b|'divider'/.test(line) || f.endsWith('/ProductTimelineChart.tsx');
    // Bugün kalanlar. Liste yalnız kısalır: düzelen dosya buradan silinir, yenisi eklenmez.
    const left = [
      'pages/panel/TimesheetPage.tsx',
      'pages/panel/pos/BulkPriceTab.tsx',
      'pages/panel/pos/PosPreviewTab.tsx',
      'pages/pos/board/BoardView.tsx',
      'pages/pos/delivery/MobileMenu.tsx',
      'pages/pos/kds/KdsPage.tsx',
    ];
    expect(offenders(strip, neutral).map((at) => at.replace(/:\d+$/, '')).sort()).toEqual([...left].sort());
  });

  it('yazı dosyaları ve lisansları ürünle gelir', () => {
    const css = readFileSync(join(root, 'design/font/font.css'), 'utf8');
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(5);
    for (const url of urls) expect(existsSync(join(root, 'design/font', url))).toBe(true);
    expect(css).not.toMatch(/https?:/);
    expect(FONT_BODY.startsWith('"Inter Variable"')).toBe(true);
    expect(urls).toContain('./inter-latin-ext-wght-normal.woff2');
    for (const name of ['Inter-OFL.txt', 'Onest-OFL.txt', 'NotoSansArabic-OFL.txt']) expect(readFileSync(join(root, 'design/font', name), 'utf8')).toContain('SIL Open Font License');
    // Türkçe (ğ, ş, ı, ₺), Kiril ve Arapça aralıkları.
    for (const range of ['U+0100-02BA', 'U+20AD-20C0', 'U+0400-045F', 'U+0600-06FF']) expect(css).toContain(range);
  });
});

describe('biçimler', () => {
  it('Türkçe yüzde ve kuruşsuz para', () => {
    expect(fmtPct(23.25)).toBe('%23,3');
    expect(fmtSignedPct(8.4)).toBe('+%8,4');
    expect(fmtSignedPct(-3)).toBe('-%3');
    expect(fmtSignedPct(null)).toBe('–');
    expect(fmtSignedPct(Infinity)).toBe('–');
    expect(fmtMoneyWhole(18_642_049)).toMatch(/^₺186\.420$/);
  });
});

describe('ortak bileşenler', () => {
  it.each([24, 64])('%i px marka işaretinde sarı fişi korur', size => {
    const { container } = render(<BrandMark size={size} />);
    expect(container.querySelector('path:last-child')).toHaveAttribute('fill', '#FFC233');
  });

  it.each(['light', 'dark'] as const)('%s temada geride işareti uyarı rengindedir', mode => {
    const theme = makeTheme(mode);
    render(<ThemeProvider theme={theme}><StatusBadge status="behind" /></ThemeProvider>);
    expect(screen.getByText('Geride').querySelector('svg')).toHaveStyle({ color: theme.palette.ds.warn });
  });

  it('durum rozeti yazıyla ve biçimle gelir, renk tek başına değil', () => {
    render(<StatusBadge status="behind" />);
    const badge = screen.getByText('Geride');
    expect(badge).toHaveAttribute('data-status', 'behind');
    expect(badge.querySelector('svg')).not.toBeNull();
  });

  it('istatistik kutusu etiket, rakam ve farkı gösterir', () => {
    render(<StatTile label="Adisyon" value="1.284" change="+%5,1" trend="good" note="geçen cumartesiye göre" />);
    const tile = screen.getByRole('region', { name: 'Adisyon' });
    expect(tile).toHaveTextContent('1.284');
    expect(tile).toHaveTextContent('+%5,1');
    expect(tile).toHaveTextContent('geçen cumartesiye göre');
  });

  it('hedef çubuğu taşmaz ve beklenen yeri işaretler', () => {
    render(<Meter label="Günlük hedef" value={250} max={200} expected={0.82} />);
    const bar = screen.getByRole('progressbar', { name: 'Günlük hedef' });
    expect(bar).toHaveAttribute('aria-valuenow', '250');
    expect((bar.firstChild as HTMLElement).style.width || getComputedStyle(bar.firstChild as HTMLElement).width).toBe('100%');
    expect(screen.getByTestId('meter-expected')).toBeInTheDocument();
  });

  it('sıfır hedefte bölme hatası olmaz', () => {
    render(<Meter label="Hedef yok" value={0} max={0} />);
    expect(screen.getByRole('progressbar', { name: 'Hedef yok' })).toBeInTheDocument();
  });
});

describe('görünüm seçimi', () => {
  it('üst çubuktaki düğme menüden seçtirir ve seçimi gösterir', async () => {
    render(
      <ColorModeProvider>
        <ColorModeButton />
        <Mode />
      </ColorModeProvider>,
    );
    const button = screen.getByRole('button', { name: 'Görünüm: Cihaz ayarı' });
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: 'Görünüm' });
    expect(within(menu).getByRole('menuitemradio', { name: 'Cihaz ayarı' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Koyu' }));
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(localStorage.getItem(COLOR_PREF_KEY)).toBe('dark');
    expect(screen.getByRole('button', { name: 'Görünüm: Koyu' })).toBeInTheDocument();
  });

  function Mode() {
    return <span data-testid="mode">{useColorMode().mode}</span>;
  }

  it('varsayılan cihaz ayarı; koyu seçilince saklanır', async () => {
    render(
      <ColorModeProvider>
        <ColorModeSwitch />
        <Mode />
      </ColorModeProvider>,
    );
    expect(screen.getByTestId('mode')).toHaveTextContent('light');
    await userEvent.click(screen.getByRole('button', { name: 'Koyu' }));
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(localStorage.getItem(COLOR_PREF_KEY)).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('saklanan seçimle açılır, bozuk değeri yok sayar', () => {
    localStorage.setItem(COLOR_PREF_KEY, 'dark');
    const { unmount } = render(
      <ColorModeProvider>
        <Mode />
      </ColorModeProvider>,
    );
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    unmount();
    localStorage.setItem(COLOR_PREF_KEY, 'mor');
    render(
      <ColorModeProvider>
        <Mode />
      </ColorModeProvider>,
    );
    expect(screen.getByTestId('mode')).toHaveTextContent('light');
  });
});
