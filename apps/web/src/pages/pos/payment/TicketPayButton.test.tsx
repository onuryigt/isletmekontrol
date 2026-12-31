import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { PayButton } from '../../../lib/posFloor';
import { usePayments, type PaymentDeps } from './usePayments';

const ticket = { id: 'first', version: 5, status: 'OPEN', total: 5000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [] } as unknown as Ticket;
const button: PayButton = { name: 'Öğle', onTicket: true, steps: [
  { type: 'CONFIRM', text: 'Kimlik görüldü mü?' }, { type: 'PAY', paymentMethodId: 'cash', note: 'Personel' }, { type: 'GO', to: 'TABLES' },
] };

/** Satış ekranı gibi: düğmeler adisyonda, ödeme ekranı kapalı. */
function Sale({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <>
    {p.ticketButtons.map(b => <button key={b.button.name} disabled={!!b.disabled} onClick={() => p.startButton(b.button)}>{'Adisyon: ' + b.button.name}</button>)}
    <output aria-label="ekran">{String(p.screenOpen)}</output>
    {p.layer}
  </>;
}

function open(overrides: Partial<PaymentDeps> = {}) {
  const runPay = vi.fn().mockImplementation(async ({ tendered = 5000 }) => ({ ticket: { ...ticket, version: 9, status: 'PAID', paidTotal: 5000,
    payments: [{ id: 'p', kind: 'CASH', paymentMethodId: 'cash', amount: 5000, tendered, change: 0, status: 'SUCCESS' }] }, paymentId: 'p', queued: false }));
  const deps = { api: { drawer: { get: vi.fn().mockResolvedValue({ open: true }) } },
    cashierId: 'm1', methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }], ops: null, staff: { name: 'Kasiyer' },
    server: ticket, settings: { payButtons: [button] }, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run: vi.fn().mockResolvedValue(ticket), runPay, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(), ...overrides,
  } as unknown as PaymentDeps;
  const { rerender } = render(<Sale deps={deps} />);
  return { deps, runPay, update: (patch: Partial<PaymentDeps>) => rerender(<Sale deps={{ ...deps, ...patch }} />) };
}
const shortcut = () => screen.getByRole('button', { name: 'Adisyon: Öğle', hidden: true });
const tap = () => act(async () => { shortcut().click(); shortcut().click(); });

it('adisyondaki düğme ayrıca dokunmadan kendi adımlarına başlar ve bir ödeme alır', async () => {
  const { deps, runPay } = open();
  await tap();
  expect(runPay).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Devam et' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })).getByRole('button', { name: /^Ödemeyi al/ }));
  await waitFor(() => expect(deps.onPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'first' }), 'TABLES'));
  expect(runPay).toHaveBeenCalledTimes(1);
  expect(runPay.mock.calls[0][0]).toMatchObject({ amount: 5000, note: 'Personel', paymentMethodId: 'cash' });
});

it('masada adımlar, masa ödeme durumuna geçtikten sonra başlar', async () => {
  const table = { ...ticket, tableId: 'a' } as Ticket;
  let staged!: (t: Ticket) => void;
  const run = vi.fn(() => new Promise<Ticket>(resolve => { staged = resolve; }));
  const { update } = open({ server: table, run } as unknown as Partial<PaymentDeps>);
  await tap();
  expect(run).toHaveBeenCalledExactlyOnceWith({ type: 'SET_STAGE', stage: 'PAYING' });
  expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull();
  const paying = { ...table, version: 6, payingAt: '2026-12-31T10:00:00Z' } as Ticket;
  await act(async () => { staged(paying); });
  update({ server: paying, run } as unknown as Partial<PaymentDeps>);
  expect(await screen.findByRole('button', { name: 'Devam et' })).toBeVisible();
});

