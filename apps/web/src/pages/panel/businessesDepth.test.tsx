import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Business, Member } from '../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { businessStaff, invoiceReadiness, isValidTckn, isValidVkn, taxNumberProblem } from './businessInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const B2 = '77777777-7777-4777-8777-777777777777';

function business(over: Partial<Business> = {}): Business {
  return { id: BUSINESS_ID, name: 'Yılmaz Kafe', legalName: 'Yılmaz Gıda Ltd. Şti.', taxNumber: '1234567890', taxOffice: 'Kadıköy', sector: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY', createdAt: '2026-01-01T00:00:00Z', ...over };
}

function member(id: string, units: Member['units'], over: Partial<Member> = {}): Member {
  return { id, status: 'ACTIVE', role: { id: 'r', name: 'Personel', isOwner: false }, units, ...over } as Member;
}

describe('işletme yardımcıları', () => {
  it('vergi numarası ve T.C. kimlik denetimi, fatura bilgisi, ekip sayısı', () => {
    expect(isValidVkn('1234567890')).toBe(true);
    expect(isValidVkn('1234567891')).toBe(false);
    expect(isValidTckn('10000000146')).toBe(true);
    expect(isValidTckn('10000000147')).toBe(false);
    expect(taxNumberProblem('')).toBeNull();
    expect(taxNumberProblem('12345')).toBe('Vergi numarası 10, T.C. kimlik numarası 11 hanelidir.');
    expect(taxNumberProblem('12a4567890')).toBe('Yalnız rakam girin.');
    expect(taxNumberProblem('1234567891')).toMatch(/geçerli görünmüyor/);
    expect(invoiceReadiness(business({ taxOffice: null })).map((c) => c.done)).toEqual([true, false, true]);
    const members = [
      member('1', [{ branchId: BRANCH_ID }]),
      member('2', [{ businessId: BUSINESS_ID, branchId: null }]),
      member('3', [{ businessId: B2 }]),
      member('4', [{ branchId: BRANCH_ID }], { status: 'DISABLED' }),
    ];
    expect(businessStaff(BUSINESS_ID, [branch], members)).toBe(2);
  });
});

describe('işletmeler ekranı (derinlik)', () => {
  it('özet kartlar, ekip ve şubeler, eksik fatura bilgisi ve form uyarısı', async () => {
    renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /businesses': [business(), business({ id: B2, name: 'Deniz Fırın', legalName: null, taxNumber: null, taxOffice: null, sector: 'Fırın' })],
        'GET /branches': [branch],
        'GET /members': [member('1', [{ branchId: BRANCH_ID }])],
      },
    });
    const tile = await screen.findByRole('region', { name: 'Fatura bilgisi' });
    expect(tile).toHaveTextContent('1/2');
    expect(tile).toHaveTextContent('Deniz Fırın eksik');
    expect(screen.getByRole('region', { name: 'Ekip' })).toHaveTextContent('1');
    const first = screen.getByRole('region', { name: 'Yılmaz Kafe işletmesi' });
    expect(within(first).getByText('1 kişi')).toBeInTheDocument();
    await userEvent.click(within(first).getByRole('button', { name: branch.name }));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/subeler');
  });

  it('eksikleri tamamla düzenleme penceresini açar; hatalı vergi numarasında uyarır', async () => {
    renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /businesses': [business({ taxOffice: null })] },
    });
    const card = await screen.findByRole('region', { name: 'Yılmaz Kafe işletmesi' });
    expect(within(within(card).getByRole('list', { name: 'Yılmaz Kafe fatura bilgisi' })).getByText('Vergi dairesi eksik')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Yılmaz Kafe eksik bilgileri tamamla' }));
    const field = await screen.findByLabelText('Vergi numarası');
    await userEvent.clear(field);
    await userEvent.type(field, '1234567891');
    expect(screen.getByText('Bu vergi numarası geçerli görünmüyor; rakamları kontrol edin.')).toBeInTheDocument();
  });
});

describe('işletmenin para birimi', () => {
  const PATCH = `/businesses/${BUSINESS_ID}`;

  // Sunucu açılmış işletmenin birimini hiçbir yöne değiştirmez (CURRENCY_CLOSED); form da seçenek sunmaz.
  it.each([
    ['TRY', 'Türk lirası (TRY)'],
    ['EUR', 'Euro (EUR)'],
    ['GBP', 'GBP'],
  ])('%s işletmesinde birim yalnız okunur ve kayıtta aynı kalır', async (currency, label) => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /businesses': () => [business({ currency })], [`PATCH ${PATCH}`]: (req: FakeRequest) => business(req.body) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe düzenle' }));
    const form = await screen.findByRole('dialog');
    const field = within(form).getByRole('textbox', { name: 'Para birimi' });
    expect(field).toHaveValue(label);
    expect(field).toHaveAttribute('readonly');
    await userEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', PATCH)).toHaveLength(1));
    expect(api.find('PATCH', PATCH)[0].body.currency).toBe(currency);
  });

  it('yeni işletme lirayla açılır, başka birim seçilemez', async () => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /businesses': () => [business()], 'POST /businesses': (req: FakeRequest) => business(req.body) },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Yeni işletme|İşletme ekle/ }));
    const form = await screen.findByRole('dialog');
    expect(within(form).getByRole('textbox', { name: 'Para birimi' })).toHaveValue('Türk lirası (TRY)');
    await userEvent.type(within(form).getByRole('textbox', { name: 'İşletme adı' }), 'Yeni Kafe');
    await userEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/businesses')).toHaveLength(1));
    expect(api.find('POST', '/businesses')[0].body.currency).toBe('TRY');
  });
});
