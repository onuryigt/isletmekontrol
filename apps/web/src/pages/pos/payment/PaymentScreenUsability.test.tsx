/**
 * Ödeme seçimi için ekran düzeyinde kabul ölçütleri.
 * Yalnız niyet ve geri bildirim sınanır. Gerçek bir tahsilat yapılmaz.
 */
import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { NumberPasteGuard } from '../../../components/NumberPasteGuard';
import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import { PaymentScreen } from './PaymentScreen';
import { type Method, paySettings } from './paymentModel';

const methods: Method[] = [
  { id: 'cash', name: 'Nakit', kind: 'CASH' },
  { id: 'card', name: 'Kredi kartı', kind: 'CARD', allowTip: true },
  { id: 'meal', name: 'Yemek kartı', kind: 'MEAL_CARD' },
  { id: 'account', name: 'Cari hesap', kind: 'ACCOUNT', allowTip: true },
  { id: 'other', name: 'Diğer', kind: 'OTHER' },
];

function mount(paid = false, disableCash = false, shared = false, limit?: number) {
  const actor = userEvent.setup();
  const choose = vi.fn();
  const closeTicket = vi.fn().mockRejectedValue(new Error('Adisyon sunucuda değişti.'));
  const ticket: Ticket = {
    id: 'test', number: 12, status: 'OPEN', total: 7500, paidTotal: paid ? 7500 : 0,
    pendingTotal: 0, remaining: paid ? 0 : 7500, canClose: paid, payments: [],
    version: 1, orderType: 'DINE_IN', openedAt: '2026-01-01T10:00:00Z', openedByName: 'Test',
    closedAt: null, closedByName: null, terminalName: 'Kasa', businessDate: '2026-01-01',
    taxTotal: 682, changeGiven: 0, itemCount: 1, customerLabel: null, hasSale: false,
    lines: [{
      id: 'line', name: 'Tost', menuItemId: 'tost', code: null, categoryName: null, quantity: 1,
      unitPrice: 7500, total: 7500, taxRateBp: 1000, addedByName: 'Test', kind: 'ITEM',
      note: null, configKey: null, children: [], displayUnitPrice: 7500, displayTotal: 7500, unpaidNet: paid ? 0 : 7500,
    }],
  };
  if (shared) {
    ticket.lines = [{ ...ticket.lines[0], quantity: 2, unitPrice: 3750, displayUnitPrice: 3750 }];
    ticket.split = { mode: 'ITEMS', groups: ['Kişi 1', 'Kişi 2'].map(label => ({
      label, lines: [{ lineId: 'line', quantity: 1 }], amount: 3750, paid: false,
    })) };
  }
  const split = vi.fn().mockResolvedValue(undefined);
  const view = (version: number, tipsEnabled = true, remaining = ticket.remaining, online = true) => (
    <ThemeProvider theme={makeTheme('dark')}>
      <PaymentScreen open ticket={{ ...ticket, version, remaining }} methods={methods.map(method => ({ method, disabled: disableCash && method.kind === 'CASH' ? 'Kapalı' : null }))}
        settings={paySettings({ defaultPaymentAmount: 'REMAINING', tipsEnabled, tipPresets: [10] })}
        fKeys={new Map([['F8', methods[0]], ['F9', methods[1]]])}
        cashRoom={limit === undefined ? undefined : { mode: 'BLOCK', limit, remaining: limit }}
        busy={false} online={online} suspended={false} blocked={null}
        onChoose={choose} onCloseTicket={closeTicket} onSplit={split} onSplitGroups={vi.fn()}
        onVoid={vi.fn()} onEdit={vi.fn()} onWait={vi.fn()} onClose={vi.fn()} />
    </ThemeProvider>
  );
  const { rerender } = render(view(1));
  return {
    actor, choose, closeTicket, split,
    connect: (online: boolean) => rerender(view(1, true, ticket.remaining, online)),
    balance: (amount: number) => rerender(view(2, true, amount)),
    changeVersion: () => rerender(view(2)),
    setTips: (enabled: boolean) => rerender(view(1, enabled)),
  };
}

it('bahşiş kapatılıp açıldığında F9 eski yüzdeyi yeniden kullanmaz', async () => {
  const { actor, choose, setTips } = mount();
  await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  expect(screen.getByText(/Kartta çekilecek/)).toHaveTextContent('₺82,50');
  setTips(false);
  setTips(true);
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ amount: 7500 }), 0);
});

async function menu() {
  const test = mount();
  const amount = screen.getByLabelText('Ödenecek tutar');
  await test.actor.click(screen.getByRole('button', { name: 'Diğer ödemeler' }));
  const item = within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Cari hesap' });
  item.focus();
  return { ...test, item, amount };
}

