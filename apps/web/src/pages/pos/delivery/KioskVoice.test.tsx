import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SalesKiosk } from './SalesKiosk';
import { KioskVoice } from './KioskVoice';
import { guestWords } from './guestWords';

afterEach(() => vi.unstubAllGlobals());

function device() {
  const voices = [{ lang: 'tr-TR', localService: false }, { lang: 'en-US', localService: true }];
  const synth = Object.assign(new EventTarget(), { getVoices: () => voices, speak: vi.fn(), cancel: vi.fn() });
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  const enable = () => act(() => {
    voices.push({ lang: 'tr-TR', localService: true });
    synth.dispatchEvent(new Event('voiceschanged'));
  });
  const menu = { name: 'Özel işletme', session: 'gizli', ticketToken: 'gizli', open: true,
    kioskSettings: { askPlace: true }, style: { orders: true, direct: true },
    items: [{ id: 'a', name: 'Özel ürün', names: { en: 'Tea', ar: 'شاي' }, groups: [], slots: [], price: 1000, discount: 0, soldOut: false }] };
  const api = { get: vi.fn().mockResolvedValue(menu), post: vi.fn().mockResolvedValue({ total: 1000, amounts: [1000] }) };
  return { synth, enable, api };
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const label = 'Sesli yönlendirme';

it('yerel Türkçe ses gelmeden açılmaz, seçilince yalnız sabit adımları okur, iptalde susar', async () => {
  const { synth, enable, api } = device();
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  expect(screen.queryByText(label)).toBeNull();
  enable();
  expect(synth.speak).not.toHaveBeenCalled();
  click(label);
  expect(synth.speak.mock.lastCall?.[0]).toMatchObject({ lang: 'tr-TR', voice: { localService: true, lang: 'tr-TR' }, text: expect.stringMatching(/başla/) });
  click('Siparişe başla');
  expect(synth.speak.mock.lastCall?.[0].text).toMatch(/paket/i);
  click('Burada yiyeceğim');
  expect(synth.speak.mock.lastCall?.[0].text).toMatch(/ürün/i);
  click('Özel ürün · Sepete ekle');
  await waitFor(() => expect(synth.speak.mock.lastCall?.[0].text).toMatch(/Sepeti kontrol/i));
  const calls = synth.speak.mock.calls.length;
  const quotes = api.post.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Özel ürün artır' }));
  await waitFor(() => expect(api.post.mock.calls.length).toBeGreaterThan(quotes));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled());
  expect(synth.speak).toHaveBeenCalledTimes(calls);
  expect(synth.speak.mock.calls.map(([u]) => u.text).join(' ')).not.toMatch(/Özel|gizli/);
  synth.cancel.mockClear();
  click('Vazgeç ve başa dön');
  await screen.findByText('Siparişe başla');
  expect(synth.cancel).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: label, pressed: false })).toBeVisible();
});

it('ses hatası siparişi kilitlemez', async () => {
  const { synth, enable, api } = device();
  enable();
  synth.speak.mockImplementation(() => { throw new Error(); });
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  click(label);
  expect(screen.getByRole('button', { name: label, pressed: false })).toBeVisible();
  click('Siparişe başla');
  expect(screen.getByText('Burada yiyeceğim')).toBeVisible();
});

it('ses kapatıldığında adım değişse de konuşmaz ve geciken hata yeni sesi kapatmaz', async () => {
  const { synth, enable, api } = device();
  enable();
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  click(label);
  const old = synth.speak.mock.lastCall?.[0];
  click(label);
  click('Siparişe başla');
  expect(synth.speak).toHaveBeenCalledTimes(1);
  click(label);
  act(() => old.onerror());
  expect(screen.getByRole('button', { name: label, pressed: true })).toBeVisible();
  expect(synth.speak).toHaveBeenCalledTimes(2);
});

it('erişim araçları menü diline geçer, yerel sesi yoksa susar, oturum sonunda sıfırlanır', async () => {
  const { synth, enable, api } = device();
  enable();
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  click('Alçak ekran');
  click('Siparişe başla');
  click('Burada yiyeceğim');
  const select = screen.getByLabelText('Menü dili');
  fireEvent.change(select, { target: { value: 'en' } });
  expect(screen.getByRole('button', { name: 'Lower screen', pressed: true })).toBeVisible();
  click('Large text');
  click('Voice guidance');
  expect(synth.speak.mock.lastCall?.[0]).toMatchObject({ lang: 'en-US', voice: { localService: true }, text: expect.stringMatching(/menu|item/i) });
  synth.cancel.mockClear();
  fireEvent.change(select, { target: { value: 'ar' } });
  expect(synth.cancel).toHaveBeenCalled();
  expect(screen.getByRole('group', { name: 'إعدادات الشاشة' })).toHaveAttribute('dir', 'rtl');
  expect(screen.getByRole('button', { name: 'نص كبير', pressed: true })).toBeVisible();
  expect(screen.queryByText('إرشاد صوتي')).toBeNull();
  click('إلغاء والعودة للبداية');
  await screen.findByText('Siparişe başla');
  expect(screen.getByRole('button', { name: 'Büyük yazı', pressed: false })).toBeVisible();
  expect(screen.getByRole('button', { name: label, pressed: false })).toBeVisible();
});