it('masa ödeme durumuna geçerken işlem bir an kuyrukta görünür; düğme yine ilk basışta başlar', async () => {
  const table = { ...ticket, tableId: 'a' } as Ticket;
  let staged!: (t: Ticket) => void;
  const run = vi.fn(() => new Promise<Ticket>(resolve => { staged = resolve; }));
  const sending = { queue: { active: true }, view: table, busy: true, run };
  const { update } = open({ server: table, run } as unknown as Partial<PaymentDeps>);
  await tap();
  update({ ...sending, server: table } as unknown as Partial<PaymentDeps>);
  expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull();
  const paying = { ...table, version: 6, payingAt: '2026-12-31T10:00:00Z' } as Ticket;
  await act(async () => { staged(paying); });
  // Sonuç geldiğinde kuyruk bir çizim daha etkin kalabilir.
  update({ ...sending, server: paying, view: paying } as unknown as Partial<PaymentDeps>);
  update({ server: paying, run } as unknown as Partial<PaymentDeps>);
  expect(await screen.findByRole('button', { name: 'Devam et' })).toBeVisible();
});

it.each<[string, Partial<PaymentDeps>]>([
  ['işlem kuyrukta beklemeye kalırsa', { queue: { active: true }, busy: false }],
  ['kuyruktayken bağlantı kesilirse', { queue: { active: true }, busy: true, online: false }],
  ['kuyruktayken kasiyer değişirse', { queue: { active: true }, busy: true, cashierId: 'm2' }],
] as unknown as [string, Partial<PaymentDeps>][])('%s adımlar sonradan kendiliğinden başlamaz', async (_, patch) => {
  const table = { ...ticket, tableId: 'a' } as Ticket;
  let staged!: (t: Ticket) => void;
  const run = vi.fn(() => new Promise<Ticket>(resolve => { staged = resolve; }));
  const { update, runPay } = open({ server: table, run } as unknown as Partial<PaymentDeps>);
  await tap();
  const paying = { ...table, version: 6, payingAt: '2026-12-31T10:00:00Z' } as Ticket;
  await act(async () => { staged(paying); });
  update({ server: paying, view: paying, run, ...patch } as unknown as Partial<PaymentDeps>);
  update({ server: paying, run } as unknown as Partial<PaymentDeps>);
  await act(async () => undefined);
  expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it.each<[string, Partial<PaymentDeps>]>([
  ['kasiyer değişirse', { cashierId: 'm2' }],
  ['adisyon değişirse', { server: { ...ticket, id: 'other' } as Ticket }],
  ['bağlantı kesilirse', { online: false }],
  ['düğmenin tanımı değişirse', { settings: { payButtons: [{ ...button, steps: button.steps.slice(1) }] } } as unknown as Partial<PaymentDeps>],
])('beklerken %s adımlar sonradan kendiliğinden başlamaz', async (_, patch) => {
  const { update, runPay } = open({ busy: false });
  // Dokunuşla aynı anda gelen başka bir işlem bitene kadar beklenir.
  const table = { ...ticket, tableId: 'a' } as Ticket;
  const run = vi.fn(() => new Promise<Ticket>(() => undefined));
  update({ server: table, run } as unknown as Partial<PaymentDeps>);
  await tap();
  update({ server: table, run, ...patch } as unknown as Partial<PaymentDeps>);
  update({ server: { ...table, payingAt: '2026-12-31T10:00:00Z', version: 6 } as Ticket });
  await act(async () => undefined);
  expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull();
  expect(runPay).not.toHaveBeenCalled();
});

it('ödeme alınamayan adisyonda ekran açılmaz, nedeni söylenir', async () => {
  const { deps } = open({ settings: { payButtons: [button], payRequiresSaved: true }, isDraft: () => true } as unknown as Partial<PaymentDeps>);
  await tap();
  expect(screen.getByLabelText('ekran')).toHaveTextContent('false');
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', text: expect.stringContaining('Kahve') }));
});

it('yalnız işaretli ve bu kişiye açık düğmeler adisyonda görünür', () => {
  open({ ops: { closedPayButtons: ['Müdür'] }, settings: { payButtons: [button, { ...button, name: 'Gizli', onTicket: undefined }, { ...button, name: 'Müdür', roleIds: ['r'] },
    { ...button, name: 'Silinen yöntem', steps: [{ type: 'PAY', paymentMethodId: 'yok' }] }] } } as unknown as Partial<PaymentDeps>);
  expect(screen.getAllByRole('button', { name: /^Adisyon: / }).map(b => b.textContent)).toEqual(['Adisyon: Öğle']);
});
