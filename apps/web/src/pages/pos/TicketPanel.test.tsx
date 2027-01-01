import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TicketPanel } from './TicketPanel';
import type { TicketView, ViewLine } from './ticketModel';

const line = { id: 'cay', name: 'Çay', quantity: 2, unitPrice: 1000, total: 2000, sent: false } as ViewLine;
const ticket = { id: 'adisyon', number: 4, status: 'OPEN', itemCount: 2, total: 2000, taxTotal: 180, lines: [line] } as TicketView;
const methods: Parameters<typeof TicketPanel>[0]['methods'] = [
  { id: 'cash', kind: 'CASH', name: 'Nakit' },
  { id: 'card', kind: 'CARD', name: 'Kredi kartı' },
  { id: 'meal', kind: 'MEAL_CARD', name: 'Yemek kartı' },
] as Parameters<typeof TicketPanel>[0]['methods'];

function panel(selected: string | null = line.id, shown = ticket, currency?: string, timeZone?: string, localCategory?: (id: string) => string | undefined) {
  const onSelectLine = vi.fn(), onQuantity = vi.fn(), onRemove = vi.fn(), onPay = vi.fn(), onSend = vi.fn(), onPayScreen = vi.fn();
  render(<TicketPanel localCategory={localCategory} timeZone={timeZone} currency={currency} ticket={shown} methods={methods} selectedLineId={selected} onSelectLine={onSelectLine}
    onQuantity={onQuantity} onRemove={onRemove} onPay={onPay} onPayScreen={onPayScreen} onCloseTicket={vi.fn()}
    onCustomer={vi.fn()} onSend={onSend} onHold={vi.fn()} onClear={vi.fn()} busy={false} />);
  return { onSelectLine, onQuantity, onRemove, onPay, onSend, onPayScreen, panel: within(screen.getByRole('complementary', { name: 'Adisyon' })) };
}

describe('adisyonun ana işlemleri', () => {
  it('kısmi tahsilatta kalan, bekleyen, indirim ve servis aynı para biriminde kalır', async () => {
    const p = panel(null, { ...ticket, subtotal: 2000, total: 2050, paidTotal: 600, pendingTotal: 150,
      discountTotal: 100, serviceChargeTotal: 150,
      serviceCharge: { type: 'FIXED', value: 150, amount: 150, guestCountMissing: false },
    }, 'EUR');
    expect(p.panel.getByLabelText('Ödenen')).toHaveTextContent('Ödenen €6,00 · bekleyen €1,50');
    expect(p.panel.getByLabelText('Kalan')).toHaveTextContent('Kalan €13,00');
    await userEvent.click(p.panel.getByRole('button', { name: 'Toplam dökümü' }));
    expect(p.panel.getByText(/Servis ücreti/)).toHaveTextContent('€1,50 sabit');
    expect(p.panel.getByText('−€1,00')).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Adisyon' })).not.toHaveTextContent('₺');
  });

  it('gönderme, ödeme ekranı, nakit ve kart araç menüsü açılmadan çalışır', async () => {
    const user = userEvent.setup();
    const p = panel();
    expect(p.panel.getByRole('button', { name: 'Sepet araçları' })).toHaveAttribute('aria-expanded', 'false');
    expect(p.panel.queryByRole('button', { name: 'Müşteri ekle' })).not.toBeInTheDocument();
    expect(p.panel.queryByRole('button', { name: 'Yemek kartı ile öde' })).not.toBeInTheDocument();

    const order = p.panel.getByRole('button', { name: 'Adisyona ekle' });
    expect(order).toHaveTextContent('Gönder');
    await user.click(order);
    const checkout = p.panel.getByRole('button', { name: 'Ödeme ekranı' });
    expect(checkout).toHaveTextContent('Ödeme al');
    expect(checkout).toHaveAttribute('aria-keyshortcuts', 'F7');
    await user.click(checkout);
    await user.click(p.panel.getByRole('button', { name: 'Nakit ile öde' }));
    await user.click(p.panel.getByRole('button', { name: 'Kredi kartı ile öde' }));
    expect(p.onSend).toHaveBeenCalledOnce();
    expect(p.onPayScreen).toHaveBeenCalledOnce();
    expect(p.onPay.mock.calls.map(([method]) => method.id)).toEqual(['cash', 'card']);
  });

  it('ödemesi tamam ama açık adisyonda ödemelere dokunarak gidilir (yöntem düzeltme, silme)', async () => {
    const p = panel(line.id, { ...ticket, paidTotal: 2000, remaining: 0 });
    expect(p.panel.getByRole('button', { name: 'Adisyonu kapat' })).toBeEnabled();
    expect(p.panel.queryByRole('button', { name: 'Ödeme ekranı' })).not.toBeInTheDocument();
    await userEvent.click(p.panel.getByRole('button', { name: 'Ödemeler' }));
    expect(p.onPayScreen).toHaveBeenCalledOnce();
  });

  it('kapalı satır fiş gibidir: adet, ürün, tutar; düğmeler dokunulunca açılır', async () => {
    const user = userEvent.setup();
    const p = panel(null);
    const row = within(p.panel.getByRole('listitem'));
    expect(p.panel.getByRole('listitem')).toHaveTextContent(/^2Çay20,00$/);
    expect(row.getAllByRole('button')).toHaveLength(1);
    const open = row.getByRole('button', { name: /^Çay, 2 adet/ });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(p.onSelectLine).toHaveBeenCalledWith(line.id);
  });

  it('dokunulan satırda adet ve silme, öbür yöntemler sepet araçlarında erişilir', async () => {
    const user = userEvent.setup();
    const p = panel();
    const row = within(p.panel.getByRole('listitem'));
    await user.click(row.getByRole('button', { name: 'Çay adedini artır' }));
    expect(p.onQuantity).toHaveBeenCalledWith(line, 1);
    await user.click(row.getByRole('button', { name: 'Çay kalemini sil' }));
    expect(p.onRemove).toHaveBeenCalledWith(line);

    const tools = p.panel.getByRole('button', { name: 'Sepet araçları' });
    act(() => tools.focus());
    await user.keyboard('{Enter}');
    expect(tools).toHaveAttribute('aria-expanded', 'true');
    await user.click(p.panel.getByRole('button', { name: 'Yemek kartı ile öde' }));
    expect(p.onPay).toHaveBeenCalledWith(methods[2]);
    await user.click(p.panel.getByRole('button', { name: 'Toplam dökümü' }));
    expect(p.panel.getByRole('definition', { name: 'KDV' })).toBeVisible();
  });
});

