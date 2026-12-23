import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { activeItem, itemMatches } from '../../lib/navMenu';
import { NAV_DESCRIPTIONS, navDescription } from '../../lib/navDescriptions';
import { pageIndex } from '../../lib/shellIndex';
import { readBubbleHidden } from '../../components/shell/HelpBubble';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { NAV, NAV_GROUPS, navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
/** Muhasebe izinleri de olan hesap sahibi (sahte hesapta muhasebe izinleri ayrıca verilir). */
function financeOwner() {
  const a = ownerAccess();
  a.permissions = { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT', INVOICE_CREATE: 'ACCOUNT', SUPPORT_CREATE: 'ACCOUNT' } as typeof a.permissions;
  return a;
}

describe('sorgulu menü satırları', () => {
  const groups = [
    {
      id: 'g',
      label: 'G',
      items: [
        { to: '/panel/rapor', label: 'Rapor' },
        { to: '/panel/rapor?sekme=gun', label: 'Günlük' },
        { to: '/panel/rapor?sekme=urun', label: 'Ürün' },
      ],
    },
  ];

  it('sorgulu satır yalnız aynı sorgu değerinde eşleşir', () => {
    expect(itemMatches({ to: '/panel/rapor?sekme=gun' }, '/panel/rapor', '?sekme=gun&from=2027-01-01')).toBe(true);
    expect(itemMatches({ to: '/panel/rapor?sekme=gun' }, '/panel/rapor', '?sekme=urun')).toBe(false);
    expect(itemMatches({ to: '/panel/rapor?sekme=gun' }, '/panel/rapor', '')).toBe(false);
    expect(itemMatches({ to: '/panel/rapor?sekme=gun' }, '/panel/rapor/alt', '?sekme=gun')).toBe(false);
  });

  it('etkin satır: sorgu tutarsa sekme satırı, tutmazsa sayfanın kendi satırı', () => {
    expect(activeItem(groups, '/panel/rapor', '?sekme=urun')?.item.label).toBe('Ürün');
    expect(activeItem(groups, '/panel/rapor', '?sekme=baska')?.item.label).toBe('Rapor');
    expect(activeItem(groups, '/panel/rapor')?.item.label).toBe('Rapor');
  });
});

describe('menü düzeni', () => {
  it('gider, cari ve satış kayıtları tek "Muhasebe" grubunda, kaynak adları alt başlık olur', () => {
    const { groups } = navFor(financeOwner());
    const ids = groups.map((g) => g.id);
    expect(ids).toContain('muhasebe');
    expect(ids).not.toContain('gider');
    expect(ids).not.toContain('cari');
    const muhasebe = groups.find((g) => g.id === 'muhasebe')!;
    expect(muhasebe.label).toBe('Muhasebe');
    const sections = [...new Set(muhasebe.items.map((i) => i.section))];
    expect(sections).toEqual(['Satış kayıtları', 'Gider ve kasa', 'Cari ve fatura']);
    const labels = muhasebe.items.map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['Giderler', 'Faturalar', 'Satış faturaları', 'Alış faturaları']));
    // Muhasebe, ilk üyesinin yerinde: personelden sonra, raporlardan önce.
    expect(ids.indexOf('muhasebe')).toBeGreaterThan(ids.indexOf('personel'));
    expect(ids.indexOf('muhasebe')).toBeLessThan(ids.indexOf('raporlar'));
  });

  it('kaynak gruplar ve kimlikleri korunur (diğer ekipler satırlarını yine `gider` / `cari` grubuna ekler)', () => {
    const src = NAV_GROUPS.map((g) => g.id);
    expect(src).toEqual(expect.arrayContaining(['gider', 'cari', 'satis-kayitlari', 'raporlar']));
  });

  it('raporlar tek grupta, alt başlıklarıyla', () => {
    const raporlar = NAV_GROUPS.find((g) => g.id === 'raporlar')!;
    const byLabel = Object.fromEntries(raporlar.items.map((i) => [i.label, i.section]));
    expect(byLabel).toMatchObject({ 'Satış raporları': 'Satış', 'Gider ve kasa raporları': 'Finans', 'KDV raporları': 'Finans', 'Denetim raporu': 'Operasyon', 'Sadakat raporu': 'Satış', Puantaj: 'Çalışan' });
    // Aynı rapor başka grupta tekrar etmez.
    for (const label of ['Satış raporları', 'Gider ve kasa raporları', 'KDV raporları', 'Denetim raporu', 'Sadakat raporu']) {
      expect(NAV.filter((n) => n.label === label)).toHaveLength(1);
    }
  });

  it('bildirimler sayfası Genel grubunda', () => {
    expect(NAV_GROUPS.find((g) => g.id === 'genel')!.items.map((i) => i.to)).toContain('/panel/bildirimler');
  });

  it('menü sayfalarının açıklaması var (satırdaki `desc` ya da açıklama dosyası)', () => {
    const missing = NAV.filter((n) => !navDescription(n)).map((n) => n.label);
    // Diğer ekiplerin sonradan eklediği satırlar açıklamasız gelebilir; kapsam yüksek kalmalı.
    expect(missing.length / NAV.length).toBeLessThan(0.1);
    expect(Object.values(NAV_DESCRIPTIONS).every((d) => d.length > 5 && d.length <= 80)).toBe(true);
  });

  it('palet dizini açıklamayı ve alt başlığı taşır', () => {
    const entries = pageIndex(navFor(financeOwner()).groups, financeOwner());
    const giderler = entries.find((e) => e.to === '/panel/finans/giderler')!;
    expect(giderler.group).toBe('Muhasebe');
    expect(giderler.section).toBe('Gider ve kasa');
    expect(giderler.desc).toBe(NAV_DESCRIPTIONS['/panel/finans/giderler']);
  });
});

