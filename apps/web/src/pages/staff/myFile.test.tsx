import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyPersonnelFile } from '../../api/types';
import { signedInRoutes, staffAccess } from '../../test/fakeApi';
import { card, change, doc, ID, profile, signedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';

describe('dosyam (personel ekranı)', () => {
  const myFile = (over: Partial<MyPersonnelFile> = {}): MyPersonnelFile => ({
    person: card().person,
    profile: profile(),
    documents: [doc()],
    missingDocuments: [{ typeId: 't-ehliyet', typeName: 'Ehliyet' }],
    records: [
      { id: 'r1', membershipId: ID, kind: 'COMMENDATION', occurredOn: '2026-12-01', title: 'Yoğun günde destek', body: null, visibleToMember: true, seenAt: null, createdByName: 'Ayşe Yılmaz', createdAt: '', updatedAt: '', isNew: true },
    ],
    pendingChange: null,
    lastDecision: null,
    ...over,
  });

  it('kendi bilgilerini maskeli görür; yalnızca değiştirdiği alanları onaya gönderir', async () => {
    const { api } = renderApp('/m/dosyam', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /personnel/my-file': myFile(), 'POST /personnel/my-file/changes': change() },
    });
    expect(await screen.findByText('TR•• •••• •••• •••• •••• ••13 26')).toBeInTheDocument();
    expect(screen.getByText(/Eksik zorunlu belge: Ehliyet/)).toBeInTheDocument();
    const record = screen.getByRole('article', { name: 'Teşekkür: Yoğun günde destek' });
    expect(within(record).getByText('Yeni')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Düzeltme gönder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bilgilerimi düzelt' });
    const send = within(dialog).getByRole('button', { name: 'Onaya gönder' });
    expect(send).toBeDisabled();
    expect(within(dialog).getByLabelText('IBAN')).toHaveValue('');
    const city = within(dialog).getByLabelText('Şehir');
    await userEvent.clear(city);
    await userEvent.type(city, 'İzmir');
    await userEvent.type(within(dialog).getByLabelText('IBAN'), 'TR330006100519786457841326');
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', '/personnel/my-file/changes')).toHaveLength(1));
    expect(api.find('POST', '/personnel/my-file/changes')[0].body).toEqual({ city: 'İzmir', iban: 'TR330006100519786457841326' });
  });

  it('boş alanları tek satırda toplar; sorunlu belge varsa belgeler üstte durur', async () => {
    const routes = (f: MyPersonnelFile) => ({ ...signedInRoutes(staffAccess()), 'GET /personnel/my-file': f });
    const order = () => {
      const docs = screen.getByRole('region', { name: 'Belgelerim' });
      return !!(docs.compareDocumentPosition(screen.getByRole('heading', { name: 'Bilgilerim' })) & Node.DOCUMENT_POSITION_FOLLOWING);
    };
    const { unmount } = renderApp('/m/dosyam', { ...signedIn, routes: routes(myFile({ profile: { ...profile(), city: null, district: null } })) });
    const section = await screen.findByRole('region', { name: 'Adres ve iletişim' });
    expect(within(section).getByText(/^Girilmemiş: .*İlçe, Şehir/)).toBeInTheDocument();
    expect(screen.queryByText('Girilmemiş')).not.toBeInTheDocument();
    expect(order()).toBe(true);
    unmount();

    renderApp('/m/dosyam', { ...signedIn, routes: routes(myFile({ missingDocuments: [], documents: [doc({ status: 'VALID' })] })) });
    await screen.findByRole('region', { name: 'Belgelerim' });
    expect(order()).toBe(false);
  });

  it('bekleyen düzeltmeyi gösterir ve geri çekmeye izin verir; son kararı yazar', async () => {
    const { api, unmount } = renderApp('/m/dosyam', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /personnel/my-file': myFile({ pendingChange: change() }), 'DELETE /personnel/my-file/changes': {} },
    });
    expect(await screen.findByText('Düzeltmeniz onay bekliyor.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri çek' }));
    const dialog = await screen.findByRole('dialog', { name: 'Düzeltme geri çekilsin mi?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Geri çek' }));
    await waitFor(() => expect(api.find('DELETE', '/personnel/my-file/changes')).toHaveLength(1));
    unmount();

    renderApp('/m/dosyam', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /personnel/my-file': myFile({ lastDecision: change({ status: 'REJECTED', decidedAt: '2026-12-08T12:00:00Z', decisionNote: 'Belgeyle doğrulayalım', items: [] }) }),
      },
    });
    expect(await screen.findByText('Son düzeltmeniz reddedildi.')).toBeInTheDocument();
    expect(screen.getByText(/Yönetici notu: Belgeyle doğrulayalım/)).toBeInTheDocument();
  });

  it('ana ekranda Dosyam kartı vardır', async () => {
    renderApp('/m', { ...signedIn, routes: signedInRoutes(staffAccess()) });
    expect(await screen.findByRole('region', { name: 'Dosyam' })).toBeInTheDocument();
  });
});
