import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type { Ticket } from '../../lib/pos';
import { PromoDialog } from './PromoDialogs';

const ticket = { id: 't1', number: 5, tableName: null, total: 20_000, promotions: [] } as unknown as Ticket;

it('kesintide kupon kodu girilemez, neden yazar; bağlantı varken kod gönderilir', async () => {
  const run = vi.fn(async () => true);
  const view = (offline: boolean) => <PromoDialog ticket={ticket} load={async () => []} run={run} offline={offline} onClose={() => {}} />;
  const { rerender } = render(view(true));
  expect(await screen.findByText(/Bağlantı yokken kupon kodu girilemez/)).toBeInTheDocument();
  expect(screen.getByLabelText('Kupon kodu')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Kuponu uygula' })).toBeDisabled();
  rerender(view(false));
  expect(screen.queryByText(/Bağlantı yokken kupon kodu girilemez/)).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Kupon kodu'), 'abcde-23456{Enter}');
  expect(run).toHaveBeenCalledWith({ type: 'APPLY_PROMOTION', couponCode: 'ABCDE-23456' }, expect.any(String));
});
