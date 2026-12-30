import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type { Ticket } from '../../lib/pos';
import { PriceDialog } from './DiscountDialog';
import { PromoDialog } from './PromoDialogs';
import { LanguageScope } from './terminalLanguage';
import { translate } from './terminalWords';
import { undoTexts } from './useTicketOps';

const ticket = { id: 't1', number: 5, tableName: null, total: 20_000, promotions: [] } as unknown as Ticket;

it('kesintide kupon kodu girilemez, neden yazar; bağlantı varken kod gönderilir', async () => {
  const run = vi.fn(async () => true);
  const view = (offline: boolean) => <PromoDialog ticket={ticket} load={async () => ({ promotions: [] })} run={run} offline={offline} onClose={() => {}} />;
  const { rerender } = render(view(true));
  expect(await screen.findByText(/Bağlantı yokken kupon kodu girilemez/)).toBeInTheDocument();
  expect(screen.getByLabelText('Kupon kodu')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Kuponu uygula' })).toBeDisabled();
  rerender(view(false));
  expect(screen.queryByText(/Bağlantı yokken kupon kodu girilemez/)).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Kupon kodu'), 'abcde-23456{Enter}');
  expect(run).toHaveBeenCalledWith({ type: 'APPLY_PROMOTION', couponCode: 'ABCDE-23456' }, expect.any(String));
});

const memberTicket = { ...ticket, customerLabel: 'Deniz', version: 1 };
const right = { id: 'coffee', name: 'İlk kahve', personal: true, applyMode: 'AUTO', endsAt: null,
  limit: 5, used: 1, limitDays: 30, left: 2 };
const rightsView = (current: Ticket, load: () => Promise<{ promotions: never[]; customerRights?: typeof right[] }>, offline = false) =>
  <PromoDialog ticket={current} load={load} run={vi.fn()} offline={offline} onClose={vi.fn()} />;

it('kalan hakta müşteri limitini değil sunucunun genel sınırla birlikte hesapladığı değeri gösterir', async () => {
  const load = vi.fn().mockResolvedValue({ promotions: [], customerRights: [right,
    { ...right, id: 'gift', name: 'Hediye', applyMode: 'COUPON', left: null, limit: null, limitDays: null, used: null },
    { ...right, id: 'tea', name: 'İkindi', applyMode: 'MANUAL', left: 0, personal: false }] });
  render(rightsView(memberTicket, load));
  expect(await screen.findByText('Kalan hak: 2')).toBeVisible();
  expect(screen.getByText(/Kişiye özel.*son 30 gün içinde/)).toBeVisible();
  expect(screen.getByText('Sınırsız')).toBeVisible();
  expect(screen.getByText('Kalan hak: 0')).toBeVisible();
  expect(screen.queryByText('Kalan hak: 4')).toBeNull();
});

it('adisyon sürümü değişince geç gelen eski müşteri yanıtı yenisini ezmez', async () => {
  let resolve!: (r: unknown) => void;
  const load = vi.fn().mockReturnValueOnce(new Promise(r => { resolve = r; }))
    .mockResolvedValue({ promotions: [], customerRights: [{ ...right, name: 'Yeni hak' }] });
  const { rerender } = render(rightsView(memberTicket, load));
  rerender(rightsView({ ...memberTicket, version: 2 }, load));
  await act(async () => resolve({ promotions: [], customerRights: [right] }));
  expect(await screen.findByText('Yeni hak')).toBeVisible();
  expect(screen.queryByText(right.name)).toBeNull();
});

it('kesilince veya müşteri ayrılınca hakkı siler, bağlantı dönünce tekrar okur', async () => {
  const load = vi.fn().mockResolvedValue({ promotions: [], customerRights: [right] });
  const { rerender } = render(rightsView(memberTicket, load));
  expect(await screen.findByText(right.name)).toBeVisible();
  rerender(rightsView(memberTicket, load, true));
  expect(screen.queryByText(right.name)).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  rerender(rightsView(memberTicket, load));
  expect(await screen.findByText(right.name)).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
  rerender(rightsView({ ...memberTicket, customerLabel: null }, load));
  await screen.findByText(/Bu şubede elle seçilen/);
  expect(screen.queryByText(right.name)).toBeNull();
});

it('yenilemede hata olursa eski hakkı saklamaz, yeniden deneyince doğru kalan gelir', async () => {
  const load = vi.fn().mockResolvedValueOnce({ promotions: [], customerRights: [right] })
    .mockRejectedValueOnce(new Error('Hata'))
    .mockResolvedValueOnce({ promotions: [], customerRights: [{ ...right, left: 0 }] });
  render(rightsView(memberTicket, load));
  await userEvent.click(await screen.findByRole('button', { name: 'Yenile' }));
  expect(await screen.findByText(/Kampanyalar alınamadı/)).toBeVisible();
  expect(screen.queryByText('Kalan hak: 2')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
  expect(await screen.findByText('Kalan hak: 0')).toBeVisible();
});

it('kuponu aynı anda iki kez gönderince tek komut çıkar', async () => {
  const run = vi.fn(async () => true);
  render(<PromoDialog ticket={memberTicket} load={async () => ({ promotions: [] })} run={run} onClose={vi.fn()} />);
  const input = screen.getByLabelText('Kupon kodu');
  await userEvent.type(input, 'DENEME');
  const form = input.closest('form')!;
  await act(async () => {
    form.requestSubmit();
    form.requestSubmit();
  });
  expect(run).toHaveBeenCalledTimes(1);
  await userEvent.type(input, 'YENI{Enter}');
  expect(run).toHaveBeenCalledTimes(2);
});

it('garson ürün ekleyince yazılan kupon ve uyarı korunur, müşteri değişince ikisi de silinir', async () => {
  const load = vi.fn().mockResolvedValue({ promotions: [], customerRights: [right] });
  const run = vi.fn().mockRejectedValue(new Error('geçersiz'));
  const view = (version: number, customerLabel = 'Deniz') =>
    <PromoDialog ticket={{ ...memberTicket, version, customerLabel }} load={load} run={run} onClose={vi.fn()} />;
  const { rerender } = render(view(1));
  const field = screen.getByLabelText('Kupon kodu');
  await userEvent.type(field, 'kis');
  load.mockResolvedValue({ promotions: [], customerRights: [{ ...right, left: 1 }] });
  rerender(view(2));
  expect(await screen.findByText('Kalan hak: 1')).toBeVisible();
  expect(field).toHaveValue('KIS');
  await userEvent.type(field, '24{Enter}');
  const message = (await screen.findByRole('alert')).textContent!;
  rerender(view(3));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(field).toHaveValue('KIS24');
  rerender(view(4, 'Ece'));
  await screen.findByText('Kalan hak: 1');
  expect(field).toHaveValue('');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('kupon başarılı olduğunda komuttan önce sürüm yenilense bile alan temizlenir', async () => {
  let release!: (accepted: boolean) => void;
  const run = vi.fn(() => new Promise<boolean>(resolve => { release = resolve; }));
  const view = (version: number) =>
    <PromoDialog ticket={{ ...memberTicket, version }} load={async () => ({ promotions: [] })} run={run} onClose={vi.fn()} />;
  const { rerender } = render(view(1));
  const field = screen.getByLabelText('Kupon kodu');
  await userEvent.type(field, 'kis{Enter}');
  rerender(view(2));
  expect(field).toHaveValue('KIS');
  await act(async () => release(true));
  expect(field).toHaveValue('');
});

it('kampanya ve fiyat penceresi ile geri alma bildirimi terminalin dilinde açılır', async () => {
  localStorage.setItem('ik.pos.language', 'de');
  try {
    const scope = { id: '', languages: ['tr' as const, 'de' as const] };
    const { rerender } = render(<LanguageScope.Provider value={scope}>{rightsView(memberTicket, async () => ({ promotions: [], customerRights: [right] }))}</LanguageScope.Provider>);
    expect(await screen.findByText('Verbleibend: 2')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Gutschein anwenden' })).toBeVisible();
    expect(screen.queryByText(/Kampanya|Kupon|Kapat|hak/)).toBeNull();
    rerender(<LanguageScope.Provider value={scope}>
      <PriceDialog mode="override" name="Tee" current={1500} quantity={2} ops={null} settings={{} as never} onSubmit={async () => {}} onClose={() => {}} />
    </LanguageScope.Provider>);
    expect(screen.getByRole('dialog', { name: 'Tee: Preis ändern' })).toBeVisible();
    expect(screen.getByText(/2 Stk\./)).toBeVisible();
    const say = (tr: string, en: string, vars?: Record<string, unknown>) => translate('de', tr, en).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));
    expect(undoTexts({ kind: 'move', ticketId: 't', number: 4, tableId: 'a', tableName: 'M1', toName: 'M2', expiresAt: 0 }, say as never))
      .toEqual({ done: 'Bon #4 nach M2 verschoben.', menu: 'Tischwechsel rückgängig (M1)' });
  } finally {
    localStorage.removeItem('ik.pos.language');
  }
});
