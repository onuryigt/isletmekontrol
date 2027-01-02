/** Kioskta üye girişi, puan kullanma ve sonuç ekranı (docs/sozlesme/kioskta-uye.md). */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import { GuestMenu, type Menu } from './MobileMenu';

const item = (id: string, name: string) => ({ id, name, groups: [], slots: [], price: 10000, discount: 0, soldOut: false });
const menuOf = (memberLogin: object | undefined, over = {}) => ({
  ticketToken: 'kod', session: 'bir', name: 'Örnek', open: true, style: { orders: true, direct: true }, items: [item('burger', 'Burger'), item('kola', 'Kola')],
  kioskSettings: { ...(memberLogin ? { memberLogin } : {}) }, ...over,
}) as unknown as Menu;
const BOTH = { card: true, sms: true, spend: true };
const POINTS = { type: 'POINTS', name: 'Kart', stampThreshold: null, stampReward: null, discountRateBp: null };
const ayse = (over = {}) => ({ name: 'Ayşe Y.', method: 'SMS', balance: 3000, program: POINTS, canSpend: true, expiresInSeconds: 900, ...over });
const spendable = (over = {}) => ({ canSpend: true, reason: null, amount: 3000, maxAmount: 3000, exact: false, points: 3000, remaining: 7000, ...over });

type Body = Record<string, unknown>;
function kiosk(routes: Record<string, (b: Body) => unknown> = {}) {
  const post = vi.fn(async (path: string, body?: unknown): Promise<unknown> => {
    const b = body as Body;
    if (routes[path]) return routes[path](b);
    if (path === '/quote') return { subtotal: 10000, total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: spendable() } : {}) };
    if (path === '/order') return { id: 'sipariş', status: 'APPROVED', number: '71', ...(b.member ? { loyalty: { amount: b.loyaltyAmount ?? 0, points: b.loyaltyAmount ?? 0, remaining: 10000 - Number(b.loyaltyAmount ?? 0), paid: false } } : {}) };
    if (path === '/member/code') return { sent: true, expiresInSeconds: 300, retryAfterSec: 60 };
    if (path === '/member/verify') return ayse();
    if (path === '/member/card') return ayse({ method: 'CARD', canSpend: false });
    return { status: 'READY', number: '71' };
  });
  return { api: { post, get: vi.fn() } as never, bodies: (path: string) => post.mock.calls.filter((c) => c[0] === path).map((c) => c[1] as Body) };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const send = () => screen.findByRole('button', { name: 'Siparişi gönder' });
const box = async () => within(await screen.findByRole('region', { name: 'Üyelik' }));
async function bySms() {
  click('Üye girişi');
  type('Telefon numarası', '0532 111 22 33');
  click('Kod gönder');
  await screen.findByText('Numara kayıtlıysa kod gönderildi.');
  type('SMS kodu', '123456');
  click('Giriş yap');
  await screen.findByText(/Ayşe Y\./);
}
async function byCard(code = 'KART1') {
  click('Üye girişi');
  if (screen.queryByRole('button', { name: 'Kart kodu' })) click('Kart kodu');
  type('Kart kodu', code);
  click('Giriş yap');
}
afterEach(() => vi.useRealTimers());

it('sunucu üye girişini bildirmezse düğme yoktur, hesaba ve siparişe üye alanı gitmez', async () => {
  const k = kiosk();
  render(<GuestMenu menu={menuOf(undefined)} api={k.api} reset={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Üye girişi' })).toBeNull();
  click('Burger · Sepete ekle');
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  for (const b of [...k.bodies('/quote'), ...k.bodies('/order')]) expect(b).not.toHaveProperty('member');
});

it('SMS ile giren üye puanını kullanır; kasada kalanı görür', async () => {
  const k = kiosk();
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  expect(k.bodies('/member/code')[0]).toEqual({ session: 'bir', ticketToken: 'kod', phone: '0532 111 22 33' });
  expect(k.bodies('/member/verify')[0]).toEqual({ session: 'bir', ticketToken: 'kod', code: '123456' });
  // Giriş ekranı kapanır, sepet durur.
  expect(screen.getByText('Sepet · 1 ürün')).toBeVisible();
  const use = await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ });
  expect(use).not.toBeChecked();
  fireEvent.click(use);
  expect((await box()).getByText(/Kasada ödenecek/)).toHaveTextContent('70,00');
  fireEvent.click(await send());
  expect(await screen.findByText(/Puanla ödenen/)).toHaveTextContent('30,00');
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('70,00');
  expect(k.bodies('/order')[0]).toMatchObject({ member: true, loyaltyAmount: 3000 });
});

