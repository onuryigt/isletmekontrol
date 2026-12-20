/** İndirme merkezi: ürün kartı, kilitli durum, boş durum ve indirme bağlantısı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const sha = 'a'.repeat(64);
const base = {
  notes: 'Zip dosyasını açın\n- Kurulum.bat dosyasını çalıştırın', fileName: 'Kasa-Kurulum-Windows-x64.zip',
  sizeBytes: 52_428_800, sha256: sha, publishedAt: '2026-12-18T09:00:00Z', isCurrent: true, older: [], locked: false,
  requiredSku: null, requiredLabel: null,
};
const windows = { ...base, id: 'r1', productKey: 'windows-kasa', platform: 'windows', name: 'Windows kasa kurulumu', summary: 'Kasa bilgisayarına kurulur.', version: '1.4.2',
  older: [{ ...base, id: 'r0', productKey: 'windows-kasa', platform: 'windows', name: 'Windows kasa kurulumu', summary: '', version: '1.4.1', isCurrent: false, sha256: 'b'.repeat(64) }] };
const caller = { ...base, id: 'r2', productKey: 'android-kasa-telefonu', platform: 'android', name: 'Kasa telefonu', summary: 'Arayan müşteriyi bulur.', version: '0.9.0',
  locked: true, requiredSku: 'ANDROID_CALLER_ID', requiredLabel: 'Android Caller ID', fileName: 'kasa-telefonu.apk' };

function mount(extra: Record<string, Route>) {
  return renderApp('/panel/indirme', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), ...extra } });
}

describe('İndirme merkezi', () => {
  it('boş durumda bilgi verir', async () => {
    mount({ 'GET /downloads': { items: [], linkTtlSec: 120 } });
    expect(await screen.findByText('Henüz yayınlanmış uygulama yok')).toBeInTheDocument();
  });

  it('kartta sürüm, boyut, adımlar ve SHA-256 görünür; İndir kısa ömürlü bağlantı ister', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { api } = mount({
      'GET /downloads': { items: [windows], linkTtlSec: 120 },
      'POST /downloads/r1/link': { url: '/downloads/file/D1.x', expiresAt: '2026-12-20T10:02:00Z', sha256: sha, fileName: 'Kasa.zip' },
    });
    const card = await screen.findByRole('article', { name: 'Windows kasa kurulumu' });
    expect(within(card).getByText(/Sürüm 1\.4\.2/)).toHaveTextContent('50 MB');
    expect(within(card).getByRole('list', { name: 'Kurulum adımları' }).querySelectorAll('li')).toHaveLength(2);
    expect(within(card).getByText(sha)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'SHA-256 kopyala' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Telefona kur' })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'İndir' }));
    await waitFor(() => expect(api.find('POST', '/downloads/r1/link')).toHaveLength(1));
    expect(click).toHaveBeenCalled();
    await user.click(within(card).getByRole('button', { name: 'Eski sürümler (1)' }));
    expect(within(card).getByRole('button', { name: 'Sürüm 1.4.1 indir' })).toBeInTheDocument();
    click.mockRestore();
  });

  it('modülü olmayan uygulama kilitli görünür, indirme düğmesi çıkmaz', async () => {
    const { api } = mount({ 'GET /downloads': { items: [caller], linkTtlSec: 120 } });
    const card = await screen.findByRole('article', { name: 'Kasa telefonu' });
    expect(within(card).getByText('Kilitli')).toBeInTheDocument();
    expect(within(card).getByText('Bu uygulama Android Caller ID modülüyle gelir.')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'İndir' })).toBeNull();
    expect(within(card).queryByText(sha)).toBeNull();
    expect(api.find('POST', '/downloads/r2/link')).toHaveLength(0);
  });

  it('Android uygulamasında QR panel sayfasına götürür', async () => {
    const user = userEvent.setup();
    mount({
      'GET /downloads': { items: [{ ...caller, locked: false }], linkTtlSec: 120 },
      'GET /downloads/r2/qr': { url: 'https://panel.ornek/panel/indirme?urun=android-kasa-telefonu', svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    });
    const card = await screen.findByRole('article', { name: 'Kasa telefonu' });
    await user.click(within(card).getByRole('button', { name: 'Telefona kur' }));
    const img = await screen.findByRole('img', { name: /QR kodu/ });
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
  });
});