describe('Ödeme ekranı · seçim güvenliği', () => {
  it.each([
    [true, false, 2500],
    [false, true, 2500],
    [false, false, 0],
  ] as const)('nakit sınırı kısayolu kapalı yöntemde, bölünmüş hesapta veya sıfırda görünmez (%s, %s, %s)', (disabled, split, limit) => {
    mount(false, disabled, split, limit);
    expect(screen.queryByRole('button', { name: /Nakit sınırını kullan/ })).toBeNull();
  });

  it('nakit sınırı kısayolu seçilmiş ürünü veya bahşişi değiştirmez', async () => {
    const { actor, choose } = mount(false, false, false, 2500);
    const shortcut = () => screen.queryByRole('button', { name: /Nakit sınırını kullan/ });
    expect(shortcut()).toBeVisible();
    await actor.click(screen.getByRole('checkbox', { name: /^Tost,/ }));
    expect(shortcut()).toBeNull();
    await actor.click(screen.getByRole('button', { name: 'Kalem seçimini kaldır' }));
    await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    expect(shortcut()).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it.each([
    ['2,50', '5,25', 525],
    ['%10', 'Yok', 0],
    ['boş', '%10', 750],
  ] as const)('reddedilen bahşişten sonra %s yerine %s seçilene kadar ödeme yapmaz', async (before, after, expected) => {
    const { actor, choose } = mount();
    render(<NumberPasteGuard />);
    const input = screen.getByLabelText('Serbest bahşiş');
    const select = async (value: string) => {
      if (value === '%10' || value === 'Yok') {
        await actor.click(screen.getByRole('button', { name: value === 'Yok' ? 'Yok' : 'Yüzde 10 bahşiş' }));
      } else if (value !== 'boş') {
        await actor.click(input);
        await actor.paste(value);
      }
    };
    await select(before);
    await actor.click(input);
    await actor.paste('1\n200');
    await actor.keyboard('{F9}{F8}{Enter}');
    expect(choose).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText(/Kartta çekilecek/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Kredi kartı ile öde' })).toBeDisabled();
    if (after === 'Yok') {
      await actor.click(screen.getByRole('button', { name: 'Kişilere böl' }));
      await actor.keyboard('{F9}');
      expect(choose).not.toHaveBeenCalled();
    }
    await select(after);
    await actor.keyboard('{F9}');
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], { mode: 'FULL', amount: 7500 }, expected);
  });

  it('nakit kapalıyken Enter kartı kendiliğinden seçmez', async () => {
    const { actor, choose } = mount(false, true);
    await actor.keyboard('{Enter}');
    expect(choose).not.toHaveBeenCalled();
    await actor.click(screen.getByRole('button', { name: 'Kredi kartı ile öde' }));
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it('menüde fareyle seçilen cari hesap tam tutarda tek seçim üretir', async () => {
    const { actor, choose, item, amount } = await menu();
    expect(amount).toHaveTextContent('₺75');
    expect(item).toHaveFocus();
    await actor.click(item);
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[3], { mode: 'FULL', amount: 7500 }, 0);
  });

  it('menü kapalıyken F9 kartı bir kez seçer', async () => {
    const { actor, choose } = mount();
    await actor.keyboard('{F9}');
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], { mode: 'FULL', amount: 7500 }, 0);
  });

  it('menüde Enter yalnız odaktaki yöntemi seçmeli', async () => {
    const { actor, choose } = await menu();
    await actor.keyboard('{Enter}');
    expect(choose.mock.calls.map(([method]) => method.id)).toEqual(['account']);
  });

  it('menü açıkken F9 arka planda kartı seçmemeli', async () => {
    const { actor, choose } = await menu();
    await actor.keyboard('{F9}');
    expect(choose).not.toHaveBeenCalled();
  });

  it('menü açıkken 5 tuşu arkadaki 75 TL tutarı değiştirmemeli', async () => {
    const { actor, amount } = await menu();
    await actor.keyboard('5');
    expect(amount).toHaveTextContent('₺75');
  });

  it('ekranda 1 ve 2 seçildikten sonra fiziksel Enter son rakamı tekrarlamamalı', async () => {
    const { actor, choose } = mount();
    await actor.click(screen.getByRole('button', { name: '1' }));
    await actor.click(screen.getByRole('button', { name: '2' }));
    await actor.keyboard('{Enter}');
    expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent(/^₺12$/);
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[0], expect.objectContaining({ amount: 1200 }), 0);
  });

  it('Tab ile seçilen rakam Enter ile girilir, ödeme yöntemi seçilmez', async () => {
    const { actor, choose } = mount();
    act(() => screen.getByRole('button', { name: '1' }).focus());
    await actor.tab();
    await actor.keyboard('{Enter}');
    expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent(/^₺2$/);
    expect(choose).not.toHaveBeenCalled();
  });

  it('bakiyesi sıfır olan adisyon kapatılamazsa hata görünmeli', async () => {
    const { actor, closeTicket } = mount(true);
    await actor.click(screen.getByRole('button', { name: 'Adisyonu kapat' }));
    expect(closeTicket).toHaveBeenCalledOnce();
    expect(await screen.findByText('Adisyon sunucuda değişti.')).toBeVisible();
  });
});