describe('kabukta çizim', () => {
  async function openMenu() {
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    return screen.findByRole('navigation', { name: 'Ana menü' });
  }

  it('sekme satırı etkinken yalnız o satır "bu sayfa" işaretlidir; Muhasebe grubu açılır', async () => {
    renderApp('/panel/finans/faturalar?tur=alis', { ...signedIn, routes: signedInRoutes(financeOwner()) });
    const nav = await openMenu();
    expect(within(nav).getByRole('button', { name: 'Muhasebe' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(nav).getByRole('link', { name: 'Alış faturaları' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Faturalar' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('link', { name: 'Satış faturaları' })).not.toHaveAttribute('aria-current');
  });

  it('palet aramasında sonuçlar menü grubu başlıkları altında, açıklamalarıyla', async () => {
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(financeOwner()) });
    await screen.findByRole('button', { name: 'Menüyü aç' });
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.type(await screen.findByRole('combobox', { name: 'Komut paletinde ara' }), 'gider');
    const list = await screen.findByRole('listbox');
    expect(within(list).getByText('Muhasebe')).toBeInTheDocument();
    expect(within(list).getByText(NAV_DESCRIPTIONS['/panel/finans/giderler']!)).toBeInTheDocument();
    // Klavye sırası görünen sırayla aynı: ilk seçenek ilk başlığın altında.
    const first = within(list).getAllByRole('option')[0]!;
    expect(first).toHaveAttribute('aria-selected', 'true');
  });

  it('yardım balonu sayfanın adını, açıklamasını ve turunu gösterir; gizlenir ve yardım menüsünden geri açılır', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(financeOwner()) });
    await userEvent.click(await screen.findByTestId('help-bubble'));
    const dialog = await screen.findByRole('dialog', { name: 'Kişiler' });
    expect(within(dialog).getByText(NAV_DESCRIPTIONS['/panel/kisiler']!)).toBeInTheDocument();
    expect(within(dialog).getByText('Bu sayfayı göster')).toBeInTheDocument();
    expect(within(dialog).getByText('Bu sayfa için destek talebi')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByText('Balonu gizle'));
    expect(screen.queryByTestId('help-bubble')).not.toBeInTheDocument();
    expect(readBubbleHidden('m-owner')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Yardım menüsü' }));
    await userEvent.click(await screen.findByText('Yardım balonunu göster'));
    expect(await screen.findByTestId('help-bubble')).toBeInTheDocument();
    expect(readBubbleHidden('m-owner')).toBe(false);
  });

  it('yardım balonundaki satırlar kendi sayfasını açar; destek ve öneriye bulunulan sayfa eklenir', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(financeOwner()) });
    const from = encodeURIComponent('/panel/kisiler');
    const place = () => { const l = screen.getByTestId('location'); return l.textContent + l.getAttribute('data-search')!; };
    const pick = async (row: RegExp) => {
      await userEvent.click(await screen.findByTestId('help-bubble'));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: row }));
    };
    await pick(/^Her yerde ara/);
    const search = await screen.findByRole('combobox', { name: 'Komut paletinde ara' });
    await userEvent.type(search, 'kişiler{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    for (const [row, to] of [
      [/^Bu sayfa için destek talebi/, `/panel/destek?yeni=1&sayfa=${from}`],
      [/^Öneri ya da geri bildirim/, `/panel/oneriler?yeni=1&sayfa=${from}`],
      [/^Rehberler/, '/panel/rehberler'],
      [/^Yardım merkezi/, '/panel/yardim'],
    ] as const) {
      cleanup();
      renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(financeOwner()) });
      await pick(row);
      await waitFor(() => expect(place()).toBe(to));
    }
  });

  it('telefonda yardım simgesi kısa listeyi açar; destek talebine götürür, gizlenir', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
    try {
      const { unmount } = renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(financeOwner()) });
      await userEvent.click(await screen.findByTestId('help-bubble-phone'));
      expect(screen.queryByTestId('help-bubble')).not.toBeInTheDocument();
      const sheet = await screen.findByRole('dialog', { name: 'Kişiler' });
      expect(within(sheet).getByText('Bu sayfayı göster')).toBeInTheDocument();
      expect(within(sheet).getByText('Öneri gönder')).toBeInTheDocument();
      expect(within(sheet).getByText('Her yerde ara')).toBeInTheDocument();
      expect(within(sheet).queryByText(/Rehberler|Yardım merkezi/)).not.toBeInTheDocument();
      await userEvent.click(within(sheet).getByText('Destek talebi'));
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/destek'));
      expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?yeni=1&sayfa=${encodeURIComponent('/panel/kisiler')}`);
      unmount();

      renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(financeOwner()) });
      await userEvent.click(await screen.findByTestId('help-bubble-phone'));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kişiler' })).getByText('Balonu gizle'));
      expect(screen.queryByTestId('help-bubble-phone')).not.toBeInTheDocument();
      expect(readBubbleHidden('m-owner')).toBe(true);
    } finally {
      window.matchMedia = original;
    }
  });

  it('yardım balonundan sayfa turu başlar', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    await userEvent.click(await screen.findByTestId('help-bubble'));
    await userEvent.click(await screen.findByText('Bu sayfayı göster'));
    // Balon kapanır, turun ilk adımı açılır.
    await waitFor(() => expect(document.getElementById('tour-title')).toBeInTheDocument());
    expect(screen.queryByText('Balonu gizle')).not.toBeInTheDocument();
  });
});