it('puan işaretlenmezse sipariş yalnız üyeye yazılır; çıkış yapan üyenin alanı gitmez', async () => {
  const k = kiosk();
  const view = render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ });
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  expect(k.bodies('/order')[0]).toMatchObject({ member: true });
  expect(k.bodies('/order')[0]).not.toHaveProperty('loyaltyAmount');
  view.unmount();
  const other = kiosk();
  render(<GuestMenu menu={menuOf(BOTH)} api={other.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  fireEvent.click((await box()).getByRole('button', { name: 'Üyelikten çık' }));
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  expect(other.bodies('/order')[0]).not.toHaveProperty('member');
});

it('daha az puan kullanılabilir; tutar hesaba gider, sınırı aşan tutar kabul edilmez', async () => {
  const k = kiosk({ '/quote': (b) => ({ total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: spendable(b.loyaltyAmount ? { amount: b.loyaltyAmount, points: b.loyaltyAmount, remaining: 10000 - Number(b.loyaltyAmount) } : {}) } : {}) }) });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  fireEvent.click(await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ }));
  type(/Kullanılacak tutar/, '40');
  expect(screen.getByRole('button', { name: 'Tutarı uygula' })).toBeDisabled();
  type(/Kullanılacak tutar/, '12,50');
  click('Tutarı uygula');
  await waitFor(() => expect(k.bodies('/quote').at(-1)).toMatchObject({ member: true, loyaltyAmount: 1250 }));
  expect(await (await box()).findByText(/Kasada ödenecek/)).toHaveTextContent('87,50');
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  expect(k.bodies('/order')[0]).toMatchObject({ loyaltyAmount: 1250 });
});

