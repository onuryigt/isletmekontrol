import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { badgesOf } from '../../../lib/boardLook';
import { BoardView } from './BoardView';

const columns = {
  queued: [{ ticketId: 'a', number: '108', channel: 'TAKEAWAY' }],
  preparing: [{ ticketId: 'b', number: '105', channel: 'DINE_IN', table: 'Bahçe 4' }],
  ready: [{ ticketId: 'c', number: '103', channel: 'TAKEAWAY' }, { ticketId: 'd', number: '90', expiresAt: '2000-01-01T00:00:00Z' }],
};

it('özel renk, masa adı, rozet ve süresi dolanı süzme', () => {
  const { container } = render(<BoardView title="Kasa TV" columns={columns} now={Date.parse('2027-01-01')}
    look={{ theme: 'DARK', colors: { bg: '#0B1F3A', ink: '#FFFFFF', ready: '#FFB347' }, badges: badgesOf({ placement: 'READY' }) }} />);
  expect(container.firstElementChild).toHaveStyle({ backgroundColor: '#0B1F3A' });
  expect(screen.getByText('Hazırlanıyor').parentElement).toHaveTextContent('105Bahçe 4');
  // Rozet yalnız "Hazır"da.
  expect(screen.getByText('Hazır').parentElement).toHaveTextContent('103Gel-al');
  expect(screen.getByText('Sırada').parentElement).not.toHaveTextContent('Gel-al');
  expect(screen.queryByText('90')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Hazır paket siparişleri' })).toBeNull();
});

it('paket şeridi ve logo', () => {
  render(<BoardView title="Kasa TV" logoUrl="blob:logo" look={{ theme: 'LIGHT' }}
    columns={{ queued: [], preparing: [], ready: [], delivery: [{ ticketId: 'p', number: '104', channel: 'DELIVERY' }] }} />);
  expect(screen.getByRole('region', { name: 'Hazır paket siparişleri' })).toHaveTextContent('104');
  expect(document.querySelector('img')).toHaveAttribute('src', 'blob:logo');
});
