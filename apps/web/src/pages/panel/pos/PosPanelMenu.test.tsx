import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { contrastRatio, registerTokens } from '../../../design/tokens';
import { setLanguage } from '../../../i18n';
import { POS_PATHS } from '../../../lib/posPanel';
import { PosPanelMenu, posSections } from './PosPanelMenu';
import { POS_NAV_GROUP } from './posNav';

const links = POS_NAV_GROUP.items;

afterEach(() => setLanguage('tr', { remember: false }));

it('her yönetim bağlantısı tam bir gruptadır, kasa kısayolu ayrıdır', () => {
  const paths = posSections(links).flatMap(s => s.items.map(i => i.to));
  expect(paths.sort()).toEqual(links.map(i => i.to).filter(path => path !== POS_PATHS.screen).sort());
});

it('alt sayfanın bölümü açılır, onay geçmişi tek etkin bağlantıdır', () => {
  const clicked = vi.fn();
  render(<MemoryRouter initialEntries={[POS_PATHS.approvals]}>
    <PosPanelMenu items={links} onNavigate={clicked}>Genel bakış</PosPanelMenu>
  </MemoryRouter>);
  const nav = within(screen.getByRole('navigation', { name: 'Satış ekranı' }));
  expect(nav.getByRole('link', { current: 'page' })).toHaveTextContent('Onay geçmişi');
  fireEvent.click(nav.getByRole('button', { name: 'Paket servis' }));
  expect(nav.queryByText('Onay geçmişi')).toBeNull();
  fireEvent.click(nav.getByRole('link', { name: 'Teslimat ayarları' }));
  expect(clicked).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Tüm modüller' }));
  expect(screen.getByText('Genel bakış')).toBeVisible();
});

it('yetkisi olmayan grupları ve kasa kısayolunu göstermez; panel dilini izler', async () => {
  await setLanguage('en', { remember: false });
  render(<MemoryRouter initialEntries={[POS_PATHS.catalog + '/urun/1']}>
    <PosPanelMenu items={links.filter(i => i.to === POS_PATHS.catalog)} onNavigate={vi.fn()}>Overview</PosPanelMenu>
  </MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Menu and pricing' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByText('Delivery')).toBeNull();
  expect(screen.getByRole('navigation', { name: 'Point of sale' })).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', POS_PATHS.catalog);
});

it.each(['light', 'dark'] as const)('%s temada etkin menü ve kasa düğmesi AA eşiğini geçer', mode => {
  const t = registerTokens(mode);
  expect(contrastRatio(t.accent, t.accentSoft)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(t.buttonText, t.button)).toBeGreaterThanOrEqual(4.5);
});