it('eşit tutarlı iki kişiden diğerine geçince ilk kişinin bahşişini tahsil etmez', async () => {
  const { actor, choose } = mount(false, false, true);
  await actor.click(screen.getByLabelText('Kişi 1 payını seç'));
  await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  expect(screen.getByText(/Kartta çekilecek/)).toHaveTextContent('₺41,25');
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ splitLabel: 'Kişi 2', amount: 3750 }), 0);
});

it('aynı kişiye yeniden dokununca serbest bahşişi korur, kişi değişiminde karttan kaldırır', async () => {
  const { actor, choose } = mount(false, false, true);
  const select = (n: number) => actor.click(screen.getByLabelText(`Kişi ${n} payını seç`));
  await select(1);
  await actor.type(screen.getByLabelText('Serbest bahşiş'), '5');
  await select(1);
  expect(screen.getByText(/Kartta çekilecek/)).toHaveTextContent('₺42,50');
  await select(2);
  expect(screen.queryByText(/Kartta çekilecek/)).toBeNull();
  await actor.click(screen.getByRole('button', { name: 'Kredi kartı ile öde' }));
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ splitLabel: 'Kişi 2' }), 0);
});

it('kişi değiştirmek reddedilen bahşiş girişinin ödeme engelini kaldırmaz', async () => {
  const { actor, choose } = mount(false, false, true);
  render(<NumberPasteGuard />);
  await actor.click(screen.getByLabelText('Kişi 1 payını seç'));
  await actor.click(screen.getByLabelText('Serbest bahşiş'));
  await actor.paste('1\n200');
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  await actor.keyboard('{F9}');
  expect(choose).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Serbest bahşiş')).toHaveAttribute('aria-invalid', 'true');
});

it('bahşiş seçilince ve panel daralınca yalnız örtülen kısmı kaydırır, seçim kalkınca durur', async () => {
  const { actor, choose } = mount();
  const tips = screen.getByRole('group', { name: 'Bahşiş' });
  const buttons = screen.getByRole('group', { name: 'Ödeme yöntemleri' });
  const panel = buttons.parentElement!.parentElement!;
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(element: Element) { if (element === panel) resize = this.callback; }
    disconnect = disconnect;
    unobserve() {}
  });
  try {
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 720));
    vi.spyOn(tips, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 480 - panel.scrollTop, 400, 120));
    const area = vi.spyOn(buttons, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 580.5, 400, 100));
    await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    expect(panel.scrollTop).toBe(20);
    area.mockReturnValue(new DOMRect(0, 521, 400, 160));
    resize();
    expect(panel.scrollTop).toBe(79);
    resize();
    expect(panel.scrollTop).toBe(79);
    await actor.click(screen.getByRole('button', { name: 'Yok' }));
    expect(disconnect).toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('Bahşişi desteklemeyen yöntemler', () => {
  async function withTip() {
    const test = mount();
    await test.actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    return test;
  }
  const confirmation = () => screen.getByRole('dialog', { name: 'Bahşiş olmadan devam edilsin mi?' });

  it('nakitte tutarı gösterir, hızlı çift onayda tek seçim yapar', async () => {
    const { actor, choose } = await withTip();
    await actor.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    expect(choose).not.toHaveBeenCalled();
    expect(confirmation()).toHaveTextContent('Nakit ile bahşiş alınamıyor. Seçtiğiniz ₺7,50');
    const button = within(confirmation()).getByRole('button', { name: 'Bahşişsiz devam et · ₺75,00' });
    act(() => { button.click(); button.click(); });
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[0], { mode: 'FULL', amount: 7500 }, 0);
  });

  it('F8 onayını kısayolla atlamaz, geri dönünce karttaki bahşişi korur', async () => {
    const { actor, choose } = await withTip();
    await actor.keyboard('{F8}{F9}2');
    expect(choose).not.toHaveBeenCalled();
    await actor.click(within(confirmation()).getByRole('button', { name: 'Başka yöntem seç' }));
    await actor.keyboard('{F9}');
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], { mode: 'FULL', amount: 7500 }, 750);
  });

  it('diğer ödemeler menüsünde cari hesabın bahşişi kaybetmesine izin vermez', async () => {
    const { actor, choose } = await withTip();
    await actor.click(screen.getByRole('button', { name: 'Diğer ödemeler' }));
    await actor.click(screen.getByRole('menuitem', { name: 'Cari hesap' }));
    expect(confirmation()).toHaveTextContent('Cari hesap ile bahşiş alınamıyor.');
    await actor.keyboard('{Escape}');
    expect(choose).not.toHaveBeenCalled();
    expect(screen.getByText(/Kartta çekilecek/)).toHaveTextContent('₺82,50');
  });

  it('adisyon değişince Enter ile açılan eski bahşiş onayını iptal eder', async () => {
    const { actor, choose, changeVersion } = await withTip();
    await actor.click(screen.getByRole('button', { name: '2' }));
    await actor.keyboard('{Enter}');
    expect(confirmation()).toHaveTextContent('₺0,20');
    changeVersion();
    expect(screen.queryByText('Bahşiş olmadan devam edilsin mi?')).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });
});

