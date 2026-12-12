import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ColorModeButton } from '../components/ColorModeButton';
import { ColorModeSwitch } from '../components/ColorModeSwitch';
import { Meter, StatTile, StatusBadge } from '../components/ui';
import { COLOR_PREF_KEY, ColorModeProvider, useColorMode } from '../lib/colorMode';
import { fmtMoneyWhole, fmtPct, fmtSignedPct } from '../lib/format';
import { makeTheme } from '../theme';
import { contrastRatio, darkTokens, type DesignTokens, lightTokens } from './tokens';

const MODES: [string, DesignTokens][] = [
  ['açık', lightTokens],
  ['koyu', darkTokens],
];

describe('tasarım tokenları', () => {
  it.each(MODES)('%s temada metin renkleri zeminde okunur (WCAG AA 4.5:1)', (_, t) => {
    for (const bg of [t.bg, t.surface, t.surface2]) {
      for (const fg of [t.ink, t.ink2, t.ink3, t.accent]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(t.buttonText, t.button)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(MODES)('%s temada durum yazıları kendi açık zemininde okunur', (_, t) => {
    expect(contrastRatio(t.good, t.goodSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.warn, t.warnSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.crit, t.critSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t.accent, t.accentSoft)).toBeGreaterThanOrEqual(4.5);
  });

  it('temalar tokenları palete taşır', () => {
    expect(makeTheme('light').palette.background.default).toBe(lightTokens.bg);
    expect(makeTheme('dark').palette.background.default).toBe(darkTokens.bg);
    expect(makeTheme('dark').palette.ds.ink).toBe(darkTokens.ink);
    expect(makeTheme('light').palette.primary.main).toBe(lightTokens.button);
  });
});

/** Ekran dosyalarında sabit renk yazılmaz: renkler tokenlardan gelir. */
describe('sabit renk koruması', () => {
  const root = join(__dirname, '..');
  const allowed = new Set([join(root, 'design', 'tokens.ts'), join(root, 'theme.ts')]);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(root);

  it('kaynak dosyalarda #rrggbb renk yok', () => {
    const offenders = files
      .filter((f) => !allowed.has(f))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) => ({ line, i }))
          .filter(({ line }) => /['"`]#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b/.test(line) || /linear-gradient/.test(line))
          .map(({ i }) => `${f.slice(root.length + 1)}:${i + 1}`),
      );
    expect(offenders).toEqual([]);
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
