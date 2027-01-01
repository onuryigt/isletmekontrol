/** Hediye kartları: grup, üretme, dosyadan ekleme, bakiye verme, kart ayrıntısı ve hareketler. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { GiftCard, GiftGroup } from '../../../lib/giftCards';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const access = () => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
};
const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const group = (over: Partial<GiftGroup> = {}): GiftGroup => ({ id: 'g1', name: 'Yılbaşı', branchIds: [], validDays: 365, smsRequired: false, dailyAmount: null, archived: false, cards: 3, balance: 75000, loaded: 100000, granted: 0, spent: 25000, ...over });
const card = (over: Partial<GiftCard> = {}): GiftCard => ({ id: 'c1', number: '1234567890123456', groupId: 'g1', groupName: 'Yılbaşı', holderName: 'Ayşe', phone: null, balance: 25000, dailyAmount: null, expiresOn: null, state: 'ACTIVE', blockedReason: null, createdAt: '2026-12-01T09:00:00.000Z', ...over });
const page = (items: object[], over = {}) => ({ items, total: items.length, page: 1, pageSize: 50, canManage: true, ...over });

const open = (extra: Record<string, unknown> = {}, tab = '', canManage = true) => renderApp(`/panel/finans/hediye-kartlari${tab && `?sekme=${tab}`}`, {
  token: 'tok', accountId: ACCOUNT_ID,
  routes: {
    ...signedInRoutes(access()),
    'GET /finance/ledger/scope': scope,
    'GET /finance/gift-cards/groups': { items: [group()], balance: 75000, canManage, smsEnabled: true },
    'GET /finance/gift-cards/cards': page([card()], { canManage }),
    'GET /finance/gift-cards/movements': page([], { totals: [] }),
    ...extra,
  } as never,
});
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }, { timeout: 5000 }));

describe('hediye kartları', () => {
  it('grubu ekler; kartı olan grupta günlük bakiye değişmez', async () => {
    let sent: unknown;
    open({ 'POST /finance/gift-cards/groups': (r: FakeRequest) => { sent = r.body; return { id: 'g2' }; } });
    expect(await screen.findByText('Kartlarda duran toplam para: ₺750,00', undefined, { timeout: 5000 })).toBeInTheDocument();
    await click('Kart grubu ekle');
    await userEvent.type(screen.getByLabelText(/Grup adı/), 'Personel');
    await userEvent.click(screen.getByLabelText('Bakiye her gün yenilensin'));
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Günlük tutar'), '150');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(sent).toEqual({ businessId: BUSINESS_ID, name: 'Personel', branchIds: [], validDays: null, smsRequired: false, dailyAmount: 15000 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await click('Düzenle');
    expect(screen.getByLabelText('Bakiye her gün yenilensin')).toBeDisabled();
  });

  it('yükleme bonusu yüzde olarak yazılır, kartta görünür; sınır dışı oran kaydedilmez, günlük grupta alan yoktur', async () => {
    let sent: unknown;
    open({
      'GET /finance/gift-cards/groups': { items: [group({ loadBonusBp: 1250 })], balance: 75000, canManage: true, smsEnabled: true, acceptsLoadBonus: true },
      'PATCH /finance/gift-cards/groups/g1': (r: FakeRequest) => { sent = r.body; return { id: 'g1' }; },
    });
    expect(await screen.findByText(/Yüklemeye %12,5 bonus/, undefined, { timeout: 5000 })).toBeInTheDocument();
    await click('Düzenle');
    const field = screen.getByLabelText('Yükleme bonusu (%)');
    expect(field).toHaveValue('12,5');
    await userEvent.clear(field);
    await userEvent.type(field, '120');
    expect(screen.getByText('Yükleme bonusu 0 ile 100 arasında olmalı.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, '7,5');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(sent).toMatchObject({ loadBonusBp: 750 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await click('Kart grubu ekle');
    await userEvent.click(screen.getByLabelText('Bakiye her gün yenilensin'));
    expect(screen.queryByLabelText('Yükleme bonusu (%)')).toBeNull();
  });

  it('kart üretir; yanıt kaybolursa aynı kimlikle yeniden dener', async () => {
    const sent: { requestId: string; count: number; amount?: number }[] = [];
    open({ 'POST /finance/gift-cards/cards/generate': (r: FakeRequest) => { sent.push(r.body as never); return sent.length === 1 ? reply(503, { message: 'Geçici hata' }) : { batchId: 'b1', count: 50, amount: 500000 }; } });
    await click('Kart üret');
    await userEvent.type(screen.getByLabelText(/Kart sayısı/), '50');
    await userEvent.type(screen.getByLabelText('Kart başına bedelsiz bakiye'), '100');
    expect(screen.getByText('Toplam ₺5.000,00 bedelsiz bakiye verilecek.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Üret' }));
    await screen.findByRole('alert', { name: '' }).catch(() => null);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Üret' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Üret' }));
    expect(await screen.findByText(/50 kart hazır/)).toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]).toMatchObject({ groupId: 'g1', count: 50, amount: 10000 });
  });

  it('dosyadaki hatayı göndermeden, sunucunun reddettiği satırı dosya sırasıyla gösterir', async () => {
    const sent: { cards: object[] }[] = [];
    open({ 'POST /finance/gift-cards/cards/import': (r: FakeRequest) => { sent.push(r.body as never); return reply(409, { code: 'GIFT_CARD_NUMBER_IN_USE', message: '1 satırdaki numara zaten kayıtlı.', rows: [2] }); } });
    await click('Dosyadan ekle');
    const upload = (csv: string) => fireEvent.change(screen.getByLabelText('Kart dosyası'), { target: { files: [new File([csv], 'kartlar.csv')] } });
    upload('Kart No;Ad Soyad;Bakiye\nHD01;Ayşe;50\nHD01;Ali;50\n');
    expect(await screen.findByText(/Satır 3: Numara dosyada iki kez/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 kartı ekle' })).toBeDisabled();
    upload('Kart No;Ad Soyad;Bakiye\nHD01;Ayşe;50\n;;\nHD02;Ali;\n');
    await waitFor(() => expect(screen.getByRole('button', { name: '2 kartı ekle' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: '2 kartı ekle' }));
    expect(await screen.findByText('Satır 4: HD02')).toBeInTheDocument();
    expect(sent[0].cards).toEqual([{ number: 'HD01', holderName: 'Ayşe', amount: 5000 }, { number: 'HD02', holderName: 'Ali' }]);
  });

  it('kayıp kartın numarasını değiştirir, kartı kapatır, bakiye düşer', async () => {
    const sent: unknown[] = [];
    open({
      'PATCH /finance/gift-cards/cards/c1': (r: FakeRequest) => { sent.push(r.body); return card(r.body as never as Partial<GiftCard>); },
      'POST /finance/gift-cards/cards/grant': (r: FakeRequest) => { sent.push(r.body); return { batchId: 'b', count: 1, amount: -1000, skipped: 0 }; },
    }, 'kartlar');
    await click('1234567890123456 numaralı kartı aç');
    await click('Bakiye ver');
    await userEvent.type(screen.getByLabelText(/Kart başına tutar/), '10');
    await userEvent.type(screen.getByLabelText(/Neden/), 'Yanlış');
    await userEvent.click(screen.getByLabelText(/karttan düş/));
    await click('Bakiyeyi düş');
    expect(await screen.findByText('₺10,00 karttan düşüldü.')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Kapat' }).at(-1)!);
    expect(await screen.findByText('₺240,00')).toBeInTheDocument();
    await click('Kayıp kart: yeni numara');
    await userEvent.type(screen.getByLabelText(/Yeni kartın numarası/), 'YENI-77');
    await click('Numarayı değiştir');
    await waitFor(() => expect(sent.at(-1)).toEqual({ number: 'YENI-77' }));
    await waitFor(() => expect(screen.queryByLabelText(/Yeni kartın numarası/)).toBeNull());
    await click('Kartı kapat');
    await userEvent.click(within((await screen.findByText('Kart kapatılsın mı?')).closest('[role=dialog]') as HTMLElement).getByRole('button', { name: 'Kartı kapat' }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ blocked: true, blockedReason: null }));
    expect(sent[0]).toMatchObject({ groupId: 'g1', cardIds: ['c1'], amount: -1000, note: 'Yanlış' });
  });

  it('kaydedilen telefon sunucunun yazdığı biçimde görünür', async () => {
    open({ 'PATCH /finance/gift-cards/cards/c1': card({ phone: '905552223344' }) }, 'kartlar');
    await click('1234567890123456 numaralı kartı aç');
    await userEvent.type(screen.getByLabelText('Telefon'), '0555 222 33 44');
    await click('Kaydet');
    expect(await screen.findByText('Kaydedildi.')).toBeInTheDocument();
    expect(screen.getByLabelText('Telefon')).toHaveValue('905552223344');
  });

  it('hareketleri süzer; yalnız görebilen kişi değiştirme düğmesi görmez', async () => {
    const asked: string[] = [];
    open({ 'GET /finance/gift-cards/movements': (r: FakeRequest) => { asked.push(r.query.get('kind') ?? ''); return page([{ id: 'm', kind: 'SPEND', amount: -5000, balanceAfter: 20000, methodLabel: null, note: null, ticketNumber: 12, byName: 'Kasiyer', businessDate: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z', cardNumber: 'HD01' }], { totals: [{ kind: 'SPEND', count: 1, amount: -5000 }] }); } }, 'hareketler', false);
    expect(await screen.findByText('#12', undefined, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('İşlem'));
    await userEvent.click(await screen.findByRole('option', { name: 'Harcama' }));
    await waitFor(() => expect(asked).toContain('SPEND'));
    await userEvent.click(screen.getByRole('tab', { name: 'Gruplar' }));
    expect(await screen.findByRole('button', { name: 'Yılbaşı grubunun kartları' })).toBeInTheDocument();
    for (const name of ['Kart grubu ekle', 'Kart üret', 'Düzenle', 'Kaldır']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('kartların sonucu: kartın üstüne ödenen ve duran para; düğme listeyi süzer', async () => {
    const results = { days: 90, bills: 40, card: 800000, extra: 300000, extraBills: 25, idle: { days: 60, cards: 12, balance: 240000 }, expiring: { days: 30, cards: 3, balance: 45000 } };
    const groups = { items: [group()], balance: 75000, canManage: true, smsEnabled: true, results: true };
    const { api } = open({ 'GET /finance/gift-cards/groups': groups, 'GET /finance/gift-cards/results': results });
    const box = within(await screen.findByRole('region', { name: 'Kartların sonucu' }, { timeout: 5000 }));
    expect(box.getByText('Son 90 günde 40 hesap hediye kartıyla ödendi: karttan ₺8.000,00, kartın üstüne ₺3.000,00. 25 hesapta kartın üstüne ödeme yapıldı, ortalama ₺120,00.')).toBeInTheDocument();
    expect(box.getByText('3 kartın süresi 30 gün içinde doluyor, üstünde ₺450,00 var. Sahiplerine haber verin.')).toBeInTheDocument();
    expect(box.getByText('12 kart 60 gündür kullanılmadı, üstünde ₺2.400,00 duruyor.')).toBeInTheDocument();
    await userEvent.click(box.getByRole('button', { name: 'Süresi dolacak kartları göster' }));
    await waitFor(() => expect(api.find('GET', '/finance/gift-cards/cards').at(-1)?.query.get('state')).toBe('EXPIRING'));
    expect(screen.getByRole('combobox', { name: 'Durum' })).toHaveTextContent('Parası varken süresi dolacak');
  });

  it('kartların sonucu: eski sunucuda sorulmaz, kayıt yoksa görünmez', async () => {
    const { api, unmount } = open();
    await screen.findByText(/^Kartlarda duran toplam para/, undefined, { timeout: 5000 });
    expect(api.find('GET', '/finance/gift-cards/results')).toHaveLength(0);
    unmount();
    const zero = { cards: 0, balance: 0 };
    const again = open({ 'GET /finance/gift-cards/groups': { items: [group()], balance: 0, canManage: true, smsEnabled: true, results: true }, 'GET /finance/gift-cards/results': { days: 90, bills: 0, card: 0, extra: 0, extraBills: 0, idle: { days: 60, ...zero }, expiring: { days: 30, ...zero } } });
    await waitFor(() => expect(again.api.find('GET', '/finance/gift-cards/results')).toHaveLength(1), { timeout: 5000 });
    expect(screen.queryByText('Kartların sonucu')).toBeNull();
  });
});
