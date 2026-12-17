import { fireEvent, render, screen } from '@testing-library/react';
import { test, expect } from 'vitest';
import { DemoReports, summarizeDay } from './DemoReports';

const closedAt = '2026-10-20T21:01:00Z';
const lines = [{ name: 'Latte', quantity: 1, total: 12000 }];
const ticket = {
  status: 'PAID', closedAt, closedByName: 'Ali', total: 12000, remaining: 0, orderType: 'DINE_IN', lines,
  payments: [
    { status: 'VOIDED', name: 'Kart', amount: 12000, tip: 2000 },
    { status: 'SUCCESS', name: 'Kart', amount: 9000, tip: 1500 },
    { status: 'SUCCESS', name: 'Nakit', amount: 3000 },
  ],
};
const order = {
  status: 'DELIVERED', timeline: [{ at: '2026-10-20T20:50:00Z' }, { at: closedAt, by: 'Ece' }],
  orderType: 'DELIVERY', total: 12000, collected: true, paymentChannel: 'CASH', lines,
};
const records = {
  tickets: [ticket, { ...ticket, status: 'OPEN', remaining: 3000 }],
  orders: [order, { ...order, status: 'FAILED' }, { ...order, status: 'READY', paymentChannel: 'ONLINE' }],
};

test('Gece yarısı, parçalı ödeme, geri alma, açık paket ve başarısız teslimat', () => {
  expect(summarizeDay(records, '2026-10-20').sales).toBe(0);
  const report = summarizeDay(records, '2026-10-21');
  expect(report).toMatchObject({ sales: 2, total: 24000, cancelled: 1, open: 2, outstanding: 3000, tips: 1500 });
  expect(report.groups.methods.get('Nakit')).toMatchObject({ count: 2, amount: 15000 });
  expect(report.groups.methods.get('Kart')).toMatchObject({ count: 1, amount: 9000, tip: 1500 });
  expect(report.groups.products.get('Latte')).toMatchObject({ count: 2, amount: 24000 });
  expect(report.groups.staff.get('Ece')).toMatchObject({ count: 1, amount: 12000 });
});

test('Örnek rapor personel ve ödeme sekmelerinde kapanışı gösterir', () => {
  const at = new Date().toISOString();
  sessionStorage.setItem('rc6-state', JSON.stringify({ tickets: [{ ...ticket, closedAt: at }] }));
  render(<DemoReports />);
  fireEvent.click(screen.getByRole('tab', { name: 'Personel' }));
  expect(screen.getByText('Ali')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Ödemeler' }));
  expect(screen.getByText('Kart')).toBeVisible();
  fireEvent.click(screen.getByText('Dün'));
  expect(screen.getByText(/tamamlanmış satış yok/)).toBeVisible();
  sessionStorage.removeItem('rc6-state');
});
