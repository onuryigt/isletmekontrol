import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';

import { ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { card, change, detailRoutes, doc, ID, profile, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

// Sekme dosyaları ilk açılışta yüklenir; yüklenme süresi testin bekleme süresinden yenmesin.
beforeAll(async () => { await Promise.all([import('./WorkTabs'), import('./RecordsTab'), import('./DocumentsTab'), import('./ProfileTab'), import('./AccountTab')]); }, 60_000);

describe('personel kartı', () => {
  it('künyeyi, haftayı ve uyarıları gösterir; sekmeleri sunucu belirler, kapalı modül kilitli görünür', async () => {
    renderApp(`/panel/kisiler/${ID}`, { ...signedIn, routes: detailRoutes(ownerAccess(), card({ pendingChange: true })) });
    expect(await screen.findByRole('heading', { name: 'Ali Demir' })).toBeInTheDocument();
    expect(screen.getByText(/İşe giriş 1 Mar 2024 · kıdem 2 yıl 9 ay/)).toBeInTheDocument();
    const tabs = within(screen.getByRole('tablist', { name: 'Personel kartı sekmeleri' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Genel görünüm',
      'Vardiyalar',
      'Giriş-çıkış',
      'İzinler',
      'Çalışma koşulları',
      'Görevler',
      'Prim ve hedefModül kapalı',
      'Notlar ve uyarılar',
      'Belgeler2',
      'Özlük bilgileri1',
      'Hesap',
      'İK karnesi',
      'İzin istisnaları',
    ]);
    // Künye: şu anki durum ve birim adları ay görünümünün yanıtından gelir.
    expect(screen.getByText(/İşte · Kadıköy · giriş/)).toBeInTheDocument();
    expect(screen.getByText(/Yılmaz Kafe · Kadıköy/)).toBeInTheDocument();
    // Genel görünüm: bu hafta ve ay görünümü birlikte.
    expect(await screen.findByRole('region', { name: 'Bu hafta' })).toHaveTextContent('planlanan 8 sa · çalışılan 7 sa 35 dk · mola 30 dk');
    expect(within(screen.getByRole('region', { name: 'Görevler' })).getByLabelText('Süresi geçen: 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Önceki ay' })).toBeInTheDocument();
    expect(screen.getByText(/özlük bilgisi düzeltmesi onayınızı bekliyor/)).toBeInTheDocument();
    expect(screen.getByText(/1 zorunlu belge eksik, 1 belgenin süresi yaklaşıyor/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Haftanın günleri' })).getAllByRole('listitem')).toHaveLength(7);

    await userEvent.click(screen.getByRole('tab', { name: /Prim ve hedef/ }));
    expect(await screen.findByText(/Prim ve hedef modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modüller' })).toHaveAttribute('href', '/panel/ayarlar/moduller');
  });

  it('kart yoksa ya da görülemiyorsa bunu söyler', async () => {
    renderApp(`/panel/kisiler/${ID}`, { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), [`GET /personnel/people/${ID}`]: reply(404, { message: 'Kişi bulunamadı.' }) } });
    expect(await screen.findByText('Kişi bulunamadı')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kişilere dön' })).toHaveAttribute('href', '/panel/kisiler');
  });

  it('belgeler sekmesi: eksik zorunlu belge uyarısı, süre durumu ve belge ekleme', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=belgeler`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess()), [`POST /personnel/people/${ID}/documents`]: doc({ id: 'd2', typeId: 't-ehliyet', typeName: 'Ehliyet' }) },
    });
    const table = await screen.findByRole('table', { name: 'Belgeler' });
    expect(within(table).getByText('Hijyen belgesi')).toBeInTheDocument();
    expect(within(table).getByText('Süresi yaklaşıyor')).toBeInTheDocument();
    expect(within(table).getByText('11 gün kaldı')).toBeInTheDocument();
    expect(screen.getByText('Zorunlu belgeler eksik')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Ehliyet ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ali Demir için belge ekle' });
    expect(await within(dialog).findByText('Bu türde bitiş tarihi zorunlu değil.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Belge numarası'), 'B-778');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', `/personnel/people/${ID}/documents`)).toHaveLength(1));
    expect(api.find('POST', `/personnel/people/${ID}/documents`)[0].body).toEqual({ typeId: 't-ehliyet', number: 'B-778', issuedOn: null, expiresOn: null, note: null });
  });

  it('bitişli belge türünde bitiş tarihi girilmeden kaydedilmez', async () => {
    renderApp(`/panel/kisiler/${ID}?sekme=belgeler`, { ...signedIn, routes: detailRoutes(ownerAccess()) });
    await userEvent.click(await screen.findByRole('button', { name: 'Belge ekle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByLabelText('Belge türü'));
    await userEvent.click(await screen.findByRole('option', { name: 'Hijyen belgesi' }));
    expect(within(dialog).getByText(/Bitiş tarihi zorunlu. Bitişten 30 gün önce uyarı verilir/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  });

  it('özlük sekmesi: hassas alanlar maskeli gelir, açıkça istenince gösterilir', async () => {
    const routes = detailRoutes(ownerAccess());
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=ozluk`, {
      ...signedIn,
      routes: {
        ...routes,
        [`GET /personnel/people/${ID}/profile`]: (req: { query: URLSearchParams }) =>
          req.query.get('reveal') === 'true'
            ? profile({ sensitive: { nationalId: { set: true, masked: '•••••••••46', value: '10000000146' }, iban: { set: true, masked: 'x', value: 'TR330006100519786457841326' }, accountNumber: { set: false, masked: null } } })
            : profile(),
      },
    });
    expect(await screen.findByText('•••••••••46')).toBeInTheDocument();
    expect(screen.getByText('12.04.1995 (31 yaş)')).toBeInTheDocument();
    expect(screen.getByText('Evli')).toBeInTheDocument();
    expect(screen.queryByText('10000000146')).not.toBeInTheDocument();
    expect(api.find('GET', `/personnel/people/${ID}/profile`).every((c) => c.query.get('reveal') === null)).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Hassas bilgileri göster' }));
    expect(await screen.findByText('10000000146')).toBeInTheDocument();
    expect(screen.getByText(/Bu görüntüleme işlem kaydına yazıldı/)).toBeInTheDocument();
  });

  it('hassas veri yetkisi olmayan açma düğmesini görmez; düzenlemede hassas alan yoktur', async () => {
    const c = card({}, { can: { ...card().can, sensitive: false, sensitiveManage: false } });
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=ozluk`, { ...signedIn, routes: { ...detailRoutes(ownerAccess(), c), [`PUT /personnel/people/${ID}/profile`]: profile({ city: 'İzmir' }) } });
    expect(await screen.findByText('•••••••••46')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hassas bilgileri göster' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Bilgileri düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('IBAN')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Kimlik numarası')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    const city = within(dialog).getByLabelText('Şehir');
    await userEvent.clear(city);
    await userEvent.type(city, 'İzmir');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/personnel/people/${ID}/profile`)).toHaveLength(1));
    expect(api.find('PUT', `/personnel/people/${ID}/profile`)[0].body).toEqual({ city: 'İzmir' });
  });

  it('eğitim durumu ve en yüksek eğitim okunur adla görünür, seçilip kaydedilir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=ozluk`, { ...signedIn, routes: { ...detailRoutes(ownerAccess(), card()), [`PUT /personnel/people/${ID}/profile`]: profile() } });
    expect(await screen.findByText('Mezun')).toBeVisible();
    expect(screen.getByText('Lise')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Bilgileri düzenle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Eğitim durumu'));
    await userEvent.click(await screen.findByRole('option', { name: 'Öğrenci' }));
    await userEvent.click(within(dialog).getByLabelText('Tamamlanan en yüksek eğitim'));
    await userEvent.click(await screen.findByRole('option', { name: 'Yüksek lisans' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/personnel/people/${ID}/profile`)).toHaveLength(1));
    expect(api.find('PUT', `/personnel/people/${ID}/profile`)[0].body).toEqual({ educationStatus: 'STUDENT', educationLevel: 'MASTER' });
  });

  it('onay bekleyen düzeltme: seçilen alanlar onaylanır; hassas alanı yetkisiz yönetici seçemez', async () => {
    const pending = change({ can: { decide: true, decideSensitive: false, reveal: false } });
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=ozluk`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess(), card({ pendingChange: true })),
        'GET /personnel/change-requests': { changes: [pending] },
        'POST /personnel/change-requests/c1/approve': { change: pending, applied: ['city'], declined: [], carried: ['iban'], carriedChangeId: 'c2' },
      },
    });
    const table = await screen.findByRole('table', { name: 'İstenen değişiklikler' });
    expect(within(table).getByText('İzmir')).toBeInTheDocument();
    expect(within(table).getByRole('checkbox', { name: 'Şehir değişikliğini onayla' })).toBeChecked();
    expect(within(table).getByRole('checkbox', { name: 'IBAN değişikliğini onayla' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Hassas değerleri göster' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Seçilenleri onayla (1)' }));
    await waitFor(() => expect(api.find('POST', '/personnel/change-requests/c1/approve')).toHaveLength(1));
    expect(api.find('POST', '/personnel/change-requests/c1/approve')[0].body).toEqual({ fields: ['city'] });
    expect(await screen.findByText(/Karta işlendi: Şehir\. Hassas veri yetkisi olan bir yöneticinin onayını bekliyor: IBAN\./)).toBeInTheDocument();
  });

  it('düzeltme nedeni yazılmadan reddedilmez', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=ozluk`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess()), 'GET /personnel/change-requests': { changes: [change()] }, 'POST /personnel/change-requests/c1/reject': {} },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Reddet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Düzeltme reddedilsin mi?' });
    expect(within(dialog).getByRole('button', { name: 'Reddet' })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Reddetme nedeni'), 'Belge ile doğrulayalım');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(api.find('POST', '/personnel/change-requests/c1/reject')).toHaveLength(1));
    expect(api.find('POST', '/personnel/change-requests/c1/reject')[0].body).toEqual({ note: 'Belge ile doğrulayalım' });
  });

  it('notlar ve uyarılar: kayıt eklenir, kişiye açık olup olmadığı seçilir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=notlar`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        [`GET /personnel/people/${ID}/records`]: {
          counts: { NOTE: 0, WARNING: 1, REPRIMAND: 0, COMMENDATION: 0 },
          records: [
            { id: 'r1', membershipId: ID, kind: 'WARNING', occurredOn: '2026-12-01', title: 'Geç kalma', body: 'Üç gün üst üste.', visibleToMember: true, seenAt: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' },
          ],
        },
        [`POST /personnel/people/${ID}/records`]: { id: 'r2' },
      },
    });
    const record = await screen.findByRole('article', { name: 'Uyarı: Geç kalma' });
    expect(within(record).getByText('Kişiye açık')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kayıt ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ali Demir için kayıt ekle' });
    await userEvent.click(within(dialog).getByLabelText('Kayıt türü'));
    await userEvent.click(await screen.findByRole('option', { name: 'Teşekkür' }));
    await userEvent.type(within(dialog).getByLabelText('Başlık'), 'Yoğun günde destek');
    await userEvent.click(within(dialog).getByRole('switch'));
    expect(within(dialog).getByText('Kaydedince kişiye bildirim gider.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', `/personnel/people/${ID}/records`)).toHaveLength(1));
    expect(api.find('POST', `/personnel/people/${ID}/records`)[0].body).toMatchObject({ kind: 'COMMENDATION', title: 'Yoğun günde destek', body: null, visibleToMember: true });
  });

  it('hesap sekmesi: mesai kapatılır, ileri tarihli vardiyalar bildirilir; ayrılış kaydedilir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        [`PATCH /personnel/people/${ID}/employment`]: { ...card().person, shiftEnabled: false, futureShifts: 2 },
        [`POST /personnel/people/${ID}/departure`]: { ...card().person, removedShifts: 2 },
      },
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Mesai aktif' }));
    await waitFor(() => expect(api.find('PATCH', `/personnel/people/${ID}/employment`)).toHaveLength(1));
    expect(api.find('PATCH', `/personnel/people/${ID}/employment`)[0].body).toEqual({ shiftEnabled: false });
    expect(await screen.findByText(/İleri tarihli 2 vardiyası duruyor/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'İşten ayrılışı kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ali Demir: işten ayrılış' });
    await userEvent.click(within(dialog).getByLabelText('Ayrılış nedeni'));
    await userEvent.click(await screen.findByRole('option', { name: 'Karşılıklı anlaşma' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ayrılışı kaydet' }));
    await waitFor(() => expect(api.find('POST', `/personnel/people/${ID}/departure`)).toHaveLength(1));
    expect(api.find('POST', `/personnel/people/${ID}/departure`)[0].body).toMatchObject({ reason: 'MUTUAL', note: null, removeFutureShifts: true });
    expect(api.find('POST', `/personnel/people/${ID}/departure`)[0].body.leftOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('ayrılan kişi yeniden işe alınır; yetkisi olmayan ayrılış düğmesini görmez', async () => {
    const departed = card({ status: 'DISABLED', state: 'DEPARTED', leftOn: '2026-11-30', leaveReason: 'RESIGNED', departedAt: '2026-11-30T15:00:00Z', departedByName: 'Ayşe Yılmaz' }, { can: { ...card().can, transferOwnership: false } });
    const { api, unmount } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: { ...detailRoutes(ownerAccess(), departed), [`POST /personnel/people/${ID}/rehire`]: card().person } });
    expect(await screen.findByText(/30 Kas 2026 tarihinde ayrıldı · İstifa/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ayrılışı geri al (yeniden işe al)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ali Demir: yeniden işe al' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yeniden işe al' }));
    await waitFor(() => expect(api.find('POST', `/personnel/people/${ID}/rehire`)).toHaveLength(1));
    expect(api.find('POST', `/personnel/people/${ID}/rehire`)[0].body).toEqual({});
    unmount();

    const readOnly = card({}, { can: { ...card().can, manageAccount: false, depart: false, transferOwnership: false } });
    renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: detailRoutes(ownerAccess(), readOnly) });
    expect(await screen.findByText('Bu kişinin ayrılışını kaydetme yetkiniz yok.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İşten ayrılışı kaydet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rol ve birimleri düzenle' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Mesai aktif' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Sahipliği/ })).not.toBeInTheDocument();
  });

  it('hesap sahipliği parola ve onayla devredilir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=hesap`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /account/ownership-transfer/options': { candidates: [{ membershipId: ID, fullName: 'Ali Demir', email: 'ali@ornek.com', roleName: 'Personel' }], roles: [{ id: 'r-mgr', name: 'İşletme Yöneticisi' }] },
        'POST /account/ownership-transfer': { transferred: true },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Sahipliği Ali Demir adlı kişiye devret' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hesap sahipliğini devret' });
    const submit = within(dialog).getByRole('button', { name: 'Sahipliği devret' });
    expect(submit).toBeDisabled();
    await userEvent.click(await within(dialog).findByLabelText('Devirden sonraki rolünüz'));
    await userEvent.click(await screen.findByRole('option', { name: 'İşletme Yöneticisi' }));
    await userEvent.type(within(dialog).getByLabelText('Parolanız'), 'gizli-parola');
    expect(submit).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Sahipliği devretmek istediğimi onaylıyorum' }));
    await userEvent.click(submit);
    await waitFor(() => expect(api.find('POST', '/account/ownership-transfer')).toHaveLength(1));
    expect(api.find('POST', '/account/ownership-transfer')[0].body).toEqual({ membershipId: ID, password: 'gizli-parola', newRoleId: 'r-mgr' });
  });
});
