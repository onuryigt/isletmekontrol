import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Feedback } from './GuestActions';
import { deviceLanguage, knownPhrase, say, sayHours } from './guestSay';
import { MemberBox, MemberEntry } from './KioskMember';
import { SalesKiosk } from './SalesKiosk';
import MobileMenu, { GuestMenu, type Menu } from './MobileMenu';

// i18n-ignore: test verisi
const TURKISH = /[çğışöüÇĞİŞÖÜ]/;
const base = { groups: [], slots: [], price: 1000, discount: 0, soldOut: false };
const names = (en: string) => ({ en, pl: en });
const rich = {
  name: 'Cafe', table: 'T1', ticketToken: 't', open: true, minimum: 5000, style: { orders: true, showRequestPrice: true, calls: true, website: 'https://a.example', social: 'https://b.example', reviews: 'https://c.example' },
  wifiNetworks: [{ ssid: 'Cafe', label: null, password: 'x', qr: 'data:,' }, { ssid: 'Open', label: null, password: null, qr: 'data:,' }],
  tags: [{ id: 'v', name: 'Vegan', quick: true }, { id: 'k', name: 'Kids', quick: false }],
  items: [
    { ...base, id: 'a', name: 'Çay', names: names('Tea'), availableAt: 'Pzt, Çar · 09:00–12:00', prepMinutes: 5, soldToday: 3, allergenCodes: ['MILK', 'NUTS'], tagIds: ['v'] },
    { ...base, id: 'b', name: 'Köfte', names: names('Meatballs'), soldOut: true, saleUnit: 'KG' },
    { ...base, id: 'c', name: 'Peynir', names: names('Cheese'), saleUnit: 'KG' },
    { ...base, id: 'd', name: 'Menü', names: names('Set'), groups: [{ id: 'g', name: 'Seçim', nameI18n: names('Choice'), minSelect: 1, maxSelect: null, options: [{ id: 'o', name: 'Küçük', names: names('Small'), priceDelta: 0, active: true, isDefault: false }] }] },
  ],
} as unknown as Menu;
const client = (post = vi.fn().mockResolvedValue({ subtotal: 1000, total: 900, discount: 100, service: 50, amounts: [1000], tips: [{ percent: 10, amount: 90 }] })) => ({ get: vi.fn().mockResolvedValue({}), post });

afterEach(() => vi.unstubAllGlobals());