it('tekrarlanan işlem kimliğiyle adisyonu kapatma ve ödeme geçmişi düğmeleri kapalıdır', () => {
  const row = { id: 'p', amount: 1000, status: 'SUCCESS' } as TicketView['payments'][number];
  const p = panel(null, { ...ticket, paidTotal: 2000, remaining: 0, payments: [row, row] });
  expect(p.panel.getByRole('button', { name: 'Adisyonu kapat' })).toBeDisabled();
  expect(p.panel.getByRole('button', { name: 'Ödemeler' })).toBeDisabled();
});

describe('adisyon görünümü', () => {
  const tea = { ...line, categoryName: 'İçecek', orderedAt: '2026-01-01T20:59:42Z' };
  const food = { ...line, id: 'pide', name: 'Pide', categoryName: 'Fırın', sent: true, createdAt: '2026-01-01T21:04:00Z' };
  const coffee = { ...tea, id: 'kahve', name: 'Kahve', orderedAt: '2026-01-01T20:59:02Z' };
  const lines = [tea, food, coffee, { ...line, id: 'extra', name: 'Ek', orderedAt: 'invalid' }];
  const rows = () => screen.getAllByRole('listitem').map(row => row.getAttribute('data-line'));
  const headings = () => within(screen.getByRole('list', { name: 'Kalemler' })).queryAllByRole('heading').map(el => el.textContent);
  const choose = async (name: string) => {
    const button = screen.getByRole('button', { name: 'Sepet araçları' });
    if (button.getAttribute('aria-expanded') !== 'true') await userEvent.click(button);
    await userEvent.click(screen.getByRole('button', { name }));
  };

  it('kesintide menü kategorisini yalnız yerel eklemelerde kullanır', async () => {
    const localCategory = vi.fn(() => 'Fırın');
    panel(null, { ...ticket, lines: [
      { ...tea, menuItemId: 'urun' },
      { ...food, id: 'yerel', menuItemId: 'urun', categoryName: null, sent: false, localAdd: true, queued: true },
      { ...food, menuItemId: 'urun', categoryName: null },
    ] }, 'TRY', undefined, localCategory);
    await choose('Kategori');
    expect(headings()).toEqual(['İçecek', 'Fırın', 'Kategorisiz']);
    expect(localCategory).toHaveBeenCalledWith('urun');
    expect(rows()).toEqual(['cay', 'yerel', 'pide']);
  });

  it('kategori aynı kalemleri toplar, adet doğru ürüne gider ve listeye dönünce sıra değişmez', async () => {
    const p = panel(line.id, { ...ticket, lines });
    expect(headings()).toEqual([]);
    await choose('Kategori');
    expect(headings()).toEqual(['İçecek', 'Fırın', 'Kategorisiz']);
    expect(rows()).toEqual(['cay', 'kahve', 'pide', 'extra']);
    await userEvent.click(screen.getByRole('button', { name: 'Çay adedini artır' }));
    expect(p.onQuantity).toHaveBeenCalledWith(tea, 1);
    await choose('Tek liste');
    expect(rows()).toEqual(lines.map(l => l.id));
    expect(headings()).toEqual([]);
    expect(p.onPay).not.toHaveBeenCalled();
  });

  it('şube saatiyle gece yarısını ayırır, tarihi bilinmeyene saat uydurmaz ve sepet sekmesini korur', async () => {
    panel(null, { ...ticket, lines }, 'TRY', 'Europe/Istanbul');
    await choose('Sipariş saati');
    expect(headings()).toEqual(['01.01.2026 · 23:59', '02.01.2026 · 00:04', 'Saat bilinmiyor']);
    await userEvent.click(screen.getByRole('tab', { name: /Geçmiş/ }));
    expect(rows()).toEqual(['pide']);
    expect(headings()).toEqual(['02.01.2026 · 00:04']);
    await userEvent.click(screen.getByRole('tab', { name: /Sepet/ }));
    expect(rows()).toEqual(['cay', 'kahve', 'extra']);
  });
});

