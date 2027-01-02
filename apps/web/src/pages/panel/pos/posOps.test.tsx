import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { bpInput, bpOf, eventDetailText, kurusInput, kurusOf, type OpsAdmin, type OpsLog, type OpsLogEvent, opsLogPath, serviceChargeText, wholePercentOf } from '../../../lib/posOps';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const ROLE_WAITER = '77777777-7777-4777-8777-777777777777';
const ROLE_MANAGER = '88888888-8888-4888-8888-888888888888';
const RULES = '/panel/satis-ekrani/islem-kurallari';
const LOG = '/panel/satis-ekrani/islem-gunlugu';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const RULE_LABELS: [OpsAdmin['rules'][number]['action'], string, string][] = [
  ['LINE_VOID', 'Kalem iptali', 'POS_VOID'],
  ['TICKET_CANCEL', 'Adisyon iptali', 'POS_VOID'],
  ['TREAT', 'İkram', 'POS_TREAT'],
  ['PRICE_DROP', 'Fiyat düşürme', 'POS_PRICE_OVERRIDE'],
  ['PAYMENT_DELETE', 'Ödeme silme', 'POS_VOID'],
  ['WASTE', 'Zayi', 'POS_WASTE'],
  ['DISCOUNT', 'İndirim', 'POS_DISCOUNT'],
  ['REFUND', 'İade', 'POS_VOID'],
];

const ops = (over: Partial<OpsAdmin> = {}): OpsAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  policy: {
    serviceChargeType: 'NONE',
    serviceChargeValue: 0,
    serviceChargeAuto: false,
    serviceChargeOrderTypes: ['DINE_IN'],
    allowedDiscountRates: [10, 20],
    onlyDefinedDiscounts: false,
    updatedByName: 'Ayşe Yılmaz',
    updatedAt: '2026-12-10T09:00:00.000Z',
  },
  reasonKinds: [
    { key: 'VOID', label: 'İptal' },
    { key: 'WASTE', label: 'Zayi' },
    { key: 'TREAT', label: 'İkram' },
    { key: 'CANCEL', label: 'Adisyon iptali' },
    { key: 'DISCOUNT', label: 'İndirim' },
    { key: 'PRICE', label: 'Fiyat değişikliği' },
  ],
  reasons: [
    { id: 'r1', kind: 'TREAT', name: 'Müdavim', needsNote: false, sortOrder: 0, archived: false },
    { id: 'r2', kind: 'TREAT', name: 'Gecikme telafisi', needsNote: false, sortOrder: 1, archived: false },
    { id: 'r3', kind: 'TREAT', name: 'Doğum günü', needsNote: false, sortOrder: 2, archived: true },
  ],
  defaultReasons: { VOID: ['Yanlış giriş', 'Müşteri vazgeçti', 'Diğer'], TREAT: ['Müdavim', 'Diğer'] },
  discounts: [{ id: 'd1', name: 'Öğrenci', type: 'PERCENT', value: 1000, scope: 'ANY', sortOrder: 0, archived: false }],
  rules: RULE_LABELS.map(([action, label, permission]) => ({ action, label, permission, enabled: action === 'TICKET_CANCEL', threshold: 0, laterStage: action === 'PAYMENT_DELETE' || action === 'REFUND' ? 'POS-5' : null })),
  limits: [
    { roleId: ROLE_WAITER, roleName: 'Garson', approver: false, maxDiscountPercent: 10, maxDiscountAmount: null, maxTreatDaily: 50000, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null },
    { roleId: ROLE_MANAGER, roleName: 'Vardiya müdürü', approver: true, maxDiscountPercent: null, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null },
  ],
  mergeUndoMinutes: 10,
  ...over,
});

const event = (over: Partial<OpsLogEvent> = {}): OpsLogEvent => ({
  id: 'e1',
  at: '2026-12-12T18:30:00.000Z',
  type: 'DISCOUNT',
  label: 'İndirim',
  branchName: 'Kadıköy',
  ticketId: 't1',
  ticketNumber: 42,
  tableName: 'Bahçe 3',
  actorName: 'Deniz Kaya',
  amount: 4500,
  reason: 'Müdavim',
  note: 'Hesapta indirim istedi',
  detail: { scope: 'TICKET', percent: 35, type: 'PERCENT', value: 3500 },
  approverName: 'Ece Demir',
  approvalReasons: ['LIMIT'],
  flags: [{ key: 'LARGE_DISCOUNT', label: '%30 ve üstü indirim' }],
  ...over,
});