it.each(['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'])('%s yönlendirmesi ekrandaki ekle, ayrıntı ve gönderme düğmelerini okur', lang => {
  const { synth } = device();
  synth.getVoices().push({ lang, localService: true });
  const w = guestWords(lang);
  const { rerender } = render(<KioskVoice lang={lang} step="menu" direct />);
  click(w.voice);
  const last = () => synth.speak.mock.lastCall?.[0].text;
  expect(last()).toContain(w.add);
  expect(last()).toContain(w.details);
  rerender(<KioskVoice lang={lang} step="basket" direct />);
  expect(last()).toContain(w.send);
  rerender(<KioskVoice lang={lang} step="basket" direct={false} />);
  expect(last()).toContain(w.approve);
  expect(synth.speak).toHaveBeenCalledTimes(3);
});

it('aynı misafir dili değiştirince yalnız yeni yerel sesle devam eder', async () => {
  const { synth, enable, api } = device();
  enable();
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  click('Siparişe başla');
  click('Burada yiyeceğim');
  click(label);
  const old = synth.speak.mock.lastCall?.[0];
  synth.speak.mockClear();
  synth.cancel.mockClear();
  const select = screen.getByLabelText('Menü dili');
  fireEvent.change(select, { target: { value: 'en' } });
  act(() => old.onerror());
  expect(synth.cancel).toHaveBeenCalled();
  expect(synth.speak).toHaveBeenCalledTimes(1);
  expect(synth.speak.mock.lastCall?.[0]).toMatchObject({ lang: 'en-US', text: expect.stringContaining('Add to cart') });
  expect(screen.getByRole('button', { name: 'Voice guidance', pressed: true })).toBeVisible();
  fireEvent.change(select, { target: { value: 'ar' } });
  expect(synth.speak).toHaveBeenCalledTimes(1);
  fireEvent.change(select, { target: { value: 'en' } });
  expect(screen.getByRole('button', { name: 'Voice guidance', pressed: false })).toBeVisible();
  expect(synth.speak).toHaveBeenCalledTimes(1);
});

it('ilk dokunuşta dil seçilir, paket sorusu ve menü aynı dilde açılır, sonraki misafire taşınmaz', async () => {
  const { api, synth } = device();
  render(<SalesKiosk api={api as never} />);
  await screen.findByText('Siparişe başla');
  const picker = screen.getByLabelText('Menü dili');
  fireEvent.change(picker, { target: { value: 'en' } });
  click('Voice guidance');
  expect(synth.speak.mock.lastCall?.[0]).toMatchObject({ lang: 'en-US', text: guestWords('en').prompts.welcome });
  click('Start order');
  expect(screen.getByText(guestWords('en').where)).toBeVisible();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ar' } });
  expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
  click(guestWords('ar').eat);
  expect(screen.getByRole('combobox')).toHaveValue('ar');
  expect(screen.getByText('شاي')).toBeVisible();
  click(guestWords('ar').cancel);
  await screen.findByText('Siparişe başla');
  expect(screen.getByRole('combobox')).toHaveValue('tr');
  expect(api.post).not.toHaveBeenCalled();
});

it('hizmet dışı kiosk dil değişince sipariş açmaz', async () => {
  const { api } = device();
  const data = await api.get();
  api.get.mockResolvedValue({ ...data, kioskSettings: { outOfService: true } });
  render(<SalesKiosk api={api as never} />);
  await screen.findByText(/Hizmet dışı/);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'en' } });
  expect(screen.getByText(/Out of service/)).toBeVisible();
  expect(screen.queryByText('Start order')).toBeNull();
});

it('karşılama sırasında dil değiştiren misafirin süresini yeniler ve boşta kalınca dili sıfırlar', async () => {
  const { api } = device();
  vi.useFakeTimers();
  try {
    render(<SalesKiosk api={api as never} />);
    await act(() => vi.advanceTimersByTimeAsync(59000));
    const picker = screen.getByLabelText('Menü dili');
    fireEvent.pointerDown(picker);
    fireEvent.change(picker, { target: { value: 'en' } });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText('Start order')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(59000));
    expect(screen.getByText('Siparişe başla')).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