it('şube saati çözülemezse cihazın saatini sipariş saati gibi yazmaz', async () => {
  const lines = [line, { ...line, id: 'su', name: 'Su', orderedAt: '2026-01-01T20:59:42Z' }];
  panel(null, { ...ticket, lines }, 'TRY', 'bad/timezone');
  await userEvent.click(screen.getByRole('button', { name: 'Sepet araçları' }));
  await userEvent.click(screen.getByRole('button', { name: 'Sipariş saati' }));
  expect(screen.getAllByRole('heading', { name: 'Saat bilinmiyor' })).toHaveLength(1);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

describe('satış ekranındaki özel ödeme düğmeleri', () => {
  const button = { name: 'Personel yemeği', steps: [{ type: 'PAY' as const, paymentMethodId: 'cash' }] };
  const draw = (over: Partial<Parameters<typeof TicketPanel>[0]> = {}) => {
    const onPayButton = vi.fn();
    render(<TicketPanel ticket={ticket} methods={methods} selectedLineId={null} onSelectLine={vi.fn()} onQuantity={vi.fn()} onRemove={vi.fn()}
      onPay={vi.fn()} onPayScreen={vi.fn()} onCustomer={vi.fn()} onHold={vi.fn()} onClear={vi.fn()} busy={false}
      payButtons={[{ button, disabled: null }]} onPayButton={onPayButton} {...over} />);
    return onPayButton;
  };
  const find = () => screen.queryByRole('button', { name: 'Personel yemeği' });

  it('dokununca o düğmenin adımları istenir', async () => {
    const onPayButton = draw();
    await userEvent.click(find()!);
    expect(onPayButton).toHaveBeenCalledExactlyOnceWith(button);
  });

  it.each([
    ['adisyon boşken', { ticket: { ...ticket, lines: [], total: 0 } }],
    ['kayıt sürerken', { busy: true }],
    ['adisyon salt okunurken', { readOnly: true }],
    ['bağlantı yokken', { offlineHint: 'Bağlantı yok' }],
    ['taslak kalem varken', { payBlocked: 'Önce siparişi kaydedin' }],
    ['ödeme bekliyorken', { ticket: { ...ticket, pendingTotal: 500 } }],
    ['yöntem kapalıyken', { payButtons: [{ button, disabled: 'Yetkiniz yok' }] }],
  ])('%s kapalıdır', (_, over) => {
    draw(over as Partial<Parameters<typeof TicketPanel>[0]>);
    expect(find()).toBeDisabled();
  });

  it('ödeme almayan terminalde çizilmez', () => {
    draw({ canPay: false });
    expect(find()).toBeNull();
  });
  it('hesabı tamamen ödenmiş adisyonda çizilmez', () => {
    draw({ ticket: { ...ticket, paidTotal: 2000, remaining: 0 } });
    expect(find()).toBeNull();
  });
});

it.each([
  [{ kind: 'MISSING', type: 'POINTS', amount: 4000 }, 'Puan için ₺40,00 eksik'],
  [{ kind: 'LEFT', stamps: 0 }, 'Bu alışverişle hediye kazanıyor'],
] as const)('sadakat bilgisi düğme değildir (%o)', (nextReward, text) => {
  render(<TicketPanel ticket={ticket} methods={methods} selectedLineId={null} onSelectLine={vi.fn()} onQuantity={vi.fn()} onRemove={vi.fn()} onPay={vi.fn()} onPayScreen={vi.fn()}
    onCloseTicket={vi.fn()} onCustomer={vi.fn()} onSend={vi.fn()} onHold={vi.fn()} onClear={vi.fn()} busy={false} nextReward={nextReward} />);
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByRole('button', { name: text })).toBeNull();
});

it('üyenin doğum günü bugünse yazı görünür, düğme değildir', () => {
  render(<TicketPanel ticket={ticket} methods={methods} selectedLineId={null} onSelectLine={vi.fn()} onQuantity={vi.fn()} onRemove={vi.fn()} onPay={vi.fn()} onPayScreen={vi.fn()}
    onCloseTicket={vi.fn()} onCustomer={vi.fn()} onSend={vi.fn()} onHold={vi.fn()} onClear={vi.fn()} busy={false} birthday />);
  expect(screen.getByText('Müşterinin doğum günü bugün')).toBeVisible();
  expect(screen.queryByRole('button', { name: /doğum günü/ })).toBeNull();
});