describe('yabancı misafir', () => {
  it.each(['en', 'pl'])('menüde Türkçe cümle görmez (%s)', async (lang) => {
    vi.stubGlobal('confirm', () => true);
    const { container } = render(<GuestMenu menu={rich} api={client()} initialLanguage={lang} />);
    const clean = () => expect(`${container.textContent!.replaceAll('Türkçe', '')} ${[...container.querySelectorAll('[aria-label],[alt],[placeholder]')].map((e) => ['aria-label', 'alt', 'placeholder'].map((a) => e.getAttribute(a)).join(' ')).join(' ')}`).not.toMatch(TURKISH);
    clean();
    if (lang === 'en') expect(container).toHaveTextContent('Mon, Wed · 09:00–12:00');
    expect(container).toHaveTextContent('Allergens · Milk (including lactose), Tree nuts');
    for (const name of ['Tea', 'Meatballs', 'Cheese', 'Set']) {
      fireEvent.click(screen.getByRole('heading', { name }).closest('article')!.querySelector('button[aria-expanded]')!);
      clean();
    }
    fireEvent.click(screen.getByText('Add to cart'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choice: choose at least 1.');
    fireEvent.click(screen.getByRole('checkbox', { name: /Small/ }));
    fireEvent.click(screen.getByText('Add to cart'));
    expect(await screen.findByText(/Promotion/)).toBeInTheDocument();
    expect(container.querySelector('.basket')).toHaveTextContent('Small');
    clean();
    fireEvent.click(screen.getByText('Call waiter'));
    expect(await screen.findByText('Your request has been sent.')).toBeInTheDocument();
    clean();
  });

  it('sabit geri bildirim formu ve üye girişi de onun dilinde', async () => {
    const auth = { session: 's' }, noop = () => undefined;
    const { container } = render(<>
      <Feedback api={client()} session="s" lang="de" />
      <MemberEntry lang="de" login={{ card: true, sms: true, spend: true }} api={client()} auth={auth} onDone={noop} onClose={noop} onOff={noop} reset={noop} />
      <MemberBox lang="de" member={{ name: 'Ada', balance: 500, program: { type: 'POINTS' } } as never} loyalty={{ canSpend: false, reason: 'NOT_ENOUGH' } as never} spend={{ on: false }} busy={false} canVerify={false} onSpend={noop} onVerify={noop} onLeave={noop} />
    </>);
    for (const text of ['Feedback geben', 'Mitglieder-Anmeldung', 'Sie haben keine Punkte für diese Bestellung.', 'Wie war Ihr Besuch?']) expect(container).toHaveTextContent(text);
    expect(container.textContent!.replace(/[öüÖÜ]/g, '')).not.toMatch(TURKISH);
  });

  it('menü telefonun dilinde açılır, sunucu iletisi seçilen dilde istenir', async () => {
    vi.stubGlobal('navigator', { ...navigator, languages: ['de-DE', 'en'], language: 'de-DE' });
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ...rich, items: [{ ...base, id: 'a', name: 'Çay', names: { de: 'Tee', en: 'Tea' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    window.location.hash = '#kod';
    render(<MobileMenu />);
    expect(await screen.findByRole('heading', { name: 'Tee' })).toBeInTheDocument();
    const langOf = (part: string) => new Headers(fetch.mock.calls.filter(([url]) => String(url).endsWith(part)).at(-1)?.[1]?.headers).get('Accept-Language');
    await waitFor(() => expect(langOf('/visit')).toBe('de'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'en' } });
    fireEvent.click(screen.getByText('Call waiter'));
    await waitFor(() => expect(langOf('/call')).toBe('en'));
  });
});

it('hiçbir ürün çevrilmemiş olsa da menü telefonun dilinde açılır ve Türkçeye geçilip geri dönülebilir', () => {
  const plain = { ...rich, items: [{ ...base, id: 'a', name: 'Tee' }] } as unknown as Menu;
  const { container } = render(<GuestMenu menu={plain} api={client()} initialLanguage="ar" />);
  const pick = screen.getByRole('combobox');
  expect(within(pick).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)).toEqual(['tr', 'ar']);
  fireEvent.change(pick, { target: { value: 'tr' } });
  expect(within(pick).getAllByRole('option')).toHaveLength(2);
  expect(container.querySelector('main')).toHaveAttribute('dir', 'ltr');
});

it('kioskta seçilen dil sunucuya da gider', async () => {
  const post = vi.fn().mockResolvedValue({ total: 1000, amounts: [1000] });
  render(<SalesKiosk api={{ get: vi.fn().mockResolvedValue({ ...rich, table: undefined, items: [{ ...base, id: 'a', name: 'Tee', names: { en: 'Tea' } }] }), post }} />);
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'en' } });
  fireEvent.click(screen.getByText('Start order'));
  fireEvent.click(await screen.findByText('Tea · Add to cart'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/quote', expect.anything(), 'en'));
});

it('menü telefonun dilinde, tanımadığımız dilde İngilizce açılır', () => {
  const at = (...languages: string[]) => vi.stubGlobal('navigator', { languages });
  at('fr-FR'); expect([deviceLanguage(), deviceLanguage(['de'])]).toEqual(['fr', 'fr']);
  at('tr-TR', 'en'); expect(deviceLanguage(['en'])).toBe('tr');
  at('pl'); expect([deviceLanguage(), deviceLanguage(['pl'])]).toEqual(['en', 'pl']);
  expect(say('tr', '{n} yıldız', { n: 3 })).toBe('3 yıldız');
  expect(sayHours('tr', 'Pzt · 09:00')).toBe('Pzt · 09:00');
});

it('misafir ekranlarının kaynağında çevirisiz Türkçe metin kalmaz', () => {
  const found: string[] = [];
  for (const file of ['MobileMenu', 'GuestActions', 'KioskMember', 'KioskParts', 'GuestBanners', 'SalesKiosk']) {
    const source = readFileSync(`src/pages/pos/delivery/${file}.tsx`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    for (const m of source.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`|>([^<>{}]*)[<{]/g)) {
      const text = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
      // `>` bir karşılaştırma ya da ok da olabilir; kod parçası metin sayılmaz.
      if (!TURKISH.test(text) || (m[4] !== undefined && /[;'()=]/.test(text))) continue;
      if (m[4] !== undefined || !knownPhrase(text)) found.push(`${file}: ${text}`);
    }
  }
  expect(found).toEqual([]);
});

describe('mutfak yoğunken', () => {
  const show = (busy: object, open: boolean, lang = 'tr') => render(<GuestMenu menu={{ ...rich, open, busy } as Menu} api={client()} initialLanguage={lang} />).container;
  it('uzayan süre misafirin dilinde yazar, sipariş sürer', () => {
    expect(show({ extra: 20, stop: false }, true, 'en')).toHaveTextContent('Your order may take about 20 minutes longer than usual.');
    fireEvent.click(screen.getByRole('heading', { name: 'Set' }).closest('article')!.querySelector('button[aria-expanded]')!);
    expect(screen.getByText('Add to cart')).toBeEnabled();
  });
  it('kioskta da duran sipariş "kapalı" diye yazılmaz', async () => {
    render(<SalesKiosk api={{ get: vi.fn().mockResolvedValue({ ...rich, table: undefined, open: false, busy: { until: new Date(Date.now() + 9e5).toISOString(), extra: 0, stop: true } }), post: vi.fn() }} />);
    expect(await screen.findByText(/çok yoğun|very busy|sehr ausgelastet/)).toBeInTheDocument();
    expect(screen.queryByText(/Mutfak şu an kapalı|kitchen is (currently )?closed/i)).toBeNull();
  });

  it('duran siparişte "kapalı" yazmaz, sepete eklenmez', () => {
    const page = show({ extra: 0, stop: true }, false);
    expect(page).toHaveTextContent('Mutfak şu an çok yoğun, yeni sipariş alınmıyor.');
    expect(page).not.toHaveTextContent('Mutfak şu an kapalı.');
    fireEvent.click(screen.getByRole('heading', { name: 'Menü' }).closest('article')!.querySelector('button[aria-expanded]')!);
    expect(screen.queryByText('Sepete ekle')).toBeNull();
  });
});
