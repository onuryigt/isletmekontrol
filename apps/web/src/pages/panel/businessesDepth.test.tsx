import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Business, Member } from '../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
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
  const QUESTION = 'Para birimi değişsin mi?';

  /** Kayıt sonrası liste sunucudaki yeni değeri döndürür. */
  async function edit(currency = 'TRY', patch?: (req: FakeRequest) => unknown) {
    let saved = business({ currency });
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /businesses': () => [saved],
        [`PATCH ${PATCH}`]: patch ?? ((req: FakeRequest) => (saved = { ...saved, ...req.body })),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe düzenle' }));
    const form = await screen.findByRole('dialog');
    const choose = async (option: string) => {
      await userEvent.click(within(form).getByRole('combobox', { name: 'Para birimi' }));
      await userEvent.click(await screen.findByRole('option', { name: option }));
    };
    const save = () => userEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
    return { api, form, choose, save };
  }

  it('değişiklik sonucu söylenmeden kaydedilmez; vazgeçince form ve seçim durur', async () => {
    const { api, form, choose, save } = await edit('EUR');
    await choose('Türk lirası (TRY)');
    await save();
    const question = await screen.findByRole('dialog', { name: QUESTION });
    expect(question).toHaveTextContent('EUR → TRY. Eski satışlar eski para biriminde kalır. Tutarlar çevrilmez. İki dönemi kapsayan raporlarda tek toplam gösterilmez. Tanımlı döviz kurları kapanır; yeniden girmeniz gerekir.');
    expect(api.find('PATCH', PATCH)).toHaveLength(0);

    await userEvent.click(within(question).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: QUESTION })).not.toBeInTheDocument());
    expect(api.find('PATCH', PATCH)).toHaveLength(0);
    expect(within(form).getByRole('combobox', { name: 'Para birimi' })).toHaveTextContent('Türk lirası (TRY)');
  });

  it('onaylanınca bir kez kaydedilir ve kartta eski birim kalmaz', async () => {
    const { api, choose, save } = await edit('EUR');
    await choose('Türk lirası (TRY)');
    await save();
    await userEvent.click(within(await screen.findByRole('dialog', { name: QUESTION })).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PATCH', PATCH).map((c) => c.body.currency)).toEqual(['TRY']);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Yılmaz Kafe işletmesi' })).queryByText('EUR')).not.toBeInTheDocument());
  });

  it('onaydan sonra kayıt başarısızsa pencere hatayla açık kalır', async () => {
    const { api, form, choose, save } = await edit('EUR', () => reply(400, { message: 'Para birimi değiştirilemedi.' }));
    await choose('Türk lirası (TRY)');
    await save();
    await userEvent.click(within(await screen.findByRole('dialog', { name: QUESTION })).getByRole('button', { name: 'Kaydet' }));
    expect(await within(form).findByText('Para birimi değiştirilemedi.')).toBeInTheDocument();
    expect(within(form).getByRole('combobox', { name: 'Para birimi' })).toHaveTextContent('Türk lirası (TRY)');
    expect(api.find('PATCH', PATCH)).toHaveLength(1);
  });

  it('listede olmayan kayıtlı kod korunur; birim değişmediyse soru sorulmaz', async () => {
    const { api, form, choose, save } = await edit('GBP');
    const currency = within(form).getByRole('combobox', { name: 'Para birimi' });
    expect(currency).toHaveTextContent('GBP');
    // Başka birime geçip geri dönmek de değişiklik sayılmaz.
    await choose('Türk lirası (TRY)');
    await choose('GBP');
    await save();
    await waitFor(() => expect(api.find('PATCH', PATCH)).toHaveLength(1));
    expect(api.find('PATCH', PATCH)[0].body.currency).toBe('GBP');
    expect(screen.queryByRole('dialog', { name: QUESTION })).not.toBeInTheDocument();
  });

  it('lira işletmesinde birim yalnız okunur', async () => {
    const { api, form, save } = await edit();
    const currency = within(form).getByRole('textbox', { name: 'Para birimi' });
    expect(currency).toHaveValue('Türk lirası (TRY)');
    expect(currency).toHaveAttribute('readonly');
    await save();
    await waitFor(() => expect(api.find('PATCH', PATCH)).toHaveLength(1));
    expect(api.find('PATCH', PATCH)[0].body.currency).toBe('TRY');
  });
});