describe('seçilen puandan fazlası gönderilmez', () => {
  /** Sunucu gibi: tutar verilirse onu, verilmezse sepete yeten en yüksek tutarı döner. */
  const quote = (b: Body) => ({ total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: spendable(b.loyaltyAmount ? { amount: b.loyaltyAmount, points: b.loyaltyAmount, remaining: 10000 - Number(b.loyaltyAmount) } : {}) } : {}) });
  async function start(routes = {}) {
    const k = kiosk({ '/quote': quote, ...routes });
    render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
    click('Burger · Sepete ekle');
    await bySms();
    return k;
  }
  const use = async () => (await box()).findByRole('checkbox', { name: /kullan/ });
  async function apply() {
    fireEvent.click(await use());
    type(/Kullanılacak tutar/, '12,50');
    click('Tutarı uygula');
    expect(await (await box()).findByText(/Kasada ödenecek/)).toHaveTextContent('87,50');
  }
  async function order(k: ReturnType<typeof kiosk>) {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled());
    click('Siparişi gönder');
    await screen.findByText('Sipariş no · 71');
    return k.bodies('/order').at(-1);
  }

  it('sepet değişince puan seçimi kalkar ve söylenir; yeniden seçilmeden puan gitmez', async () => {
    const k = await start();
    await apply();
    click('Burger artır');
    expect(await screen.findByText('Sepetiniz değişti. Puanınızı kullanmak için yeniden seçin.')).toBeVisible();
    expect(await use()).not.toBeChecked();
    expect(await order(k)).not.toHaveProperty('loyaltyAmount');
  });

  it('ödül seçiliyken sepet değişirse başka ödül kendiliğinden seçilmez', async () => {
    const rewards = [{ line: 0, name: 'Burger', amount: 10000, points: 900 }, { line: 1, name: 'Kola', amount: 4000, points: 300 }];
    const k = await start({ '/quote': (b: Body) => ({ total: 14000, discount: 0, amounts: [10000, 4000], ...(b.member ? { loyalty: spendable({ exact: true, amount: b.loyaltyLine === 1 ? 4000 : 10000, remaining: b.loyaltyLine === 1 ? 10000 : 4000, rewards }) } : {}) }) });
    click('Kola · Sepete ekle');
    fireEvent.click(await use());
    fireEvent.click((await box()).getByRole('radio', { name: /Kola/ }));
    expect(await (await box()).findByText(/Kasada ödenecek/)).toHaveTextContent('100,00');
    click('Burger artır');
    const body = await order(k);
    expect(body).not.toHaveProperty('loyaltyAmount');
    expect(body).not.toHaveProperty('loyaltyLine');
  });

  it('yazılıp uygulanmayan tutar varken sipariş gönderilmez; tutar silinince ya da seçim kalkınca gönderilir', async () => {
    const k = await start();
    fireEvent.click(await use());
    type(/Kullanılacak tutar/, '12,50');
    expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeDisabled();
    expect(screen.getByText('Yazdığınız tutarı uygulayın ya da silin.')).toBeVisible();
    type(/Kullanılacak tutar/, '40');
    expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeDisabled();
    expect(screen.getByText(/En çok .*30,00 kullanabilirsiniz/)).toBeVisible();
    type(/Kullanılacak tutar/, '');
    expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled();
    type(/Kullanılacak tutar/, '12,50');
    fireEvent.click(await use());
    expect(await order(k)).not.toHaveProperty('loyaltyAmount');
  });

  it('sepet temizlenip yeniden doldurulunca puan seçili gelmez', async () => {
    const k = await start();
    await apply();
    click('Temizle');
    click('Burger · Sepete ekle');
    expect(await use()).not.toBeChecked();
    expect(await order(k)).not.toHaveProperty('loyaltyAmount');
  });

  it('yeniden hesaplanan tutar görülenden farklıysa seçim kalkar', async () => {
    let max = 3000;
    const k = await start({ '/quote': (b: Body) => ({ ...quote(b), ...(b.member ? { loyalty: spendable({ amount: max, maxAmount: max, remaining: 10000 - max }) } : {}) }), '/order': (b: Body) => { if (b.loyaltyAmount) { max = 5000; throw new ApiError(409, 'Değişti', 'POS_KIOSK_LOYALTY_CHANGED'); } return { id: 's', status: 'APPROVED', number: '71' }; } });
    fireEvent.click(await use());
    click('Siparişi gönder');
    expect(await screen.findByText(/siparişiniz gönderilmedi/)).toBeVisible();
    expect(await use()).not.toBeChecked();
    expect(await order(k)).not.toHaveProperty('loyaltyAmount');
    expect(k.bodies('/order')[0]).toMatchObject({ loyaltyAmount: 3000 });
  });

  it('yer değişikliğiyle kullanılabilir tutar artarsa seçim kalkar', async () => {
    const k = kiosk({ '/quote': (b) => ({ ...quote(b), ...(b.member ? { loyalty: spendable(b.place === 'HERE' ? {} : { amount: 5000, maxAmount: 5000, remaining: 5000 }) } : {}) }) });
    render(<GuestMenu menu={menuOf(BOTH, { kioskSettings: { memberLogin: BOTH, askPlace: true } })} api={k.api} reset={vi.fn()} />);
    click('Burada yiyeceğim');
    click('Burger · Sepete ekle');
    await bySms();
    fireEvent.click(await use());
    click(/Burada yenecek/);
    click('Paket alacağım');
    expect(await screen.findByText('Kullanabileceğiniz tutar değişti. Puanınızı kullanmak için yeniden seçin.')).toBeVisible();
    expect(await use()).not.toBeChecked();
    expect(await order(k)).not.toHaveProperty('loyaltyAmount');
  });
});