it('başka kasa adisyonu değiştirirse kişi yeniden seçilmeden ödeme alınmaz', async () => {
  const { actor, choose, changeVersion } = mount(false, false, true);
  const select = () => actor.click(screen.getByLabelText('Kişi 1 payını seç'));
  await select();
  changeVersion();
  await actor.keyboard('{F9}');
  expect(choose).not.toHaveBeenCalled();
  await select();
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ splitLabel: 'Kişi 1', amount: 3750 }), 0);
});

it('tuş takımında kuruş sınırı güncel bakiyeye göre uygulanır', async () => {
  const { actor, split, balance } = mount();
  balance(1);
  for (const name of [/Yarıya böl/, /Üçe böl/, /Dörde böl/, /Kişi sayısına böl/]) {
    expect(screen.getByRole('button', { name })).toBeDisabled();
  }
  balance(2);
  expect(screen.getByRole('button', { name: /Üçe böl/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Dörde böl/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Kişi sayısına böl/ })).toBeEnabled();
  await actor.click(screen.getByRole('button', { name: /Yarıya böl/ }));
  expect(split).toHaveBeenCalledExactlyOnceWith(2);
});

it('bakiye değişince eski kişi seçimini ve pay önizlemesini temizler', async () => {
  const { actor, split, balance } = mount();
  await actor.click(screen.getByRole('button', { name: /Kişi sayısına böl/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Kaç kişiye bölünsün?' }));
  await actor.click(dialog.getByRole('button', { name: '2 kişi' }));
  expect(dialog.getByRole('status')).toHaveTextContent('2 × ₺37,50');
  balance(4500);
  const updated = within(screen.getByRole('dialog', { name: 'Kaç kişiye bölünsün?' }));
  expect(updated.getByRole('status')).toBeEmptyDOMElement();
  expect(updated.getByLabelText('Kişi sayısı')).toHaveValue('');
  await actor.keyboard('{Enter}');
  expect(split).not.toHaveBeenCalled();
});

it('kesintide ve dönüşünde eski kişinin kart payını göndermez, yeniden seçim ister', async () => {
  const { actor, choose, connect } = mount(false, false, true);
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  connect(false);
  await actor.keyboard('{F9}');
  expect(choose).not.toHaveBeenCalled();
  connect(true);
  await actor.keyboard('{F9}');
  expect(choose).not.toHaveBeenCalled();
  expect(screen.getByText(/Kişiyi yeniden seçin/)).toBeInTheDocument();
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ splitLabel: 'Kişi 2', amount: 3750 }), 0);
});

it.each(['uyarı', 'kalemler'] as const)('kesintiden sonra %s üzerinden tam tutara sessizce geçmez', async action => {
  const { actor, choose, connect } = mount(false, false, true);
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  connect(false);
  connect(true);
  const alert = screen.getByText(/Kişiyi yeniden seçin/).closest('[role="alert"]')!;
  if (action === 'uyarı') {
    const dismiss = alert.querySelector('button');
    if (dismiss) await actor.click(dismiss);
  } else {
    await actor.click(screen.getByRole('button', { name: 'Kalemler' }));
  }
  await actor.keyboard('{F9}');
  expect(choose).not.toHaveBeenCalled();
  await actor.click(screen.getByRole('button', { name: 'Kalem seçimini kaldır' }));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ amount: 7500 }), 0);
});

it('kalemlere bakıp geri dönmek seçilen kişinin payını değiştirmez', async () => {
  const { actor, choose } = mount(false, false, true);
  await actor.click(screen.getByLabelText('Kişi 2 payını seç'));
  await actor.click(screen.getByRole('button', { name: 'Kalemler' }));
  await actor.click(screen.getByRole('button', { name: 'Kişilere böl' }));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], expect.objectContaining({ splitLabel: 'Kişi 2', amount: 3750 }), 0);
});
