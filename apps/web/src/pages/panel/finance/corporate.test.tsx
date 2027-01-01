/** Anlaşmalı şirketler: liste, boş durum, şirket ekleme, ayrıntı ve saf yardımcılar. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { addMonths, fillTone, monthLabel, parsePercent, parseTl, subsidyLabel, tlText } from '../../../lib/corporate';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function financeAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT', INVOICE_CREATE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const company = {
  id: 'c1',
  businessId: BUSINESS_ID,
  partyId: 'p1',
  partyName: 'Örnek Yazılım',
  title: 'Örnek Yazılım',
  taxId: '1234567890',
  taxOffice: null,
  contactName: 'Zeynep',
  contactPhone: null,
  contactEmail: null,
  contractStart: '2026-01-01',
  contractEnd: '2027-12-31',
  contractState: 'ACTIVE',
  monthlyLimit: 100_000,
  employeeMonthlyLimit: 25_000,
  dailyMealLimit: null,
  subsidyType: 'NONE',
  subsidyValue: 0,
  overLimit: 'APPROVAL',
  active: true,
  note: null,
  balance: -85_000,
  used: 85_000,
  remaining: 15_000,
  fill: 85,
  meals: 9,
  employees: 3,
  activeEmployees: 2,
};

const detail = {
  month: '2026-12',
  company,
  canManage: true,
  employees: [{ id: 'e1', fullName: 'Ayşe Yılmaz', code: 'AB-100', monthlyLimit: null, effectiveLimit: 25_000, usesCompanyLimit: true, active: true, used: 30_000, remaining: 0, fill: 120, meals: 4 }],
  months: [{ month: '2026-12', used: 85_000, limit: 100_000, fill: 85, meals: 9, employees: 2 }],
};

const routes = (items: unknown[] = [company]) => ({
  ...signedInRoutes(financeAccess()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/corporate/companies': { month: '2026-12', businessId: BUSINESS_ID, items, totals: { used: 85_000, companies: items.length, active: items.length }, canManage: true, accountsEnabled: items.length > 0 },
  'GET /finance/corporate/companies/c1': detail,
  'GET /finance/corporate/usage': { months: ['2026-12'], items: [{ companyId: 'c1', title: 'Örnek Yazılım', month: '2026-12', used: 85_000, limit: 100_000, fill: 85, meals: 9, employees: 2 }] },
});

describe('anlaşmalı şirketler sayfası', () => {
  it('yemeği azalan şirketi, gelmeyi bırakanları ve aranacak kişiyi yazar', async () => {
    const trend = { from: '2026-11-20', to: '2026-12-17', days: { last: 19, before: 20 }, items: [
      { companyId: 'c1', title: 'Örnek Yazılım', contactName: 'Zeynep', contactPhone: '0212 111 11 11', falling: true, unused: 2, last: { meals: 8, amount: 80_000, employees: 1 }, before: { meals: 40, amount: 400_000, employees: 2 }, stopped: [{ name: 'Can Demir', lastDay: '2026-11-18' }], stoppedCount: 3 },
      ...['B', 'C', 'D'].map((t) => ({ companyId: t, title: `${t} Ltd.`, contactName: null, contactPhone: null, falling: false, unused: 4, last: { meals: 5, amount: 5, employees: 1 }, before: { meals: 5, amount: 5, employees: 1 }, stopped: [], stoppedCount: 0 })),
    ] };
    const base = routes();
    renderApp('/panel/finans/anlasmali-sirketler', { ...signedIn, routes: { ...base, 'GET /finance/corporate/companies': { ...base['GET /finance/corporate/companies'], trend: true }, 'GET /finance/corporate/trend': trend } });
    const box = await screen.findByRole('region', { name: 'Aranacak şirketler' });
    expect(box).toHaveTextContent('Tatil düşülünce bu dönemde 19, öncekinde 20 iş günü var.');
    expect(box).toHaveTextContent('8 öğün (önce 40)');
    expect(box).toHaveTextContent('Gelmeyi bırakan 3 çalışan: Can Demir (son 18 Kas 2026) ve 2 kişi daha');
    expect(box).toHaveTextContent('2 çalışan kartı hiç kullanılmadı.');
    expect(within(box).getByRole('link', { name: '0212 111 11 11' })).toHaveAttribute('href', 'tel:02121111111');
    expect(within(box).queryByText('D Ltd.')).toBeNull();
    await userEvent.click(within(box).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(box).getByText('D Ltd.')).toBeInTheDocument();
  });

  it('menüde cari grubunda; liste doluluk çubuğu, bakiye ve aylık kullanım tablosu', async () => {
    renderApp('/panel/finans/anlasmali-sirketler', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Anlaşmalı şirketler' });
    expect(within(table).getByText('Örnek Yazılım')).toBeInTheDocument();
    expect(within(table).getByText('Geçerli')).toBeInTheDocument();
    expect(within(table).getByRole('progressbar', { name: /Örnek Yazılım limit doluluğu yüzde 85/ })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Şirket ve ay bazında kullanım' })).toBeInTheDocument();
    expect(screen.queryByText(/Satış ekranında cari hesap kapalı/)).not.toBeInTheDocument();
  });

  it('boş durumda açıklama ve şirket ekleme; cari kapalı uyarısı; form doğrulaması ve gönderim', async () => {
    const posted: FakeRequest[] = [];
    renderApp('/panel/finans/anlasmali-sirketler', {
      ...signedIn,
      routes: {
        ...routes([]),
        'POST /finance/corporate/companies': (req: FakeRequest) => {
          posted.push(req);
          return reply(201, { id: 'c2', partyId: 'p2' });
        },
      },
    });
    expect(await screen.findByText('Henüz anlaşmalı şirket yok')).toBeInTheDocument();
    expect(screen.getByText(/Satış ekranında cari hesap kapalı/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Şirket ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Anlaşmalı şirket ekle' });
    await user.type(within(dialog).getByRole('textbox', { name: /Ünvan/ }), 'Deneme Ltd');
    await user.type(within(dialog).getByRole('textbox', { name: /Aylık şirket limiti/ }), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/Limitleri tutar olarak yazın/)).toBeInTheDocument();
    await user.clear(within(dialog).getByRole('textbox', { name: /Aylık şirket limiti/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /Aylık şirket limiti/ }), '15.000,50');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({ businessId: BUSINESS_ID, title: 'Deneme Ltd', monthlyLimit: 1_500_050, subsidyType: 'NONE', overLimit: 'APPROVAL', active: true });
  });

  it('ayrıntı: çalışanlar sekmesinde aşım rengi ve şirket limiti işareti; ekstre düğmeleri', async () => {
    renderApp('/panel/finans/anlasmali-sirketler', { ...signedIn, routes: routes() });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Örnek Yazılım ayrıntısı ve çalışanları' }));
    const dialog = await screen.findByRole('dialog', { name: 'Örnek Yazılım' });
    const emp = await within(dialog).findByRole('table', { name: 'Çalışanlar' });
    expect(within(emp).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(emp).getByText('Şirket limiti')).toBeInTheDocument();
    expect(within(emp).getByText('%120')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /ekstresini Excel olarak indir/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /ekstresini PDF olarak indir/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('tab', { name: 'Aylık kullanım' }));
    expect(within(dialog).getByRole('table', { name: 'Aylık kullanım' })).toBeInTheDocument();
  });

  it('hata durumunda hata kutusu', async () => {
    renderApp('/panel/finans/anlasmali-sirketler', { ...signedIn, routes: { ...routes(), 'GET /finance/corporate/companies': reply(500, { message: 'Sunucu hatası' }) } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('kurumsal yemek yardımcıları', () => {
  it('tutar ve yüzde ayrıştırma', () => {
    expect(parseTl('')).toBeNull();
    expect(parseTl('1.250,50')).toBe(125_050);
    expect(parseTl('1250.5')).toBe(125_050);
    expect(parseTl('15 000 ₺')).toBe(1_500_000);
    expect(parseTl('12,345')).toBeNaN();
    expect(tlText(125_050)).toBe('1250,50');
    expect(tlText(null)).toBe('');
    expect(parsePercent('12,5')).toBe(1_250);
    expect(parsePercent('%100')).toBe(10_000);
    expect(parsePercent('120')).toBeNaN();
  });

  it('ay yardımcıları, doluluk rengi ve sübvansiyon metni', () => {
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(monthLabel('2027-02')).toBe('Şubat 2027');
    expect([fillTone(null), fillTone(50), fillTone(80), fillTone(100.1)]).toEqual(['inherit', 'success', 'warning', 'error']);
    const money = (k: number) => `${k / 100} ₺`;
    expect(subsidyLabel({ subsidyType: 'PERCENT', subsidyValue: 5_000 }, money)).toBe('Şirket %50 karşılar');
    expect(subsidyLabel({ subsidyType: 'FIXED', subsidyValue: 15_000 }, money)).toBe('Şirket öğün başı 150 ₺ karşılar');
    expect(subsidyLabel({ subsidyType: 'NONE', subsidyValue: 0 }, money)).toBe('Tamamı şirkete');
  });
});

describe('çalışan sınırı, öğün tutarı, puan ve çalışan bilgileri', () => {
  const rich = { ...company, maxEmployees: 1, maxPerMeal: 20_000, earnPoints: false };
  const open = async (extra: Record<string, unknown>, c: unknown = rich) => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/anlasmali-sirketler', { ...signedIn, routes: { ...routes([c]), 'GET /finance/corporate/companies/c1': { ...detail, company: c, employees: [{ ...detail.employees[0], ...(c === rich ? { email: 'ayse@ornek.test', role: 'MANAGER', app: 'UNVERIFIED' } : {}) }] }, ...extra } });
    return { user, api };
  };

  it('ayrıntı sınırı, öğün tutarını ve çalışanın görevini gösterir; sınır dolmuşsa uyarır', async () => {
    const { user, api } = await open({ 'PATCH /finance/corporate/employees/e1': {} });
    await user.click(await screen.findByRole('button', { name: 'Örnek Yazılım ayrıntısı ve çalışanları' }));
    const box = await screen.findByRole('dialog', { name: 'Örnek Yazılım' });
    expect(within(box).getByText(/2 etkin çalışan var, anlaşma en çok 1 kişilik/)).toBeInTheDocument();
    expect(within(box).getByText('Öğün başına en çok ₺200,00 · Şirketin payı puan kazandırmaz')).toBeInTheDocument();
    expect(within(box).getByText('Yemek işini yürüten · ayse@ornek.test · uygulamada doğrulanmamış')).toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: 'Ayşe Yılmaz çalışanını düzenle' }));
    const form = await screen.findByRole('dialog', { name: 'Çalışanı düzenle' });
    await user.clear(within(form).getByRole('textbox', { name: 'E-posta' }));
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/finance/corporate/employees/e1')[0]?.body).toMatchObject({ email: null, role: 'MANAGER' }));
  });

  it('şirket kartında kaydedilir; boş sınır kaldırılır', async () => {
    const { user, api } = await open({ 'PATCH /finance/corporate/companies/c1': {} });
    await user.click(await screen.findByRole('button', { name: 'Örnek Yazılım şirketini düzenle' }));
    const form = await screen.findByRole('dialog', { name: 'Şirketi düzenle' });
    const max = within(form).getByRole('textbox', { name: 'En çok çalışan sayısı' });
    await user.clear(max);
    await user.type(max, '6000');
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    expect(await within(form).findByText('Çalışan sayısı sınırı 1 ile 5000 arasında olmalı.')).toBeInTheDocument();
    await user.clear(max);
    await user.click(within(form).getByRole('checkbox', { name: /puan kazandırsın/ }));
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/finance/corporate/companies/c1')[0]?.body).toMatchObject({ maxEmployees: null, maxPerMeal: 20_000, earnPoints: true }));
  });

  it('eski sunucuda alanlar görünmez ve gönderilmez', async () => {
    const { user, api } = await open({ 'PATCH /finance/corporate/companies/c1': {} }, company);
    await user.click(await screen.findByRole('button', { name: 'Örnek Yazılım şirketini düzenle' }));
    const form = await screen.findByRole('dialog', { name: 'Şirketi düzenle' });
    expect(within(form).queryByRole('textbox', { name: 'En çok çalışan sayısı' })).not.toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/finance/corporate/companies/c1')).toHaveLength(1));
    expect(Object.keys(api.find('PATCH', '/finance/corporate/companies/c1')[0].body as object)).not.toContain('maxEmployees');
  });
});