it('kartla giren üye kazanır; harcamak için telefonunu doğrular', async () => {
  const k = kiosk({ '/quote': (b) => ({ total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: { canSpend: false, reason: 'SMS_REQUIRED' } } : {}) }) });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await byCard('kart-1');
  expect(k.bodies('/member/card')[0]).toEqual({ session: 'bir', ticketToken: 'kod', code: 'kart-1' });
  fireEvent.click(await (await box()).findByRole('button', { name: 'Telefonumu doğrula' }));
  expect(screen.getByRole('textbox', { name: 'Telefon numarası' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Kart kodu' })).toBeNull();
});

it('ürün puanında ödül seçilir, sırası ve tutarı siparişe gider', async () => {
  const rewards = [{ line: 0, name: 'Burger', amount: 10000, points: 900 }, { line: 1, name: 'Kola', amount: 4000, points: 300 }];
  const k = kiosk({ '/quote': (b) => ({ total: 14000, discount: 0, amounts: [10000, 4000], ...(b.member ? { loyalty: spendable({ exact: true, amount: b.loyaltyLine === 1 ? 4000 : 10000, points: b.loyaltyLine === 1 ? 300 : 900, remaining: b.loyaltyLine === 1 ? 10000 : 4000, rewards }) } : {}) }) });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  click('Kola · Sepete ekle');
  await bySms();
  fireEvent.click(await (await box()).findByRole('checkbox', { name: /Ödülümü kullan/ }));
  fireEvent.click((await box()).getByRole('radio', { name: /Kola/ }));
  await waitFor(() => expect(k.bodies('/quote').at(-1)).toMatchObject({ loyaltyLine: 1 }));
  expect(await (await box()).findByText(/Kasada ödenecek/)).toHaveTextContent('100,00');
  expect(screen.queryByLabelText(/Kullanılacak tutar/)).toBeNull();
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  expect(k.bodies('/order')[0]).toMatchObject({ member: true, loyaltyAmount: 4000, loyaltyLine: 1 });
});

it('yanlış kodda kalan hak yazılır; kilitlenen kodda yeniden numara istenir', async () => {
  let locked = false;
  const k = kiosk({ '/member/verify': () => { throw locked ? new ApiError(400, 'Çok fazla yanlış deneme. Yeni kod gönderin.', 'CODE_LOCKED') : new ApiError(400, 'Kod yanlış.', 'WRONG_CODE', { attemptsLeft: 3 }); } });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Üye girişi');
  type('Telefon numarası', '05321112233');
  click('Kod gönder');
  await screen.findByText('Numara kayıtlıysa kod gönderildi.');
  type('SMS kodu', '1');
  expect(screen.getByRole('button', { name: 'Giriş yap' })).toBeDisabled();
  type('SMS kodu', '111111');
  click('Giriş yap');
  expect(await screen.findByRole('alert')).toHaveTextContent('Kod yanlış. 3 deneme hakkınız kaldı.');
  locked = true;
  click('Giriş yap');
  expect(await screen.findByText(/Yeni kod gönderin/)).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Telefon numarası' })).toHaveValue('05321112233');
});

it('yeni kod süre dolmadan istenemez', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const k = kiosk();
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Üye girişi');
  type('Telefon numarası', '05321112233');
  click('Kod gönder');
  await screen.findByText('Numara kayıtlıysa kod gönderildi.');
  expect(screen.getByRole('button', { name: /Yeni kod · \d+ sn/ })).toBeDisabled();
  await act(async () => undefined);
  act(() => void vi.advanceTimersByTime(61_000));
  click('Yeni kod gönder');
  await waitFor(() => expect(k.bodies('/member/code')).toHaveLength(2));
});