const opsLog = (over: Partial<OpsLog> = {}): OpsLog => ({
  from: '2026-12-06T21:00:00.000Z',
  to: '2026-12-13T20:59:59.999Z',
  events: [event(), event({ id: 'e2', type: 'TREAT', label: 'İkram', amount: 9000, reason: 'Müdavim', note: null, detail: { name: 'Latte', quantity: 2 }, approverName: null, approvalReasons: [], flags: [], actorName: 'Ece Demir' })],
  truncated: false,
  byStaff: [
    { name: 'Deniz Kaya', counts: { DISCOUNT: 1 }, amounts: { DISCOUNT: 4500 }, approved: 1, flagged: 1 },
    { name: 'Ece Demir', counts: { TREAT: 1 }, amounts: { TREAT: 9000 }, approved: 0, flagged: 0 },
  ],
  flagLabels: { LARGE_DISCOUNT: '%30 ve üstü indirim', PIN_FAILED: "Onay PIN'i hatalı girildi" },
  typeLabels: { DISCOUNT: 'İndirim', TREAT: 'İkram', VOID_LINE: 'Kalem iptali' },
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [
    { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  ],
  'GET /pos/ops': ops(),
  'GET /pos/ops/log': opsLog(),
  ...extra,
});

describe('işlem kuralları yardımcıları', () => {
  it('kuruş, on binde ve yüzde dönüşümleri', () => {
    expect(kurusOf('25')).toBe(2500);
    expect(kurusOf('17,50')).toBe(1750);
    expect(kurusOf('1.250,5')).toBe(125050);
    expect(kurusOf('-3')).toBeNull();
    expect(kurusOf('abc')).toBeNull();
    expect(kurusInput(1750)).toBe('17,50');
    expect(kurusInput(2500)).toBe('25');
    expect(bpOf('10')).toBe(1000);
    expect(bpOf('%12,5')).toBe(1250);
    expect(bpOf('0')).toBeNull();
    expect(bpOf('101')).toBeNull();
    expect(bpInput(1250)).toBe('12,5');
    expect(wholePercentOf('30')).toBe(30);
    expect(wholePercentOf('12,5')).toBeNull();
    expect(wholePercentOf('0', 1)).toBeNull();
    expect(serviceChargeText({ serviceChargeType: 'PERCENT', serviceChargeValue: 1000 })).toBe('%10');
    expect(serviceChargeText({ serviceChargeType: 'PER_GUEST', serviceChargeValue: 1500 })).toMatch(/^kişi başı .*15,00/);
  });

  it('günlük adresi yerel gün başı ve sonuyla gider; ayrıntı metni', () => {
    const path = opsLogPath({ businessId: BUSINESS_ID, from: '2026-12-01', to: '2026-12-07', suspicious: true });
    const q = new URLSearchParams(path.split('?')[1]);
    expect(new Date(q.get('from')!).getTime()).toBe(new Date(2026, 11, 1).getTime());
    expect(new Date(q.get('to')!).getTime()).toBe(new Date(2026, 11, 7, 23, 59, 59, 999).getTime());
    expect(q.get('suspicious')).toBe('true');
    expect(q.has('branchId')).toBe(false);
    expect(eventDetailText({ type: 'TREAT', detail: { name: 'Latte', quantity: 2 } })).toBe('2 × Latte');
    expect(eventDetailText({ type: 'PRICE_OVERRIDE', detail: { name: 'Latte', quantity: 1, from: 8500, to: 6000 } })).toMatch(/^Latte · .*85,00 → .*60,00$/);
    expect(eventDetailText({ type: 'MOVE_TABLE', detail: { from: { name: 'Bahçe 1' }, to: { name: 'Salon 4' } } })).toBe('Bahçe 1 → Salon 4');
    expect(eventDetailText({ type: 'DISCOUNT', detail: null })).toBe('');
  });
});

describe('işlem kuralları sayfası', () => {
  it('yükler; servis ücreti ve indirim ayarını değiştirip bütün gövdeyi gönderir', async () => {
    const user = userEvent.setup();
    let stored = ops();
    const { api } = renderApp(RULES, {
      ...signedIn,
      routes: routes({
        'GET /pos/ops': () => stored,
        'PUT /pos/ops/policy': (r: FakeRequest) => {
          const { businessId: _b, ...p } = r.body;
          stored = ops({ policy: { ...p, updatedByName: 'Ayşe Yılmaz', updatedAt: '2026-12-13T09:00:00.000Z' } });
          return { ok: true };
        },
      }),
    });
    const section = await screen.findByRole('region', { name: 'Servis ücreti' });
    expect(within(section).getByText(/Son değişiklik: Ayşe Yılmaz/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();

    await user.click(within(section).getByRole('combobox', { name: 'Servis ücreti' }));
    await user.click(await screen.findByRole('option', { name: 'Yüzde (adisyon tutarından)' }));
    const rate = within(section).getByRole('textbox', { name: 'Oran' });
    await user.type(rate, '12,5');
    await user.click(within(section).getByLabelText('Yeni adisyona kendiliğinden ekle'));
    await user.click(within(section).getByLabelText('Paket servis'));

    const discount = screen.getByRole('region', { name: 'İndirim' });
    await user.click(within(discount).getByRole('button', { name: '%20 oranını kaldır' }));
    await user.type(within(discount).getByLabelText('Oran ekle'), '15{Enter}');
    await user.type(within(discount).getByLabelText('Oran ekle'), '10');
    await user.click(within(discount).getByRole('button', { name: 'Ekle' }));
    expect(within(discount).getByText('%10 zaten listede.')).toBeInTheDocument();
    await user.click(within(discount).getByLabelText('Yalnız tanımlı indirimler'));

    expect(screen.getByText('Kaydedilmemiş değişiklik var')).toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/pos/ops/policy')).toHaveLength(1));
    expect(api.find('PUT', '/pos/ops/policy')[0].body).toEqual({
      businessId: BUSINESS_ID,
      serviceChargeType: 'PERCENT',
      serviceChargeValue: 1250,
      serviceChargeAuto: true,
      serviceChargeOrderTypes: ['DINE_IN', 'DELIVERY'],
      allowedDiscountRates: [10, 15],
      onlyDefinedDiscounts: true,
    });
    expect(await screen.findByText(/Kaydedildi\. Terminaller/)).toBeInTheDocument();
    expect(screen.queryByText('Kaydedilmemiş değişiklik var')).not.toBeInTheDocument();
  });

  it('geçersiz tutarla kaydedilemez; sekme değiştirirken kaydedilmemiş değişiklik sorulur', async () => {
    const user = userEvent.setup();
    renderApp(RULES, { ...signedIn, routes: routes() });
    const section = await screen.findByRole('region', { name: 'Servis ücreti' });
    await user.click(within(section).getByRole('combobox', { name: 'Servis ücreti' }));
    await user.click(await screen.findByRole('option', { name: 'Kişi başı tutar' }));
    await user.type(within(section).getByRole('textbox', { name: 'Kişi başı tutar' }), 'abc');
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(screen.getByText(/Servis ücreti tutarını TL olarak yazın/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Onay kuralları ve rol limitleri' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklikleri at' }));
    expect(await screen.findByRole('list', { name: 'Onay kuralları' })).toBeInTheDocument();
  });

  it('kendi listesi olmayan türde hazır liste gösterilir ve kopyalanır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=sebepler`, { ...signedIn, routes: routes({ 'POST /pos/ops/reasons/defaults/VOID': reply(201, { created: 3 }) }) });
    const defaults = await screen.findByRole('list', { name: 'İptal: hazır sebepler' });
    expect(within(defaults).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Yanlış giriş', 'Müşteri vazgeçti', 'Diğer']);
    expect(screen.getByText('Şu an satış ekranında bu liste kullanılıyor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzenlemek için kopyala' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/reasons/defaults/VOID')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/reasons/defaults/VOID')[0].query.get('businessId')).toBe(BUSINESS_ID);
  });

  it('"Diğer" diye sık yazılanı türünün listesine ekler, hiç seçilmeyenleri arşivler; eski sunucuya sormaz', async () => {
    const user = userEvent.setup();
    const show = (known: boolean) => renderApp(`${RULES}?sekme=sebepler`, { ...signedIn, routes: routes({
      'GET /pos/ops': { ...ops(), ...(known ? { reasonSuggestions: true } : {}) },
      'GET /pos/ops/reasons/suggestions': { days: 90, suggestions: [{ kind: 'VOID', text: 'yanlış masa', uses: 14, days: 9 }], unused: [{ id: 'r1', kind: 'TREAT', name: 'Gecikme telafisi' }] },
      'POST /pos/ops/reasons': reply(201, { id: 'r9' }), 'PATCH /pos/ops/reasons/r1': { ok: true },
    }) });
    const { api, unmount } = show(true);
    await user.click(await screen.findByRole('button', { name: '"yanlış masa" açıklamasını İptal sebeplerine ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/reasons')[0]?.body).toEqual({ businessId: BUSINESS_ID, kind: 'VOID', name: 'yanlış masa', needsNote: false, keepDefaults: true }));
    expect(screen.getByText(/9 günde 14 kez/)).toBeInTheDocument();
    expect(screen.getByText(/hiç seçilmeyen sebepler: Gecikme telafisi \(İkram\)/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hepsini arşivle' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Hepsini arşivle' }));
    const ask = await screen.findByRole('dialog', { name: 'Arşivlensin mi?' });
    expect(ask).toHaveTextContent('Gecikme telafisi (İkram)');
    expect(api.find('PATCH', '/pos/ops/reasons/r1')).toEqual([]);
    await user.click(within(ask).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/reasons/r1')[0]?.body).toEqual({ archived: true }));
    unmount();
    const old = show(false);
    await screen.findByRole('list', { name: 'İptal: hazır sebepler' });
    expect(old.api.find('GET', '/pos/ops/reasons/suggestions')).toEqual([]);
  });

  it('sebep listesinde ekleme, açıklama isteği, sıralama, arşiv ve geri alma', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=sebepler`, {
      ...signedIn,
      routes: routes({ 'POST /pos/ops/reasons': reply(201, { id: 'r9' }), 'PATCH /pos/ops/reasons/r1': { ok: true }, 'PATCH /pos/ops/reasons/r2': { ok: true }, 'PATCH /pos/ops/reasons/r3': { ok: true } }),
    });
    await user.click(await screen.findByRole('tab', { name: 'İkram (2)' }));
    const list = await screen.findByRole('list', { name: 'İkram sebepleri' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Müdavim', 'Gecikme telafisi']);

    await user.type(screen.getByLabelText('Yeni sebep'), 'müdavim');
    await user.click(screen.getByRole('button', { name: 'Ekle' }));
    expect(screen.getByText('"müdavim" bu listede zaten var.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Yeni sebep'));
    await user.type(screen.getByLabelText('Yeni sebep'), 'Diğer');
    await user.click(screen.getByLabelText('Açıklama istesin'));
    await user.click(screen.getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/reasons')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/reasons')[0].body).toEqual({ businessId: BUSINESS_ID, kind: 'TREAT', name: 'Diğer', needsNote: true });

    await user.click(within(list).getByLabelText('Gecikme telafisi: açıklama ister'));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/reasons/r2')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/reasons/r2')[0].body).toEqual({ needsNote: true });

    expect(within(list).getByRole('button', { name: 'Müdavim yukarı taşı' })).toBeDisabled();
    await user.click(within(list).getByRole('button', { name: 'Gecikme telafisi yukarı taşı' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/reasons/r1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/reasons/r2')[1].body).toEqual({ sortOrder: 0 });
    expect(api.find('PATCH', '/pos/ops/reasons/r1')[0].body).toEqual({ sortOrder: 1 });

    await user.click(within(list).getByRole('button', { name: 'Müdavim sebebini arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/reasons/r1')).toHaveLength(2));
    expect(api.find('PATCH', '/pos/ops/reasons/r1')[1].body).toEqual({ archived: true });

    await user.click(screen.getByRole('button', { name: 'Arşivdekileri göster (1)' }));
    await user.click(screen.getByRole('button', { name: 'Doğum günü sebebini arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/reasons/r3')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/reasons/r3')[0].body).toEqual({ archived: false });
  });

  it('D·P7/12–13 ad ve türe göre sıralar', async () => {
    const user = userEvent.setup();
    const base = ops().discounts[0];
    const data = ops({ discounts: [{ ...base, name: 'Z grubu', type: 'AMOUNT' }, { ...base, id: 'd2', name: 'A grubu' }] });
    renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: routes({ 'GET /pos/ops': data }) });
    const table = await screen.findByRole('table', { name: 'İndirim türleri' });
    for (const [order, first] of [['Ad A–Z', 'A grubu'], ['Tür · önce tutar', 'Z grubu']]) {
      await user.click(screen.getByLabelText('İndirim sırası'));
      await user.click(await screen.findByRole('option', { name: order }));
      expect(within(table).getAllByRole('row')[1]).toHaveTextContent(first);
    }
  });

  it('indirim türü eklenir, düzenlenir (yalnız değişen alan) ve arşivlenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, {
      ...signedIn,
      routes: routes({ 'POST /pos/ops/discounts': reply(201, { id: 'd2' }), 'PATCH /pos/ops/discounts/d1': { ok: true } }),
    });
    const table = await screen.findByRole('table', { name: 'İndirim türleri' });
    expect(within(table).getByText('Öğrenci')).toBeInTheDocument();
    expect(within(table).getByText('%10')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'İndirim türü ekle' }));
    let dialog = await screen.findByRole('dialog', { name: 'İndirim türü ekle' });
    await user.type(within(dialog).getByLabelText(/^Ad/), 'Kusurlu ürün');
    await user.click(within(dialog).getByRole('combobox', { name: 'Tür' }));
    await user.click(await screen.findByRole('option', { name: 'Tutar' }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Tutar/ }), '20');
    await user.click(within(dialog).getByRole('combobox', { name: 'Kapsam' }));
    await user.click(await screen.findByRole('option', { name: 'Yalnız kalemde' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/discounts')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/discounts')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Kusurlu ürün', type: 'AMOUNT', value: 2000, scope: 'LINE', maxAmount: null, noteRequired: false, roleIds: [], active: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'İndirim türü ekle' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Öğrenci indirimini düzenle' }));
    dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    const value = within(dialog).getByRole('textbox', { name: /^Oran/ });
    expect(value).toHaveValue('10');
    await user.clear(value);
    await user.type(value, '15');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ type: 'PERCENT', value: 1500 });

    await user.click(screen.getByRole('button', { name: 'Öğrenci indirimini arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'İndirim türünü arşivle' });
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(2));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[1].body).toEqual({ archived: true });
  });

  it('onay kurallarında eşik TL olarak kuruşa çevrilip sekiz kural birlikte gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'PUT /pos/ops/rules': { ok: true } }) });
    const list = await screen.findByRole('list', { name: 'Onay kuralları' });
    // POS-5 ile ödeme silme ve iade kuralları etkin: "sonraki aşama" notu çıkmaz.
    expect(within(list).queryAllByText('Ödeme aşamasıyla (POS-5) etkin olur')).toHaveLength(0);
    expect(screen.getByText(/yerindeki|yanındaki yönetici kendi PIN'ini/)).toBeInTheDocument();
    expect(screen.getByText(/uzaktan verir/)).toHaveTextContent('iade kuralı onlara da uygulanır');
    const treat = within(list).getByRole('listitem', { name: 'İkram' });
    expect(within(treat).getByLabelText('İkram eşiği')).toBeDisabled();
    await user.click(within(treat).getByRole('switch', { name: 'İkram' }));
    await user.type(within(treat).getByLabelText('İkram eşiği'), '250');
    expect(within(treat).getByText(/250,00 ve üstü onay ister/)).toBeInTheDocument();
    const cancel = within(list).getByRole('listitem', { name: 'Adisyon iptali' });
    expect(within(cancel).getByText(/Her zaman onay ister/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/rules')).toHaveLength(1));
    const body = api.find('PUT', '/pos/ops/rules')[0].body;
    expect(body.businessId).toBe(BUSINESS_ID);
    expect(body.rules).toHaveLength(8);
    expect(body.rules.find((r: { action: string }) => r.action === 'TREAT')).toEqual({ action: 'TREAT', enabled: true, threshold: 25000 });
    expect(body.rules.find((r: { action: string }) => r.action === 'TICKET_CANCEL')).toEqual({ action: 'TICKET_CANCEL', enabled: true, threshold: 0 });
    expect(body.rules.find((r: { action: string }) => r.action === 'REFUND')).toEqual({ action: 'REFUND', enabled: false, threshold: 0 });
  });

  it('müdürün iadesi de onay istesin: iade kuralının altında, varsayılan açık; sahip kapatır, sahip olmayan kapatamaz', async () => {
    const user = userEvent.setup();
    const withRefund = (canTurnOff: boolean) => {
      const base = ops({ refundSecondApproval: { enabled: true, canTurnOff } });
      return { ...base, rules: base.rules.map((r) => (r.action === 'REFUND' ? { ...r, enabled: true, threshold: 50000 } : r)) };
    };
    const { api, unmount } = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': withRefund(true), 'PUT /pos/ops/rules': { ok: true } }) });
    const name = 'Müdürün iadesi de onay istesin';
    const refund = await screen.findByRole('listitem', { name: 'İade' });
    const sw = within(refund).getByRole('switch', { name });
    expect(sw).toBeChecked();
    expect(sw).toHaveAccessibleDescription(/Hesap sahibi onay beklemez/);
    await user.click(sw);
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/rules')).toHaveLength(1));
    expect(api.find('PUT', '/pos/ops/rules')[0].body.refundSecondApproval).toBe(false);
    unmount();
    renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': withRefund(false) }) });
    const other = within(await screen.findByRole('listitem', { name: 'İade' })).getByRole('switch', { name });
    expect(other).toBeDisabled();
    expect(other).toHaveAccessibleDescription(/yalnız hesap sahibi kapatabilir/);
  });

  it('ödeme silme onayı ayrı ayardır: iade onayının yanında, kendi başına kapanır; sahip olmayan kapatamaz, eski sunucuda görünmez', async () => {
    const user = userEvent.setup();
    const withRefund = (patch: object) => {
      const base = ops({ refundSecondApproval: { enabled: true, canTurnOff: true }, ...patch });
      return { ...base, rules: base.rules.map((r) => (r.action === 'REFUND' ? { ...r, enabled: true, threshold: 50000 } : r)) };
    };
    const name = 'Müdür alınmış ödemeyi silerken de onay istensin';
    const open = async (patch: object) => {
      const app = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': withRefund(patch), 'PUT /pos/ops/rules': { ok: true } }) });
      return { ...app, refund: within(await screen.findByRole('listitem', { name: 'İade' })) };
    };
    const a = await open({ paymentVoidApproval: { enabled: true, canTurnOff: true } });
    const sw = a.refund.getByRole('switch', { name });
    expect(sw).toBeChecked();
    expect(sw).toHaveAccessibleDescription(/15 dakikadan eski.*Hesap sahibi onay beklemez/);
    await user.click(sw);
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(a.api.find('PUT', '/pos/ops/rules')).toHaveLength(1));
    const body = a.api.find('PUT', '/pos/ops/rules')[0].body;
    expect(body.paymentVoidApproval).toBe(false);
    expect(body).not.toHaveProperty('refundSecondApproval');
    a.unmount();
    const b = await open({ paymentVoidApproval: { enabled: true, canTurnOff: false } });
    expect(b.refund.getByRole('switch', { name })).toBeDisabled();
    b.unmount();
    const c = await open({});
    expect(c.refund.queryByRole('switch', { name })).toBeNull();
  });

  it('rol limitlerinde boş alan null (sınırsız) gider; onaycı rol düzenlenmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=limitler`, { ...signedIn, routes: routes({ 'PUT /pos/ops/limits': { ok: true } }) });
    expect(await screen.findByText('Onaycı — limit uygulanmaz')).toBeInTheDocument();
    expect(screen.queryByLabelText('Vardiya müdürü: İndirim en çok')).not.toBeInTheDocument();
    const pct = screen.getByLabelText('Garson: İndirim en çok');
    expect(pct).toHaveValue('10');
    expect(screen.getByLabelText('Garson: Günlük ikram')).toHaveValue('500');
    await user.clear(pct);
    await user.type(screen.getByLabelText('Garson: Günlük iptal adedi'), '3');
    await user.type(screen.getByLabelText('Garson: Fiyat düşürme en çok'), '150');
    expect(screen.getByRole('button', { name: 'Limitleri kaydet' })).toBeDisabled();
    expect(screen.getByText(/Garson: Fiyat düşürme en çok geçersiz/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Garson: Fiyat düşürme en çok'));
    await user.type(screen.getByLabelText('Garson: Fiyat düşürme en çok'), '15');
    await user.clear(screen.getByLabelText('Garson: Günlük ikram'));
    await user.type(screen.getByLabelText('Garson: Günlük ikram'), '750,50');
    await user.click(screen.getByRole('button', { name: 'Limitleri kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/limits')).toHaveLength(1));
    expect(api.find('PUT', '/pos/ops/limits')[0].body).toEqual({
      businessId: BUSINESS_ID,
      limits: [
        { roleId: ROLE_WAITER, maxDiscountPercent: null, maxDiscountAmount: null, maxTreatDaily: 75050, maxVoidCountDaily: 3, maxVoidAmountDaily: null, maxPriceDropPercent: 15 },
      ],
    });
  });

  it('yükleme hatasında tekrar dene gösterilir', async () => {
    renderApp(RULES, { ...signedIn, routes: routes({ 'GET /pos/ops': reply(500, { message: 'Sunucu hatası' }) }) });
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
});

describe('işlem günlüğü', () => {
  it('personel özeti, işaretler ve kayıtları gösterir; süzgeçler isteğe yansır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(LOG, { ...signedIn, routes: routes() });
    const summary = await screen.findByRole('list', { name: 'Personel özeti' });
    const deniz = within(summary).getByRole('listitem', { name: 'Deniz Kaya' });
    expect(within(deniz).getByText('1 şüpheli')).toBeInTheDocument();
    expect(within(deniz).getByText('1 işlemi yönetici onayıyla')).toBeInTheDocument();
    expect(within(summary).getByRole('listitem', { name: 'Ece Demir' })).toHaveTextContent('Şüpheli yok');

    const table = screen.getByRole('table', { name: 'İşlem kayıtları' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText('%30 ve üstü indirim')).toBeInTheDocument();
    expect(within(rows[1]).getByText('#42 · Bahçe 3 · Kadıköy')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Ece Demir (limit)')).toBeInTheDocument();
    expect(within(rows[1]).getByText('“Hesapta indirim istedi”')).toBeInTheDocument();
    expect(within(rows[2]).getByText('2 × Latte')).toBeInTheDocument();

    const first = api.find('GET', '/pos/ops/log')[0];
    expect(first.query.get('businessId')).toBe(BUSINESS_ID);
    expect(first.query.has('suspicious')).toBe(false);
    expect(first.query.has('branchId')).toBe(false);

    await user.click(screen.getByLabelText('Yalnız şüpheli'));
    await waitFor(() => expect(api.find('GET', '/pos/ops/log').some((c) => c.query.get('suspicious') === 'true')).toBe(true));
    expect(screen.getByTestId('location').dataset.search).toContain('supheli=1');

    await user.click(screen.getByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/pos/ops/log').some((c) => c.query.get('branchId') === BRANCH2 && c.query.get('suspicious') === 'true')).toBe(true));

    await user.click(screen.getByRole('combobox', { name: 'İşlem türü' }));
    await user.click(await screen.findByRole('option', { name: 'İkram' }));
    expect(within(screen.getByRole('table', { name: 'İşlem kayıtları' })).getAllByRole('row')).toHaveLength(2);
  });

  it('boş sonuçta ve kesilmiş listede uyarı', async () => {
    renderApp(`${LOG}?supheli=1`, { ...signedIn, routes: routes({ 'GET /pos/ops/log': opsLog({ events: [], byStaff: [], truncated: true }) }) });
    expect(await screen.findByText('Bu aralıkta şüpheli işlem yok')).toBeInTheDocument();
    expect(screen.getByText(/yalnız en yeni 1000 işlem gösteriliyor/)).toBeInTheDocument();
  });

  it('hata durumunda tekrar dene', async () => {
    renderApp(LOG, { ...signedIn, routes: routes({ 'GET /pos/ops/log': reply(400, { statusCode: 400, code: 'POS_RANGE_TOO_LONG', message: 'En çok 93 günlük aralık seçin.' }) }) });
    expect(await screen.findByText('En çok 93 günlük aralık seçin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
});

/** Dar/orta ekranı taklit eder: `max-width` sorguları eşleşir. */
function withNarrowScreen(run: () => Promise<void>) {
  const orig = window.matchMedia;
  window.matchMedia = ((query: string) => ({ ...orig(query), matches: query.includes('max-width'), media: query })) as typeof window.matchMedia;
  return run().finally(() => {
    window.matchMedia = orig;
  });
}

const previewSide = (count: number, amount: number, staff: { name: string; count: number }[] = []) => ({
  count,
  amount,
  perDay: count / 30,
  topStaff: staff.map((s) => ({ membershipId: null, name: s.name, count: s.count, amount: 0 })),
});

const preview = (over: Record<string, unknown> = {}) => ({
  basis: 'RULE_ONLY',
  businessId: BUSINESS_ID,
  branchId: null,
  timezone: 'Europe/Istanbul',
  days: 30,
  from: '2026-11-14T21:00:00.000Z',
  to: '2026-12-13T20:00:00.000Z',
  approverEventsExcluded: 4,
  truncated: false,
  actions: [
    { action: 'TICKET_CANCEL', label: 'Adisyon iptali', current: previewSide(3, 45000), proposed: previewSide(3, 45000), delta: { count: 0, amount: 0 } },
    { action: 'TREAT', label: 'İkram', current: previewSide(0, 0), proposed: previewSide(12, 96000, [{ name: 'Deniz Kaya', count: 7 }]), delta: { count: 12, amount: 96000 } },
    { action: 'WASTE', label: 'Zayi', current: previewSide(0, 0), proposed: previewSide(0, 0), delta: { count: 0, amount: 0 } },
  ],
  ...over,
});

const branchOps = (over: Partial<OpsAdmin> = {}) =>
  ops({
    branches: [
      { id: BRANCH_ID, name: 'Kadıköy', approverCount: 2 },
      { id: BRANCH2, name: 'Moda', approverCount: 0 },
    ],
    approverCount: 2,
    branchRules: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', action: 'TREAT', label: 'İkram', enabled: true, threshold: 30000, permission: 'POS_TREAT', updatedByName: 'Ayşe Yılmaz', updatedAt: '2026-12-10T09:00:00.000Z' }],
    ...over,
  });

describe('onay kuralları: şube kapsamı ve önizleme (POS-4b)', () => {
  it('işletme kapsamında şube kuralı görünür; şube seçilince işletme kuralını kullanan işlem ve "işletme kuralına dön" (inherit) gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': branchOps(), 'PUT /pos/ops/rules': { ok: true }, 'POST /pos/ops/rules/preview': preview() }) });
    const list = await screen.findByRole('list', { name: 'Onay kuralları' });
    expect(within(list).getByRole('listitem', { name: 'İkram' })).toHaveTextContent(/Şube kuralı: Kadıköy \(₺300,00 ve üstü onay ister\)/);

    await user.click(screen.getByRole('combobox', { name: 'Kural kapsamı' }));
    await user.click(await screen.findByRole('option', { name: /Kadıköy · 1 özel kural/ }));
    expect(screen.getByTestId('location').dataset.search).toContain(`kapsam=${BRANCH_ID}`);
    const blist = await screen.findByRole('list', { name: 'Onay kuralları' });
    const treat = within(blist).getByRole('listitem', { name: 'İkram' });
    expect(within(treat).getByText('Şubeye özel')).toBeInTheDocument();
    expect(within(treat).getByLabelText('İkram eşiği')).toHaveValue('300');
    const waste = within(blist).getByRole('listitem', { name: 'Zayi' });
    expect(waste).toHaveTextContent('İşletme kuralını kullanıyor: kural kapalı');
    expect(within(waste).queryByLabelText('Zayi eşiği')).not.toBeInTheDocument();

    // İkram işletme kuralına döner; Zayi şubeye özel olur.
    await user.click(within(treat).getByRole('button', { name: 'İkram: işletme kuralına dön' }));
    await user.click(within(waste).getByRole('button', { name: 'Zayi: şubeye özel kural' }));
    await user.click(within(waste).getByRole('switch', { name: 'Zayi' }));
    await user.type(within(waste).getByLabelText('Zayi eşiği'), '100');
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/rules')).toHaveLength(1));
    const body = api.find('PUT', '/pos/ops/rules')[0].body;
    expect(body.branchId).toBe(BRANCH_ID);
    expect(body.rules).toHaveLength(8);
    expect(body.rules.find((r: { action: string }) => r.action === 'TREAT')).toEqual({ action: 'TREAT', inherit: true });
    expect(body.rules.find((r: { action: string }) => r.action === 'WASTE')).toEqual({ action: 'WASTE', enabled: true, threshold: 10000 });
    expect(body.rules.find((r: { action: string }) => r.action === 'LINE_VOID')).toEqual({ action: 'LINE_VOID', inherit: true });
  });

  it('onaycısı olmayan şubede uyarı; 422 APPROVER_REQUIRED anlaşılır gösterilir', async () => {
    const user = userEvent.setup();
    renderApp(`${RULES}?sekme=onay&kapsam=${BRANCH2}`, {
      ...signedIn,
      routes: routes({
        'GET /pos/ops': branchOps(),
        'POST /pos/ops/rules/preview': preview({ branchId: BRANCH2 }),
        'PUT /pos/ops/rules': reply(422, { statusCode: 422, code: 'APPROVER_REQUIRED', actions: ['TREAT'], branchId: BRANCH2, message: 'Moda şubesinde İkram için onay verebilecek kimse yok.' }),
      }),
    });
    expect(await screen.findByText(/Moda şubesinde onay verebilecek kimse yok/)).toBeInTheDocument();
    const treat = within(screen.getByRole('list', { name: 'Onay kuralları' })).getByRole('listitem', { name: 'İkram' });
    await user.click(within(treat).getByRole('button', { name: 'İkram: şubeye özel kural' }));
    await user.click(within(treat).getByRole('switch', { name: 'İkram' }));
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    const alert = await screen.findByText("Bu kapsamda onay verebilecek, PIN'i olan kimse yok; kurallar kaydedilmedi.");
    expect(alert.closest('[role="alert"]')).toHaveTextContent('Etkilenen işlemler: İkram.');
  });

  it('sorulan onayların sonucu görünür; hep onaylanan küçük tutar için önerilen eşik tek dokunuşla forma yazılır', async () => {
    const user = userEvent.setup();
    const asked = [
      { action: 'TICKET_CANCEL', count: 34, approved: 34, refused: 0, unanswered: 0, medianSeconds: 40, suggest: { threshold: 10000, count: 25, amount: 125000 } },
      { action: 'WASTE', count: 12, approved: 9, refused: 2, unanswered: 1, medianSeconds: 180, suggest: null },
    ];
    const { api } = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': branchOps(), 'PUT /pos/ops/rules': { ok: true }, 'POST /pos/ops/rules/preview': preview({ asked }) }) });
    const list = await screen.findByRole('list', { name: 'Sorulan onaylar' });
    expect(within(list).getByText(/34 kez soruldu/).closest('p')).toHaveTextContent('Adisyon iptali: 34 kez soruldu, 34 onaylandı, yanıt çoğunlukla 40 sn içinde geldi.');
    expect(within(list).getByText(/12 kez soruldu/).closest('p')).toHaveTextContent('Zayi: 12 kez soruldu, 9 onaylandı, 2 geri çevrildi, 1 yanıtsız kaldı, yanıt çoğunlukla 3 dk içinde geldi.');
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: /Adisyon iptali: eşiği .*100.* yap/ }));
    expect(screen.getByLabelText('Adisyon iptali eşiği')).toHaveValue('100');
    expect(within(list).queryByRole('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/rules')[0].body.rules).toContainEqual({ action: 'TICKET_CANCEL', enabled: true, threshold: 10000 }));
  });

  it('önizleme taslak değişince yeniden sorulur; fark ve en çok düşen personel görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': branchOps(), 'POST /pos/ops/rules/preview': preview() }) });
    const box = await screen.findByRole('list', { name: 'Önizleme' }, { timeout: 3000 });
    const treat = within(box).getByRole('listitem', { name: 'İkram' });
    expect(treat).toHaveTextContent('Fark +12 · +₺960,00');
    expect(treat).toHaveTextContent('En çok düşen: Deniz Kaya (7)');
    expect(within(box).queryByRole('listitem', { name: 'Zayi' })).not.toBeInTheDocument();
    expect(screen.getByText(/Onaycıların kendi işlemleri kurallardan muaf olduğu için sayılmadı \(4 işlem\)/)).toBeInTheDocument();
    const first = api.find('POST', '/pos/ops/rules/preview')[0].body;
    expect(first).toMatchObject({ businessId: BUSINESS_ID });
    expect(first.branchId).toBeUndefined();
    expect(first.rules.find((r: { action: string }) => r.action === 'TICKET_CANCEL')).toEqual({ action: 'TICKET_CANCEL', enabled: true, threshold: 0 });

    const list = screen.getByRole('list', { name: 'Onay kuralları' });
    const treatRule = within(list).getByRole('listitem', { name: 'İkram' });
    await user.click(within(treatRule).getByRole('switch', { name: 'İkram' }));
    await user.type(within(treatRule).getByLabelText('İkram eşiği'), '250');
    await waitFor(() => expect(api.find('POST', '/pos/ops/rules/preview').some((c) => c.body.rules.some((r: { action: string; enabled: boolean; threshold: number }) => r.action === 'TREAT' && r.enabled && r.threshold === 25000))).toBe(true), {
      timeout: 3000,
    });
  });

  describe('kişiye özel limit', () => {
    const person = (over: object = {}) => ({ membershipId: 'm1', name: 'Ece Demir', roleId: ROLE_WAITER, roleName: 'Garson', limit: null, ...over });
    const own = { maxDiscountPercent: 20, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: 3, maxVoidAmountDaily: null, maxPriceDropPercent: null, updatedByName: 'Yönetici', updatedAt: '2026-01-02T10:00:00Z' };
    const open = (memberLimits?: object[]) => renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes({ 'GET /pos/ops': ops({ memberLimits } as never), 'PUT /pos/ops/member-limits': { ok: true } }) });

    it('kişi seçilir, rolünün sınırı görünür; yalnız doldurulan alan gider, boşu null gider', async () => {
      const user = userEvent.setup();
      const { api } = open([person(), person({ membershipId: 'm2', name: 'Can Ak', limit: own })]);
      const list = await screen.findByRole('list', { name: 'Kişiye özel limitler' });
      expect(within(list).getByText(/İndirim en çok: %20 · Günlük iptal adedi: 3 adet/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Kişiye limit koy' }));
      const dialog = await screen.findByRole('dialog', { name: 'Kişiye limit koy' });
      expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
      await user.click(within(dialog).getByRole('combobox', { name: /Kişi/ }));
      expect(screen.queryByRole('option', { name: /Can Ak/ })).toBeNull();
      await user.click(await screen.findByRole('option', { name: /Ece Demir/ }));
      expect(within(dialog).getByText('Rolde %10')).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText('İndirim en çok'), '5');
      await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(api.find('PUT', '/pos/ops/member-limits')).toHaveLength(1));
      expect(api.find('PUT', '/pos/ops/member-limits')[0].body).toEqual({ businessId: expect.any(String), membershipId: 'm1', maxDiscountPercent: 5, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('kişinin limiti düzenlenir ve kaldırılır; geçersiz değer kaydedilmez', async () => {
      const user = userEvent.setup();
      const { api } = open([person({ limit: own })]);
      await user.click(await screen.findByRole('button', { name: 'Ece Demir: limiti düzenle' }));
      const dialog = await screen.findByRole('dialog', { name: 'Ece Demir: kişiye özel limit' });
      const field = within(dialog).getByLabelText('İndirim en çok');
      expect(field).toHaveValue('20');
      await user.clear(field);
      await user.type(field, '150');
      expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
      await user.click(within(dialog).getByRole('button', { name: 'Kişiye özel limiti kaldır' }));
      await waitFor(() => expect(api.find('PUT', '/pos/ops/member-limits')[0]?.body).toMatchObject({ membershipId: 'm1', maxDiscountPercent: null, maxVoidCountDaily: null }));
    });

    it('eski sunucuda bölüm çizilmez', async () => {
      open(undefined);
      await screen.findByText('Rol limitleri', { selector: 'h1,h2,h3,h4' });
      expect(screen.queryByText('Kişiye özel limitler')).toBeNull();
    });
  });

  it('rol limitleri eşikle aynı sekmede; eski ?sekme=limitler adresi o bölüme iner', async () => {
    renderApp(`${RULES}?sekme=limitler`, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('list', { name: 'Onay kuralları' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Onay kuralları ve rol limitleri' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('table', { name: 'Rol limitleri' })).toBeInTheDocument();
  });

  it('dar ekranda rol limitleri ve işlem günlüğü kart olarak gösterilir', async () => {
    await withNarrowScreen(async () => {
      renderApp(`${RULES}?sekme=onay`, { ...signedIn, routes: routes() });
      expect(await screen.findByRole('list', { name: 'Rol limitleri' })).toBeInTheDocument();
      expect(screen.queryByRole('table', { name: 'Rol limitleri' })).not.toBeInTheDocument();
    });
    await withNarrowScreen(async () => {
      renderApp(LOG, { ...signedIn, routes: routes() });
      expect(await screen.findByRole('list', { name: 'İşlem kayıtları' })).toBeInTheDocument();
      expect(screen.queryByRole('table', { name: 'İşlem kayıtları' })).not.toBeInTheDocument();
    });
  });
});

const ROLE_CASHIER = '99999999-9999-4999-8999-999999999999';

describe('işlem ekleri: indirim türü, zayi nedenleri, günlük (POS-4b)', () => {
  const extOps = () =>
    ops({
      roles: [
        { id: ROLE_WAITER, name: 'Garson' },
        { id: ROLE_CASHIER, name: 'Kasiyer' },
      ],
      discounts: [
        { id: 'd1', name: 'Öğrenci', type: 'PERCENT', value: 1000, scope: 'ANY', sortOrder: 0, archived: false, maxAmount: 5000, noteRequired: true, roleIds: [ROLE_CASHIER], active: true, usage: { count: 7, amount: 4200 } },
        { id: 'd2', name: 'Personel', type: 'PERCENT', value: 5000, scope: 'TICKET', sortOrder: 1, archived: false, maxAmount: null, noteRequired: false, roleIds: [], active: false, usage: { count: 0, amount: 0 } },
        { id: 'd3', name: 'Eski kampanya', type: 'AMOUNT', value: 2000, scope: 'LINE', sortOrder: 2, archived: true, active: true },
      ],
      reasonSources: { WASTE: 'STOCK' },
      reasons: [
        { id: 'w1', kind: 'WASTE', name: 'Döküldü', needsNote: false, sortOrder: 0, archived: false, source: 'STOCK' },
        { id: 'w2', kind: 'WASTE', name: 'Diğer', needsNote: true, sortOrder: 1, archived: false, source: 'STOCK', builtin: true },
      ],
    });

  it('indirim türünde üst sınır, kısıtlar, son 30 gün kullanımı; aktif anahtarı ve arşivden çıkar PATCH', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: routes({ 'GET /pos/ops': extOps(), 'PATCH /pos/ops/discounts/d2': { ok: true }, 'PATCH /pos/ops/discounts/d3': { ok: true } }) });
    const table = await screen.findByRole('table', { name: 'İndirim türleri' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('%10 · en çok ₺50,00');
    expect(rows[1]).toHaveTextContent('Açıklama zorunlu · Yalnız Kasiyer');
    expect(rows[1]).toHaveTextContent('7 kez · ₺42,00');
    expect(screen.getByText(/Kaldırılan ve değiştirilen/)).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent('Pasif');
    expect(rows[2]).toHaveTextContent('Kullanılmadı');
    expect(within(table).queryByText('Eski kampanya')).not.toBeInTheDocument();

    await user.click(within(table).getByRole('switch', { name: 'Personel: aktif' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d2')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d2')[0].body).toEqual({ active: true });

    await user.click(screen.getByLabelText('Arşivi göster (1)'));
    const arch = screen.getByRole('table', { name: 'Arşivdeki indirim türleri' });
    await user.click(within(arch).getByRole('button', { name: 'Eski kampanya indirimini arşivden çıkar' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d3')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d3')[0].body).toEqual({ archived: false });
  });

  it('indirim türü düzenlemede üst sınır, açıklama zorunluluğu ve roller yalnız değişince gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: routes({ 'GET /pos/ops': extOps(), 'PATCH /pos/ops/discounts/d2': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    await user.type(within(dialog).getByLabelText('Üst sınır'), '100');
    await user.click(within(dialog).getByLabelText('Açıklama zorunlu'));
    await user.click(within(dialog).getByRole('combobox', { name: 'Uygulayabilecek roller' }));
    await user.click(await screen.findByRole('option', { name: 'Garson' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d2')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d2')[0].body).toEqual({ maxAmount: 10000, noteRequired: true, roleIds: [ROLE_WAITER] });
  });

  const CAT_DRINK = '99999999-9999-4999-8999-999999999991';
  const CAT_COFFEE = '99999999-9999-4999-8999-999999999992';
  const scoped = (over = {}) => ({ id: 'd1', name: 'Personel', type: 'PERCENT' as const, value: 1000, scope: 'ANY' as const, sortOrder: 0, archived: false, maxAmount: null, noteRequired: false, roleIds: [], active: true, branchIds: [], categoryRates: [], nameI18n: null, ...over });
  const scopeRoutes = (discounts: OpsAdmin['discounts']) =>
    routes({
      'GET /pos/ops': ops({ discounts, branches: [{ id: BRANCH_ID, name: 'Kadıköy', approverCount: 1 }, { id: BRANCH2, name: 'Moda', approverCount: 1 }] }),
      'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' }, items: [], categories: [
        { id: CAT_DRINK, name: 'İçecekler', parentId: null, sortOrder: 0, archived: false },
        { id: CAT_COFFEE, name: 'Kahve', parentId: CAT_DRINK, sortOrder: 0, archived: false },
      ] },
      'PATCH /pos/ops/discounts/d1': { ok: true },
    });

  it('indirime şube, kategori oranı ve ad çevirisi verilir; yalnız değişen alanlar gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: scopeRoutes([scoped()]) });
    await user.click(await screen.findByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Geçerli şubeler' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Kategori oranı ekle' }));
    await user.click(await within(dialog).findByRole('combobox', { name: 'Kategori' }));
    await user.click(await screen.findByRole('option', { name: 'İçecekler › Kahve' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Kategori oranı' }), '0');
    expect(within(dialog).queryByLabelText('Üst sınır')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /İndirim adı: diğer diller/ }));
    await user.type(await within(dialog).findByLabelText('İngilizce ad'), 'Staff');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ branchIds: [BRANCH2], categoryRates: [{ categoryId: CAT_COFFEE, value: 0 }], nameI18n: { en: 'Staff' } });
  });

  it('indirimde çalışan seçimi ve belge numarası zorunlu yapılır, listede görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: scopeRoutes([scoped({ staffRequired: false, referenceRequired: true })]) });
    expect((await screen.findAllByText(/Referans numarası zorunlu/)).length).toBeGreaterThan(0);
    await user.click(await screen.findByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    expect(within(dialog).getByRole('switch', { name: 'Referans numarası zorunlu' })).toBeChecked();
    await user.click(within(dialog).getByRole('switch', { name: 'Çalışan seçimi zorunlu' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ staffRequired: true });
  });

  it('eski sunucuda çalışan ve referans alanları görünmez, gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: { ...scopeRoutes([scoped()]), 'POST /pos/ops/discounts': { ok: true } } });
    await user.click(await screen.findByRole('button', { name: 'İndirim türü ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türü ekle' });
    expect(within(dialog).queryByRole('switch', { name: 'Çalışan seçimi zorunlu' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /^Ad/ }), 'Öğrenci');
    await user.type(within(dialog).getByRole('textbox', { name: /^Oran/ }), '10');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/discounts')).toHaveLength(1));
    const body = api.find('POST', '/pos/ops/discounts')[0].body;
    expect(body).not.toHaveProperty('staffRequired');
    expect(body).not.toHaveProperty('referenceRequired');
  });

  it('üst sınırı olan indirime kategori oranı eklenemez; sınır yalnız kişi silerse kalkar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: scopeRoutes([scoped({ maxAmount: 5000 })]) });
    await user.click(await screen.findByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    const add = within(dialog).getByRole('button', { name: 'Kategori oranı ekle' });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription('Üst sınırı olan indirime kategori oranı eklenemez. Eklemek için önce üst sınırı silin.');
    // Başka alan değişince sınır korunur, gövdede yer almaz.
    await user.type(within(dialog).getByRole('textbox', { name: /^Ad/ }), ' 2');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ name: 'Personel 2' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // Kişi sınırı kendisi silince eklenebilir.
    await user.click(screen.getByRole('button', { name: 'Personel indirimini düzenle' }));
    const again = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    await user.clear(within(again).getByRole('textbox', { name: 'Üst sınır' }));
    expect(within(again).getByRole('button', { name: 'Kategori oranı ekle' })).toBeEnabled();
  });

  it('sunucu desteklerse kategori oranı ile üst sınır birlikte kaydedilir ve korunur', async () => {
    const user = userEvent.setup();
    const base = scopeRoutes([scoped({ maxAmount: 5000 })]);
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: { ...base, 'GET /pos/ops': { ...(base['GET /pos/ops'] as OpsAdmin), discountRateCap: true } } });
    await user.click(await screen.findByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    await user.click(within(dialog).getByRole('button', { name: 'Kategori oranı ekle' }));
    await user.click(await within(dialog).findByRole('combobox', { name: 'Kategori' }));
    await user.click(await screen.findByRole('option', { name: 'İçecekler' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Kategori oranı' }), '20');
    const cap = within(dialog).getByRole('textbox', { name: 'Üst sınır' });
    expect(cap).toHaveValue('50');
    expect(cap).toHaveAccessibleDescription('Bu indirim bütün adisyonda bu tutarı geçmez; tutar kalemlere paylaştırılır. Boş: sınırsız.');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ categoryRates: [{ categoryId: CAT_DRINK, value: 2000 }] });
  });

  it('yalnız kategorilerde geçen indirimin genel oranı 0 olabilir, listede "%0" yazmaz', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${RULES}?sekme=indirimler`, { ...signedIn, routes: scopeRoutes([scoped({ value: 0, branchIds: [BRANCH2], categoryRates: [{ categoryId: CAT_DRINK, value: 5000 }] })]) });
    const table = await screen.findByRole('table', { name: 'İndirim türleri' });
    expect(table).toHaveTextContent('Kategoriye göre');
    expect(table).not.toHaveTextContent('%0');
    expect(table).toHaveTextContent('Yalnız Moda');
    await user.click(screen.getByRole('button', { name: 'Personel indirimini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İndirim türünü düzenle' });
    expect(within(dialog).getByRole('textbox', { name: /^Oran/ })).toHaveValue('0');
    const rate = await within(dialog).findByRole('textbox', { name: 'Kategori oranı' });
    expect(rate).toHaveValue('50');
    // Bütün oranlar sıfır olamaz.
    await user.clear(rate);
    await user.type(rate, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Genel oran 0 ise en az bir kategoriye sıfırdan büyük oran yazın.')).toBeInTheDocument();
    expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(0);
    // Tutar türünde kategori oranı kalkar; kaldırıldığı sunucuya da söylenir.
    await user.click(within(dialog).getByRole('combobox', { name: 'Tür' }));
    await user.click(await screen.findByRole('option', { name: 'Tutar' }));
    expect(within(dialog).queryByRole('button', { name: 'Kategori oranı ekle' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /^Tutar/ }), '20');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/discounts/d1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/discounts/d1')[0].body).toEqual({ type: 'AMOUNT', value: 2000, categoryRates: [] });
  });

  it('zayi nedenleri stokla ortak: not ve bağlantı, yerleşik neden kilitli, son neden hatası gösterilir', async () => {
    const user = userEvent.setup();
    renderApp(`${RULES}?sekme=sebepler`, {
      ...signedIn,
      routes: routes({ 'GET /pos/ops': extOps(), 'PATCH /pos/ops/reasons/w1': reply(400, { statusCode: 400, code: 'POS_REASON_LAST', message: 'Son açık neden arşivlenemez.' }) }),
    });
    await user.click(await screen.findByRole('tab', { name: 'Zayi (2)' }));
    expect(await screen.findByText(/Stoktaki zayi nedenleriyle ortak/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stok zayi kayıtları' })).toHaveAttribute('href', '/panel/stok/zayi');
    const list = screen.getByRole('list', { name: 'Zayi sebepleri' });
    const other = within(list).getByRole('listitem', { name: 'Diğer' });
    expect(within(other).getByText('Yerleşik')).toBeInTheDocument();
    expect(within(other).getByText('Açıklama ister')).toBeInTheDocument();
    expect(within(other).getByRole('button', { name: 'Diğer sebebini arşivle' })).toBeDisabled();
    expect(within(list).queryByRole('switch', { name: 'Döküldü: açıklama ister' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Açıklama istesin')).not.toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Döküldü sebebini arşivle' }));
    expect(await screen.findByText('Son açık neden arşivlenemez.')).toBeInTheDocument();
  });

  it('günlükte ikram maliyeti, geri alındı rozeti ve geri alma türleri', async () => {
    const user = userEvent.setup();
    const log = opsLog({
      events: [
        event({ id: 'e1', type: 'TREAT', label: 'İkram', cost: 3150, flags: [], approverName: null, approvalReasons: [] }),
        event({ id: 'e2', type: 'TREAT', label: 'İkram', cost: null, costNote: 'Reçete yok', flags: [], approverName: null, approvalReasons: [] }),
        event({ id: 'e3', type: 'VOID_LINE', label: 'Kalem iptali', undoneAt: '2026-12-12T18:31:00.000Z', flags: [], approverName: null, approvalReasons: [] }),
        event({ id: 'e4', type: 'UNDO_REMOVE', label: '', flags: [], approverName: null, approvalReasons: [], amount: null }),
      ],
    });
    renderApp(LOG, { ...signedIn, routes: routes({ 'GET /pos/ops/log': log }) });
    const table = await screen.findByRole('table', { name: 'İşlem kayıtları' });
    expect(within(table).getByText('Reçete maliyeti ₺31,50')).toBeInTheDocument();
    expect(within(table).getByText('Maliyet: reçete yok')).toBeInTheDocument();
    expect(within(table).getByText(/^Geri alındı · /)).toBeInTheDocument();
    expect(within(table).getByText('Silme geri alındı')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'İşlem türü' }));
    expect(await screen.findByRole('option', { name: 'Silme geri alındı' })).toBeInTheDocument();
  });
});
