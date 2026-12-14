import { fireEvent, render, screen } from '@testing-library/react-native';
import { DrawerSummary } from '../src/screens/manager/DrawerSummary';

it('günün Z ve onay özeti açık adisyonun ödenmeyen tutarına iner', async () => {
  await render(<DrawerSummary rows={[{
    branchId: 'a', timezone: 'Europe/Istanbul', name: 'Deneme', day: '2026-01-10', z: [{ zNo: '12', total: 3000 }], diff: -50,
    closing: 'SUBMITTED', total: 1000, unpaid: 300,
    open: [{ id: 't', name: 'Masa 6', total: 1000, unpaid: 300, openedAt: '2026-01-10T10:30:00Z' }],
  }]}/>);
  expect(screen.getByText(/Onay bekliyor.*Kasa farkı/)).toBeTruthy();
  expect(screen.getByText(/Z 12/)).toBeTruthy();
  await fireEvent.press(screen.getByText(/1 açık adisyon/));
  expect(screen.getByText(/Masa 6 · Kalan/)).toBeTruthy();
});