it('SMS kapanmışsa kart önerilir; yol kapanmışsa giriş kalkar, sepet durur; hizmet dışında başa dönülür', async () => {
  const reset = vi.fn();
  let code = 'SMS_DISABLED';
  const k = kiosk({ '/member/code': () => { throw new ApiError(409, 'SMS gönderimi kapalı. Kart kodunuzla giriş yapın.', 'SMS_DISABLED'); }, '/member/card': () => { throw new ApiError(403, 'Bu kioskta üye girişi kapalı. Menüyü yenileyin.', code); } });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={reset} />);
  click('Burger · Sepete ekle');
  click('Üye girişi');
  type('Telefon numarası', '05321112233');
  click('Kod gönder');
  expect(await screen.findByRole('textbox', { name: 'Kart kodu' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('SMS gönderimi kapalı');
  code = 'POS_KIOSK_OUT_OF_SERVICE';
  type('Kart kodu', 'K1');
  click('Giriş yap');
  await waitFor(() => expect(reset).toHaveBeenCalled());
  code = 'POS_KIOSK_MEMBER_OFF';
  click('Giriş yap');
  expect(await screen.findByText('Sepet · 1 ürün')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Üye girişi' })).toBeNull();
  expect(screen.getByText('Üye girişi şu an kapalı. Siparişinize üyeliksiz devam edebilirsiniz.')).toBeVisible();
});

it('girişin süresi dolarsa sipariş üyesiz gitmez, yeniden giriş istenir', async () => {
  const k = kiosk({ '/order': () => { throw new ApiError(409, 'Üye girişi sona erdi. Yeniden giriş yapın.', 'POS_KIOSK_MEMBER_EXPIRED'); } });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  await box();
  fireEvent.click(await send());
  expect(await screen.findByText('Üye girişi sona erdi. Yeniden giriş yapın.')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Üyelik' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Üye girişi' })).toBeVisible();
  await waitFor(() => expect(k.bodies('/quote').at(-1)).not.toHaveProperty('member'));
  expect(k.bodies('/order')).toHaveLength(1);
});

it('puan arada değişirse sipariş yazılmaz, üye yeni tutarı görüp yeniden seçer ve gönderir', async () => {
  let left = 3000;
  const k = kiosk({
    '/quote': (b) => ({ total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: spendable({ amount: left, maxAmount: left, remaining: 10000 - left }) } : {}) }),
    '/order': (b) => { if (b.loyaltyAmount !== 1000) { left = 1000; throw new ApiError(409, 'Hesabı yenileyin.', 'POS_KIOSK_LOYALTY_CHANGED', { maxAmount: 1000 }); } return { id: 's', status: 'APPROVED', number: '72', loyalty: { amount: 10000, points: 10000, remaining: 0, paid: true } }; },
  });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  fireEvent.click(await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ }));
  fireEvent.click(await send());
  expect(await screen.findByText(/siparişiniz gönderilmedi/)).toBeVisible();
  const again = await (await box()).findByRole('checkbox', { name: /Puanımı kullan · −.*10,00/ });
  expect(again).not.toBeChecked();
  fireEvent.click(again);
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('90,00');
  fireEvent.click(await send());
  expect(await screen.findByText('Sipariş no · 72')).toBeVisible();
  expect(screen.getByText('Ödemeniz tamamlandı, kasaya gitmeniz gerekmez.')).toBeVisible();
  expect(screen.queryByText(/Ödemeyi kasada/)).toBeNull();
});

it('döviz kullanan işletmede puan tutarı alanı doğru birimi belirtir', async () => {
  render(<GuestMenu menu={{ ...menuOf(BOTH), currency: 'EUR' }} api={kiosk().api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  await bySms();
  fireEvent.click(await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ }));
  expect(screen.getByRole('textbox', { name: /Kullanılacak tutar/ })).toHaveAccessibleName('Kullanılacak tutar (EUR)');
  expect(document.body).not.toHaveTextContent('₺');
});

it('üyeye bu siparişin kazancı söylenir; puanını kullanınca söz kalkar', async () => {
  const k = kiosk({ '/quote': (b) => ({ subtotal: 10000, total: 10000, discount: 0, amounts: [10000], ...(b.member ? { loyalty: spendable(), earn: { type: 'POINTS', points: 1000 } } : {}) }) });
  render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  click('Burger · Sepete ekle');
  expect(screen.queryByText(/puan kazanırsınız/)).toBeNull();
  await bySms();
  expect(await screen.findByText(/Bu siparişle ₺10,00 puan kazanırsınız/)).toBeVisible();
  fireEvent.click(await (await box()).findByRole('checkbox', { name: /Puanımı kullan/ }));
  expect(screen.queryByText(/puan kazanırsınız/)).toBeNull();
});

