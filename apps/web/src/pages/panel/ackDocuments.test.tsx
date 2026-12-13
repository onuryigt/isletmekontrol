import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ackDetail, ackList, ackOptions, ackOwnerAccess, ackPersonRecord, ackRecords, DOC_ID, HASH, LEGAL, STATEMENT, V1 } from '../../test/ackFixtures';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LIST = '/panel/belge-onaylari';
const DETAIL = `${LIST}/${DOC_ID}`;

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(ackOwnerAccess()),
  'GET /ack-documents/options': ackOptions,
  'GET /ack-documents': ackList(),
  [`GET /ack-documents/${DOC_ID}`]: ackDetail(),
  [`GET /ack-documents/${DOC_ID}/records`]: ackRecords,
  ...extra,
});

describe('Belge onayları: menü ve yetki', () => {
  it('menü öğesi yalnızca belge onayı izni olana, Personel grubunda görünür', () => {
    const item = (access: ReturnType<typeof ownerAccess>) =>
      navFor(access)
        .groups.flatMap((g) => g.items.map((i) => ({ group: g.label, ...i })))
        .find((i) => i.to === LIST);
    expect(item(ownerAccess())).toBeUndefined();
    expect(item(ackOwnerAccess())).toMatchObject({ group: 'Personel', label: 'Belge onayları' });
    // Yalnızca kayıtları görme izni de yeter.
    const viewer = ownerAccess();
    viewer.permissions = { ...viewer.permissions, DOC_ACK_VIEW: 'BRANCH' };
    expect(item(viewer)).toMatchObject({ label: 'Belge onayları' });
  });

  it('izni olmayan kişi sayfayı açamaz', async () => {
    renderApp(LIST, { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 } } });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(LIST));
    expect(screen.queryByRole('heading', { name: 'Belge onayları' })).not.toBeInTheDocument();
  });
});

describe('Belge onayları: liste', () => {
  it('özet kutuları, ilerleme ve hukuki not görünür; satır ayrıntıya götürür', async () => {
    renderApp(LIST, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Belge onayları' })).toBeInTheDocument();
    const row = (await screen.findByText('İş sözleşmesi eki')).closest('tr')!;
    expect(within(row).getByText('Sözleşme · Sürüm 1 · 1 yanıt bekleyen soru')).toBeInTheDocument();
    expect(within(row).getByText('Yayında')).toBeInTheDocument();
    expect(within(row).getByText('Herkes')).toBeInTheDocument();
    expect(within(row).getByText('1 / 4 kişi · %25')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar', { name: 'İş sözleşmesi eki: onaylayanların oranı' })).toBeInTheDocument();
    for (const label of ['Yayındaki belge', 'Bekleyen onay', 'Süresi geçen', 'Yanıt bekleyen soru']) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getByText('Hatırlatma gerekli')).toBeInTheDocument();
    expect(screen.getByText(LEGAL)).toBeInTheDocument();
    // "e-imza" sözü hiçbir yerde geçmez.
    expect(document.body.textContent).not.toMatch(/e-imza/i);
    await userEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(DETAIL));
  });

  it('durum süzgeci sunucuya gider; süzgeçte sonuç yoksa bunu söyler', async () => {
    const { api } = renderApp(LIST, {
      ...signedIn,
      routes: routes({ 'GET /ack-documents': (req: FakeRequest) => (req.query.get('status') === 'ARCHIVED' ? ackList([]) : ackList()) }),
    });
    await screen.findByText('İş sözleşmesi eki');
    await userEvent.click(screen.getByRole('button', { name: 'Arşiv' }));
    expect(await screen.findByText('Bu süzgece uyan belge yok')).toBeInTheDocument();
    expect(api.find('GET', '/ack-documents').some((c) => c.query.get('status') === 'ARCHIVED')).toBe(true);
  });

  it('hiç belge yokken ne yapılacağını anlatır; tek birincil düğme vardır', async () => {
    renderApp(LIST, { ...signedIn, routes: routes({ 'GET /ack-documents': { ...ackList([]), totals: { published: 0, draft: 0, archived: 0, pending: 0, overdue: 0, openResponses: 0 } } }) });
    expect(await screen.findByText('Henüz belge hazırlanmadı')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'İlk belgeyi hazırla' })).toBeInTheDocument();
    expect(document.querySelectorAll('main .MuiButton-contained')).toHaveLength(1);
  });

  it('yeni belge taslak olarak kaydedilir ve ayrıntısı açılır', async () => {
    const draft = ackDetail({
      status: 'DRAFT',
      currentVersion: null,
      current: null,
      progress: null,
      versions: [],
      responses: [],
      draft: { ...ackDetail().current!, publishedAt: null, publishedByName: null },
    });
    const { api } = renderApp(LIST, {
      ...signedIn,
      routes: routes({ 'POST /ack-documents': () => reply(201, draft), [`GET /ack-documents/${DOC_ID}`]: draft }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni belge' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni belge' });
    const save = await within(dialog).findByRole('button', { name: 'Taslağı kaydet' });
    // Başlıksız kaydedilmez.
    await userEvent.click(save);
    expect(within(dialog).getByText('Başlık en az 3 karakter olmalı.')).toBeInTheDocument();
    expect(api.find('POST', '/ack-documents')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/^Başlık/), 'Hijyen talimatı');
    await userEvent.type(within(dialog).getByLabelText('Belge metni'), 'Eller her vardiya başında yıkanır.');
    expect(within(dialog).getByTestId('audience-count')).toHaveTextContent('Henüz seçilmedi');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Herkes (hesap sahipleri hariç)' }));
    // Hesap sahibi "herkes"e girmez: 3 kişiden 2'si.
    expect(within(dialog).getByTestId('audience-count')).toHaveTextContent('Bu seçimle 2 kişi');
    await userEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/ack-documents')).toHaveLength(1));
    expect(api.find('POST', '/ack-documents')[0]!.body).toMatchObject({
      title: 'Hijyen talimatı',
      body: 'Eller her vardiya başında yıkanır.',
      type: null,
      requiresConfirmation: true,
      dueDate: null,
      reconfirmOnNewVersion: true,
      audience: { all: true, businessIds: [], branchIds: [], roleIds: [], membershipIds: [] },
    });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(DETAIL));
    expect(await screen.findByRole('button', { name: 'Yayınla' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Taslağı sil' })).toBeInTheDocument();
    // Taslakta onay durumu sekmesi olmaz.
    expect(screen.queryByRole('tab', { name: 'Onay durumu' })).not.toBeInTheDocument();
  });
});

