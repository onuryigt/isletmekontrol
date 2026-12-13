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
    await user.click(screen.getByRole('tab', { name: 'Onay kuralları' }));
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
    expect(api.find('POST', '/pos/ops/discounts')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Kusurlu ürün', type: 'AMOUNT', value: 2000, scope: 'LINE' });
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
    expect(screen.getByText(/POS-10/)).toBeInTheDocument();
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
    expect(within(rows[1]).getByText('Ece Demir (rol limiti)')).toBeInTheDocument();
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
