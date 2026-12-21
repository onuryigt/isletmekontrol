import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, business, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { CoveredElsewhere } from '../pos/PosSettingsPage';
import { taxCertificateProblem } from './TaxCertificate';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

describe('vergi levhası', () => {
  it('yalnız PDF ve görseli, en çok 5 MB kabul eder', () => {
    expect(taxCertificateProblem({ type: 'application/pdf', size: 1000 })).toBeNull();
    expect(taxCertificateProblem({ type: 'image/webp', size: 1000 })).toBeNull();
    expect(taxCertificateProblem({ type: 'image/svg+xml', size: 10 })).toMatch(/PDF, PNG, JPEG ya da WebP/);
    expect(taxCertificateProblem({ type: 'application/pdf', size: 5 * 1024 * 1024 + 1 })).toMatch(/5 MB/);
  });

  it('işletme kartından yükler; uygun olmayan dosyayı göndermez', async () => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), [`POST /businesses/${business.id}/tax-certificate`]: { ...business, taxCertificateMime: 'application/pdf' } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe vergi levhası' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yılmaz Kafe vergi levhası' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Henüz vergi levhası yüklenmedi.');
    const input = within(dialog).getByTestId('tax-certificate-input');
    fireEvent.change(input, { target: { files: [new File(['x'], 'levha.docx', { type: 'application/msword' })] } });
    expect(await within(dialog).findByText('Vergi levhası PDF, PNG, JPEG ya da WebP olmalı.')).toBeInTheDocument();
    expect(api.find('POST', `/businesses/${business.id}/tax-certificate`)).toHaveLength(0);
    fireEvent.change(input, { target: { files: [new File(['%PDF-'], 'levha.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(api.find('POST', `/businesses/${business.id}/tax-certificate`)).toHaveLength(1));
    expect(await within(dialog).findByText('Vergi levhası kaydedildi.')).toBeInTheDocument();
  });
});

describe('POS ayarlarında başka yerde karşılanan ayarlar', () => {
  it('stok düşümü sayfasına bağlantı verir ve gerekçeleri yazar', () => {
    render(<MemoryRouter><CoveredElsewhere /></MemoryRouter>);
    const section = screen.getByRole('region', { name: 'Burada anahtarı olmayan ayarlar' });
    expect(within(section).getByRole('link', { name: 'Satış düşümü ayarlarına git' })).toHaveAttribute('href', '/panel/stok/satis-dusumu');
    expect(section).toHaveTextContent('POS cihazı kontrolü');
    expect(section).toHaveTextContent('ücretsiz ekstra');
  });
});