describe('Belge onayları: ayrıntı', () => {
  it('ilerleme ve kişi kişi onay durumu görünür; süzgeç sunucuya gider', async () => {
    const { api } = renderApp(DETAIL, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'İş sözleşmesi eki' })).toBeInTheDocument();
    const progress = screen.getByRole('region', { name: 'Onay ilerlemesi' });
    expect(within(progress).getByText('%25')).toBeInTheDocument();
    expect(within(progress).getByText('4 kişiden 1 kişi onayladı')).toBeInTheDocument();

    const zeynep = (await screen.findByText('Zeynep Ak')).closest('tr')!;
    expect(within(zeynep).getByText('Süresi geçti')).toBeInTheDocument();
    expect(within(zeynep).getByText('Açmadı')).toBeInTheDocument();
    const cem = screen.getByText('Cem Kaya').closest('tr')!;
    expect(within(cem).getByText('Bekliyor')).toBeInTheDocument();
    expect(within(cem).getByText('Sorusu yanıt bekliyor')).toBeInTheDocument();
    const ali = screen.getByText('Ali Demir').closest('tr')!;
    expect(within(ali).getByText('Onayladı')).toBeInTheDocument();
    expect(within(ali).getByText('66C4C681')).toBeInTheDocument();
    expect(within(ali).getByRole('link', { name: 'Ali Demir: yazdırılabilir onay kaydı' })).toHaveAttribute('href', `/belge-onay-kaydi/${DOC_ID}/m-ali`);
    expect(screen.getByText('3 kişi listeleniyor.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeEnabled();

    await userEvent.click(screen.getByRole('combobox', { name: 'Durum' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Süresi geçti' }));
    await waitFor(() => expect(api.find('GET', `/ack-documents/${DOC_ID}/records`).some((c) => c.query.get('status') === 'OVERDUE')).toBe(true));
    await userEvent.click(screen.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kadıköy' }));
    await waitFor(() =>
      expect(api.find('GET', `/ack-documents/${DOC_ID}/records`).some((c) => c.query.get('status') === 'OVERDUE' && c.query.get('branchId') === BRANCH_ID)).toBe(true),
    );
    expect(await screen.findByText('3 kişi listeleniyor (süzgeç uygulanıyor).')).toBeInTheDocument();
  });

  it('hatırlatma onay sorar, gönderir ve kaç kişiye gittiğini söyler', async () => {
    const { api } = renderApp(DETAIL, { ...signedIn, routes: routes({ [`POST /ack-documents/${DOC_ID}/remind`]: { reminded: 3 } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Hatırlat (3)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hatırlatma gönderilsin mi?' });
    expect(within(dialog).getByText(/Onayı bekleyen 3 kişiye bildirim gider/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hatırlat' }));
    expect(await screen.findByText('3 kişiye hatırlatma gönderildi.')).toBeInTheDocument();
    expect(api.find('POST', `/ack-documents/${DOC_ID}/remind`)).toHaveLength(1);
  });

  it('bekleme süresi dolmadan hatırlatma düğmesi kapalıdır', async () => {
    renderApp(DETAIL, {
      ...signedIn,
      routes: routes({ [`GET /ack-documents/${DOC_ID}`]: ackDetail({ reminderWaitMinutes: 200, lastReminderAt: '2027-01-21T08:00:00Z', reminderCount: 1 }) }),
    });
    expect(await screen.findByRole('button', { name: 'Hatırlat (3)' })).toBeDisabled();
  });

  it('yeni sürüm yayınlanırken yeniden onay istenip istenmeyeceği seçilir', async () => {
    const withDraft = ackDetail({
      hasDraft: true,
      draft: { ...ackDetail().current!, id: 'v-draft', number: 2, body: 'Yeni metin', changeNote: 'Yazım düzeltmesi', publishedAt: null, publishedByName: null },
    });
    const { api } = renderApp(DETAIL, { ...signedIn, routes: routes({ [`GET /ack-documents/${DOC_ID}`]: withDraft, [`POST /ack-documents/${DOC_ID}/publish`]: withDraft }) });
    expect(await screen.findByText('Yayınlanmamış değişiklik')).toBeInTheDocument();
    // Sayfada tek birincil düğme: yeni sürümü yayınla.
    expect(document.querySelectorAll('main .MuiButton-contained')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Yeni sürümü yayınla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sürüm 2 yayınlansın mı?' });
    expect(within(dialog).getByText('Değişiklik notu: Yazım düzeltmesi')).toBeInTheDocument();
    const box = within(dialog).getByRole('checkbox', { name: 'Daha önce onaylayanlardan yeniden onay iste' });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(within(dialog).getByText(/Önceki onaylar geçerli sayılır/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yayınla' }));
    expect(await screen.findByText('Sürüm 2 yayınlandı.')).toBeInTheDocument();
    expect(api.find('POST', `/ack-documents/${DOC_ID}/publish`)[0]!.body).toEqual({ requireReconfirm: false });
  });

  it('içerik, ayarlar ve sürümler sekmeleri belgeyi ve içerik özetini gösterir', async () => {
    renderApp(DETAIL, { ...signedIn, routes: routes({ [`GET /ack-documents/${DOC_ID}/versions/${V1}`]: ackDetail().current }) });
    await userEvent.click(await screen.findByRole('tab', { name: 'İçerik ve ayarlar' }));
    expect(await screen.findByRole('heading', { name: 'Çalışma saatleri' })).toBeInTheDocument();
    expect(screen.getByText('Okundu onayı isteniyor (parola yeniden girilir)')).toBeInTheDocument();
    expect(screen.getByText('Herkes (4 kişi)')).toBeInTheDocument();
    expect(screen.getByText('Herkesten yeniden onay istenir')).toBeInTheDocument();
    expect(screen.getByText(LEGAL)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Sürümler (1)' }));
    expect(await screen.findByText('İlk yayın')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Görüntüle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sürüm 1: İş sözleşmesi eki' });
    expect(await within(dialog).findByText(new RegExp(`İçerik özeti \\(SHA-256\\): ${HASH}`))).toBeInTheDocument();
  });

  it('personelin sorusu yanıtlanır', async () => {
    const { api } = renderApp(DETAIL, { ...signedIn, routes: routes({ [`POST /ack-documents/${DOC_ID}/responses/resp-1/answer`]: { id: 'resp-1' } }) });
    await userEvent.click(await screen.findByRole('tab', { name: 'Sorular ve itirazlar (1)' }));
    const card = await screen.findByRole('article', { name: 'Cem Kaya: soru' });
    expect(within(card).getByText('Mola süresi vardiyaya göre değişiyor mu?')).toBeInTheDocument();
    expect(within(card).getByText('Yanıt bekliyor')).toBeInTheDocument();
    const send = within(card).getByRole('button', { name: 'Yanıtla' });
    expect(send).toBeDisabled();
    await userEvent.type(within(card).getByLabelText('Cem Kaya için yanıt'), 'Hayır, her vardiyada 30 dakikadır.');
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', `/ack-documents/${DOC_ID}/responses/resp-1/answer`)).toHaveLength(1));
    expect(api.find('POST', `/ack-documents/${DOC_ID}/responses/resp-1/answer`)[0]!.body).toEqual({ answer: 'Hayır, her vardiyada 30 dakikadır.' });
  });

  it('kapsamı yetmeyen kişi belgeyi değiştiremez; yalnızca kendi kapsamını görür', async () => {
    renderApp(DETAIL, {
      ...signedIn,
      routes: routes({
        [`GET /ack-documents/${DOC_ID}`]: ackDetail({ canManage: false, canRemind: false, responses: [{ ...ackDetail().responses[0]!, canAnswer: false }] }),
      }),
    });
    expect(await screen.findByText(/hedef kitlesi yetki kapsamınızdan geniş/)).toBeInTheDocument();
    for (const name of ['Düzenle', 'Arşivle', 'Yayınla', 'Yeni sürümü yayınla']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Hatırlat/ })).not.toBeInTheDocument();
    expect(await screen.findByText('Zeynep Ak')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Sorular ve itirazlar (1)' }));
    expect(await screen.findByText('Bu kişiyi yönetme yetkisi olan yönetici yanıtlayabilir.')).toBeInTheDocument();
  });

  it('düzenlemede yayındaki belgenin değişikliği yeni sürüm taslağı olur', async () => {
    const { api } = renderApp(DETAIL, { ...signedIn, routes: routes({ [`PUT /ack-documents/${DOC_ID}`]: ackDetail({ hasDraft: true }) }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Belgeyi düzenle' });
    expect(await within(dialog).findByText(/yeni sürüm taslağı olarak saklanır/)).toBeInTheDocument();
    const body = within(dialog).getByLabelText('Belge metni');
    await userEvent.type(body, ' Ek madde.');
    await userEvent.type(await within(dialog).findByLabelText('Bu sürümde ne değişti?'), 'Ek madde eklendi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/ack-documents/${DOC_ID}`)).toHaveLength(1));
    const sent = api.find('PUT', `/ack-documents/${DOC_ID}`)[0]!.body as { body: string; changeNote: string; title: string };
    expect(sent.title).toBe('İş sözleşmesi eki');
    expect(sent.body.endsWith(' Ek madde.')).toBe(true);
    expect(sent.changeNote).toBe('Ek madde eklendi');
  });
});

describe('Belge onayları: yazdırılabilir onay kaydı', () => {
  it('kim, hangi sürümü, ne zaman, nereden onayladı; hukuki çerçeveyle birlikte', async () => {
    renderApp(`/belge-onay-kaydi/${DOC_ID}/m-ali`, { ...signedIn, routes: { ...routes(), [`GET /ack-documents/${DOC_ID}/records/m-ali`]: ackPersonRecord } });
    expect(await screen.findByRole('heading', { name: 'Belge okundu onayı kaydı' })).toBeInTheDocument();
    expect(screen.getByText('Yılmaz Gıda')).toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Sürüm 1 onayı' });
    for (const text of ['66C4C681', '203.0.113.7', 'Mozilla/5.0', HASH, STATEMENT, 'Oturum açık kişi hesap parolasını yeniden girdi', 'Haftalık çalışma süresi 45 saattir.']) {
      expect(within(section).getByText(text)).toBeInTheDocument();
    }
    expect(within(section).getByText(/içerik değişmedi/)).toBeInTheDocument();
    expect(screen.getByText(LEGAL)).toBeInTheDocument();
    expect(screen.getByText(/Europe\/Istanbul/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yazdır ya da PDF olarak kaydet' })).toBeEnabled();
    expect(document.body.textContent).not.toMatch(/e-imza/i);
  });

  it('onaylamayan kişinin dökümünde bu açıkça yazar', async () => {
    renderApp(`/belge-onay-kaydi/${DOC_ID}/m-cem`, {
      ...signedIn,
      routes: { ...routes(), [`GET /ack-documents/${DOC_ID}/records/m-cem`]: { ...ackPersonRecord, person: { membershipId: 'm-cem', name: 'Cem Kaya', roleName: 'Personel', branchNames: [] }, confirmations: [] } },
    });
    expect(await screen.findByText('Bu kişi belgeyi henüz onaylamadı.')).toBeInTheDocument();
  });

  it('kayıt görme izni olmayan kişi dökümü açamaz', async () => {
    renderApp(`/belge-onay-kaydi/${DOC_ID}/m-ali`, { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 } } });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('belge-onay-kaydi'));
  });
});