it('SMS ile giren üye geçen siparişini tek dokunuşla sepete ekler; çıkınca ve kartla girince bölüm yoktur', async () => {
  const past = [{ at: '2026-12-20T10:00:00Z', times: 3, names: { burger: 'Burger', eski: 'Eski ürün' }, lines: [{ menuItemId: 'burger', quantity: 2 }, { menuItemId: 'eski', quantity: 1 }] }];
  const k = kiosk({ '/member/verify': () => ayse({ past }) });
  const view = render(<GuestMenu menu={menuOf(BOTH)} api={k.api} reset={vi.fn()} />);
  expect(screen.queryByRole('region', { name: 'Geçen siparişleriniz' })).toBeNull();
  await bySms();
  const again = screen.getByRole('button', { name: /^Sepete ekle: 2 × Burger/ });
  fireEvent.click(again, { detail: 2 });
  expect(again).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Üyelikten çık' }));
  expect(screen.queryByRole('region', { name: 'Geçen siparişleriniz' })).toBeNull();
  await bySms();
  const list = within(await screen.findByRole('region', { name: 'Geçen siparişleriniz' }));
  expect(list.getByText(/2 × Burger/)).toHaveTextContent('3 kez');
  fireEvent.click(list.getByRole('button'));
  expect(screen.queryByRole('region', { name: 'Geçen siparişleriniz' })).toBeNull();
  expect(screen.getByText('Şu an verilemeyen ürünler eklenmedi: Eski ürün')).toBeVisible();
  fireEvent.click(await send());
  await screen.findByText('Sipariş no · 71');
  expect(k.bodies('/order')[0]).toMatchObject({ member: true, lines: [{ menuItemId: 'burger', quantity: 2 }] });
  view.unmount();
  const c = kiosk();
  render(<GuestMenu menu={menuOf(BOTH)} api={c.api} reset={vi.fn()} />);
  await byCard();
  await screen.findByText(/Ayşe Y\./);
  expect(screen.queryByRole('region', { name: 'Geçen siparişleriniz' })).toBeNull();
});

it('"Temizle"ye çift dokunuş geçen siparişi sepete eklemez; bölümleri artık tutmayan set önerilmez', async () => {
  const set = (min: number) => ({ ...item('set', 'Set menü'), slots: [{ id: 'ana', name: 'Ana', minSelect: 1, maxSelect: 1, components: [{ menuItemId: 'burger', name: 'Burger', groups: [] }] }, { id: 'icecek', name: 'İçecek', minSelect: min, maxSelect: 1, components: [{ menuItemId: 'kola', name: 'Kola', groups: [] }] }] });
  const past = [{ at: '2026-12-20T10:00:00Z', times: 1, lines: [{ menuItemId: 'set', quantity: 1, components: [{ slotId: 'ana', menuItemId: 'burger' }] }] }];
  const k = kiosk({ '/member/verify': () => ayse({ past }) });
  const view = render(<GuestMenu menu={menuOf(BOTH, { items: [item('burger', 'Burger'), set(0)] })} api={k.api} reset={vi.fn()} />);
  await bySms();
  click('Burger · Sepete ekle');
  // Girişin kendi beklemesi geçsin.
  const real = performance.now.bind(performance);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + 5000);
  click('Temizle');
  const again = screen.getByRole('button', { name: /^Sepete ekle: 1 × Set menü/ });
  fireEvent.click(again, { detail: 2 });
  expect(again).toBeInTheDocument();
  clock.mockRestore();
  view.unmount();
  render(<GuestMenu menu={menuOf(BOTH, { items: [item('burger', 'Burger'), set(1)] })} api={k.api} reset={vi.fn()} />);
  await bySms();
  expect(screen.queryByRole('region', { name: 'Geçen siparişleriniz' })).toBeNull();
});
