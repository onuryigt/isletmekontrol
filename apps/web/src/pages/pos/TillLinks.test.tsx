import { screen, within } from '@testing-library/react';
import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { TicketMenuDialog } from './OpsMenus';
import { TillLinkRow, TillLinksContext } from './TillLinkRow';
import type { Ticket } from '../../lib/pos';

const ticket = { id: 't1', number: 4, tableName: 'Bahçe 3', lines: [], payments: [], paidTotal: 1000, tableId: 'm', promotions: [], total: 5000 } as unknown as Ticket;
const show = (links?: { name: string; url: string }[], blocked: string | null = null) => {
  const onClose = vi.fn();
  render(<TicketMenuDialog ticket={ticket} ops={null} tableSales={false} canAssignWaiter={false} canUseLoyalty={false} links={links} blocked={blocked} onPick={() => undefined} onClose={onClose} />);
  return onClose;
};

it('bağlantı düğmesi adisyonun bilgisiyle açılır, menü kapanır', () => {
  const onClose = show([{ name: 'Kurye takip', url: 'https://kurye.example/?no={adisyon}&t={tutar}' }, { name: 'Sadakat', url: 'sadakat://ac?m={masa}' }], 'Bağlantı yok');
  const group = within(screen.getByRole('group', { name: 'Bağlantılar' }));
  const site = group.getByRole('link', { name: 'Kurye takip' });
  expect(site).toHaveAttribute('href', 'https://kurye.example/?no=4&t=40.00');
  expect(site).toHaveAttribute('target', '_blank');
  expect(site).toHaveAttribute('rel', 'noopener noreferrer');
  const app = group.getByRole('link', { name: 'Sadakat' });
  expect(app).toHaveAttribute('href', 'sadakat://ac?m=Bah%C3%A7e%203');
  expect(app).not.toHaveAttribute('target');
  app.addEventListener('click', (e) => e.preventDefault());
  fireEvent.click(app);
  expect(onClose).toHaveBeenCalledOnce();
});

it('bağlantı yoksa ya da adres güvenli değilse hiçbir şey görünmez', () => {
  show([{ name: 'Kötü', url: 'javascript:alert(1)' }]);
  expect(screen.queryByRole('group', { name: 'Bağlantılar' })).toBeNull();
  expect(screen.queryByText('Kötü')).toBeNull();
});

it('düğme yalnız seçildiği ekranda, seçilen renk ve boyla görünür', () => {
  const links = [
    { name: 'Hakem', url: 'https://hakem.example/{kimlik}', screens: ['REFUND' as const, 'CLOSED' as const], color: '#1E7D4F', wide: true },
    { name: 'Menüde', url: 'https://menu.example' },
  ];
  const at = (screen: 'PAYMENT' | 'DISCOUNT' | 'REFUND' | 'CLOSED') => <TillLinksContext.Provider value={links}><TillLinkRow screen={screen} ticket={ticket} /></TillLinksContext.Provider>;
  const { rerender } = render(at('REFUND'));
  expect(screen.getAllByRole('link')).toHaveLength(1);
  const link = screen.getByRole('link', { name: 'Hakem' });
  expect(link).toHaveAttribute('href', 'https://hakem.example/t1');
  expect(link).toHaveStyle({ backgroundColor: '#1E7D4F', minHeight: '64px' });
  rerender(at('CLOSED'));
  expect(screen.getByRole('link', { name: 'Hakem' })).toBeVisible();
  for (const other of ['PAYMENT', 'DISCOUNT'] as const) {
    rerender(at(other));
    expect(screen.queryByRole('group')).toBeNull();
  }
});

it('iptal edilmiş adisyonda kalan tutar sıfırdır', () => {
  render(<TillLinksContext.Provider value={[{ name: 'Site', url: 'https://x.example/{tutar}', screens: ['CLOSED'] }]}><TillLinkRow screen="CLOSED" ticket={{ ...ticket, status: 'CANCELLED' }} /></TillLinksContext.Provider>);
  expect(screen.getByRole('link', { name: 'Site' })).toHaveAttribute('href', 'https://x.example/0.00');
});
