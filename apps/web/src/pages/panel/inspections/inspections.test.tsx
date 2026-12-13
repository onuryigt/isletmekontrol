import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, completedDetail, FORM_ID, INSPECTION_ID, list, managerAccess, my, openDetail, performerAccess, question, report, row, signedIn } from './fixtures';

const detailPath = `/inspections/${INSPECTION_ID}`;

describe('denetim listesi', () => {
  it('süzgeçler adreste tutulur; toplamlar ve satırlar görünür; satır ayrıntıya gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/denetimler?durum=COMPLETED&sube=${BRANCH_ID}&sonuc=failed`, {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), 'GET /inspections': list(), [`GET ${detailPath}`]: completedDetail() },
    });
    const table = await screen.findByRole('table', { name: 'Denetimler' });
    const call = api.find('GET', '/inspections').at(-1)!;
    expect(call.query.get('status')).toBe('COMPLETED');
    expect(call.query.get('branchId')).toBe(BRANCH_ID);
    expect(call.query.get('result')).toBe('failed');
    expect(call.query.get('from')).toBeTruthy();
    expect(within(table).getByText('Haftalık hijyen')).toBeInTheDocument();
    expect(within(table).getByText('Kaldı')).toBeInTheDocument();
    await user.click(within(table).getByText('Haftalık hijyen'));
    expect(await screen.findByRole('heading', { name: 'Haftalık hijyen' })).toBeInTheDocument();
  });

  it('açık sekmesinde tarih süzgeci gönderilmez', async () => {
    const { api } = renderApp('/panel/denetimler?durum=OPEN', { ...signedIn, routes: { ...baseRoutes(managerAccess()), 'GET /inspections': list([]) } });
    await waitFor(() => expect(api.find('GET', '/inspections').length).toBeGreaterThan(0));
    const call = api.find('GET', '/inspections').at(-1)!;
    expect(call.query.get('status')).toBe('OPEN');
    expect(call.query.get('from')).toBeNull();
    expect(await screen.findByText(/açık denetim yok|denetim yok/i)).toBeInTheDocument();
  });

  it('yeni denetim şube ve form ister; şimdi başlat ayrıntıya götürür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/denetimler', {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), 'GET /inspections': list([]), 'POST /inspections': { id: INSPECTION_ID, status: 'IN_PROGRESS' }, [`GET ${detailPath}`]: openDetail(), 'GET /inspections/auditors': [] },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Yeni denetim' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Yeni denetim' });
    await user.click(within(dialog).getByRole('button', { name: 'Başlat' }));
    expect(api.find('POST', '/inspections')).toHaveLength(0);
    await user.click(within(dialog).getByLabelText(/Form/));
    await user.click(await screen.findByRole('option', { name: /Haftalık hijyen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(api.find('POST', '/inspections')).toHaveLength(1));
    expect(api.find('POST', '/inspections')[0].body).toEqual({ branchId: BRANCH_ID, formId: FORM_ID, start: true });
    expect(await screen.findByRole('article', { name: '1. soru' })).toBeInTheDocument();
  });
});

describe('denetimi doldurma', () => {
  it('evet / hayır yanıtı ve ölçüm kaydedilir; eksik varken tamamlama eksikleri listeler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/denetimler/${INSPECTION_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(managerAccess()),
        [`GET ${detailPath}`]: openDetail(),
        [`PATCH ${detailPath}/answers/a-1`]: { ok: true },
        [`PATCH ${detailPath}/answers/a-2`]: { ok: true },
        [`POST ${detailPath}/complete`]: reply(400, {
          statusCode: 400,
          code: 'INSPECTION_INCOMPLETE',
          message: '1 soru eksik: 2. soru yanıtlanmadı',
          gaps: [{ answerId: 'a-2', sortOrder: 2, text: 'Buzdolabı sıcaklığı', gap: 'UNANSWERED', gapText: 'yanıtlanmadı' }],
        }),
      },
    });
    const q1 = await screen.findByRole('article', { name: '1. soru' });
    await user.click(within(q1).getByRole('button', { name: 'Evet' }));
    await waitFor(() => expect(api.find('PATCH', `${detailPath}/answers/a-1`)).toHaveLength(1));
    expect(api.find('PATCH', `${detailPath}/answers/a-1`)[0].body).toEqual({ yes: true });

    const q2 = screen.getByRole('article', { name: '2. soru' });
    expect(within(q2).getByText('Kritik')).toBeInTheDocument();
    await user.type(within(q2).getByLabelText('2. soru değeri'), '3,5{Enter}');
    await waitFor(() => expect(api.find('PATCH', `${detailPath}/answers/a-2`)).toHaveLength(1));
    expect(api.find('PATCH', `${detailPath}/answers/a-2`)[0].body).toEqual({ number: 3.5 });

    await user.click(screen.getByRole('button', { name: 'Denetimi tamamla' }));
    const confirm = await screen.findByRole('dialog', { name: 'Denetim tamamlansın mı?' });
    await user.click(within(confirm).getByRole('button', { name: 'Tamamla' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/1 soruda eksik var/)).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: '2. soru yanıtlanmadı' })).toBeInTheDocument();
  });

  it('tamamlanan denetimde uygunsuz madde için kişiye düzeltici görev açılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/denetimler/${INSPECTION_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(managerAccess()),
        [`GET ${detailPath}`]: completedDetail(),
        [`GET ${detailPath}/people`]: [{ id: 'p-1', name: 'Ece Demir', roleName: 'Personel' }],
        [`POST ${detailPath}/answers/a-1/task`]: { id: 't-1' },
      },
    });
    const table = await screen.findByRole('table', { name: 'Mutfak yanıtları' });
    expect(within(table).getByText('Un kalıntısı var')).toBeInTheDocument();
    expect(screen.getByText(/önceki denetim/)).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: '1. soru için görev aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Düzeltici görev' });
    await user.click(within(dialog).getByLabelText(/Kime/));
    await user.click(await screen.findByRole('option', { name: /Ece Demir/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Görevi aç' }));
    await waitFor(() => expect(api.find('POST', `${detailPath}/answers/a-1/task`)).toHaveLength(1));
    expect(api.find('POST', `${detailPath}/answers/a-1/task`)[0].body).toMatchObject({ title: 'Düzelt: Tezgâhlar temiz mi?', assigneeId: 'p-1', dueAt: null, urgent: false });
  });

  it('yeniden açma gerekçe ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/denetimler/${INSPECTION_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), [`GET ${detailPath}`]: completedDetail(), [`POST ${detailPath}/reopen`]: { ok: true } },
    });
    await user.click(await screen.findByRole('button', { name: 'Yeniden aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Denetim yeniden açılsın mı?' });
    const ok = within(dialog).getByRole('button', { name: 'Yeniden aç' });
    expect(ok).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Gerekçe/), 'Yanlış yanıt girildi');
    await user.click(ok);
    await waitFor(() => expect(api.find('POST', `${detailPath}/reopen`)).toHaveLength(1));
    expect(api.find('POST', `${detailPath}/reopen`)[0].body).toEqual({ reason: 'Yanlış yanıt girildi' });
  });
});

describe('soru bankası', () => {
  it('soru formu doğrular: kısa metin, geçersiz ağırlık ve ters aralık gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/denetimler/sorular', {
      ...signedIn,
      routes: {
        ...baseRoutes(managerAccess()),
        'GET /inspections/questions': { canEdit: true, totals: { count: 1, archived: 0, critical: 0, weight: 2, photo: 0, unused: 0 }, items: [question()] },
        'POST /inspections/questions': question({ id: 'q-new' }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Sorular' });
    expect(within(table).getByText('Tezgâhlar temiz mi?')).toBeInTheDocument();
    expect(within(table).getByText('%25 (1/4)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yeni soru' }));
    const drawer = await screen.findByRole('form', { name: 'Yeni soru' });
    await user.type(within(drawer).getByLabelText(/^Soru/), 'Ab');
    await user.clear(within(drawer).getByLabelText(/Ağırlık/));
    await user.type(within(drawer).getByLabelText(/Ağırlık/), '0');
    await user.click(within(drawer).getByRole('button', { name: 'Kaydet' }));
    expect(within(drawer).getByText('Soru en az 3 karakter olmalı.')).toBeInTheDocument();
    expect(within(drawer).getByText('Ağırlık 1 ile 100 arasında tam sayı olmalı.')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText(/^Soru/), 'kasa soğutucusu');
    await user.clear(within(drawer).getByLabelText(/Ağırlık/));
    await user.type(within(drawer).getByLabelText(/Ağırlık/), '3');
    await user.click(within(drawer).getByLabelText(/Yanıt tipi/));
    await user.click(await screen.findByRole('option', { name: 'Ölçüm' }));
    await user.type(within(drawer).getByLabelText('En az'), '8');
    await user.type(within(drawer).getByLabelText('En çok'), '4');
    expect(within(drawer).getByText('Üst sınır alt sınırdan küçük olamaz.')).toBeInTheDocument();
    expect(api.find('POST', '/inspections/questions')).toHaveLength(0);

    await user.clear(within(drawer).getByLabelText('En az'));
    await user.type(within(drawer).getByLabelText('En az'), '0');
    await user.click(within(drawer).getByLabelText(/Kritik soru/));
    await user.click(within(drawer).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/inspections/questions')).toHaveLength(1));
    expect(api.find('POST', '/inspections/questions')[0].body).toMatchObject({
      text: 'Abkasa soğutucusu',
      answerType: 'NUMBER',
      weight: 3,
      critical: true,
      numberMin: 0,
      numberMax: 4,
      sectionId: null,
    });
  });

  it('soru arşivleme onay ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/denetimler/sorular', {
      ...signedIn,
      routes: {
        ...baseRoutes(managerAccess()),
        'GET /inspections/questions': { canEdit: true, totals: { count: 1, archived: 0, critical: 0, weight: 2, photo: 0, unused: 0 }, items: [question()] },
        'POST /inspections/questions/q-1/archive': { ok: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Sorular' });
    await user.click(within(table).getByRole('button', { name: 'Arşivle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Soru arşivlensin mi?' });
    expect(within(dialog).getByText(/1 formda atlanır/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', '/inspections/questions/q-1/archive')).toHaveLength(1));
  });
});

describe('formlar ve plan', () => {
  it('form arşivlenirken planların duracağı söylenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/denetimler/formlar', {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), [`POST /inspections/forms/${FORM_ID}/archive`]: { ok: true, schedulesArchived: 1 } },
    });
    const table = await screen.findByRole('table', { name: 'Formlar' });
    expect(within(table).getByText('%76,7')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Arşivle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Form arşivlensin mi?' });
    expect(within(dialog).getByText(/1 planı da durdurulur/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Arşivle' }));
    expect(await screen.findByText(/1 plan durduruldu/)).toBeInTheDocument();
    expect(api.find('POST', `/inspections/forms/${FORM_ID}/archive`)).toHaveLength(1);
  });

  it('haftalık plan seçilen günlerle kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/denetimler/plan', {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), 'GET /inspections/schedules': { items: [] }, 'GET /inspections/auditors': [], 'POST /inspections/schedules': { id: 'sch-1', createdToday: false } },
    });
    await user.click(await screen.findByRole('button', { name: 'Yeni plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni plan' });
    await user.click(within(dialog).getByLabelText(/Form/));
    await user.click(await screen.findByRole('option', { name: /Haftalık hijyen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Per' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/inspections/schedules')).toHaveLength(1));
    expect(api.find('POST', '/inspections/schedules')[0].body).toEqual({ branchId: BRANCH_ID, formId: FORM_ID, frequency: 'WEEKLY', weekdays: [1, 4], monthDays: [], dueTime: '18:00', auditorId: null });
  });
});

describe('denetim raporu', () => {
  it('şubeleri sıralar, farkı ve en çok uygunsuz soruyu gösterir; dışa aktarma süzgeci taşır', async () => {
    const { api } = renderApp(`/panel/denetimler/rapor?form=${FORM_ID}`, { ...signedIn, routes: { ...baseRoutes(managerAccess()), 'GET /inspections/report': report() } });
    const table = await screen.findByRole('table', { name: 'Şube karşılaştırması' });
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]).getByText('Moda')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Kadıköy')).toBeInTheDocument();
    expect(screen.getByText(/En iyi şube: Moda/)).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Uygunsuz sorular' })).getByText('Tezgâhlar temiz mi?')).toBeInTheDocument();
    const call = api.find('GET', '/inspections/report').at(-1)!;
    expect(call.query.get('formId')).toBe(FORM_ID);
    expect(call.query.get('from')).toBeTruthy();
  });
});

describe('telefonda denetim', () => {
  it('denetimlerim açık denetimi listeler ve yeni denetim başlatır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/m/denetimler', {
      ...signedIn,
      routes: { ...baseRoutes(performerAccess()), 'GET /inspections/my': my(), 'POST /inspections': { id: INSPECTION_ID, status: 'IN_PROGRESS' }, [`GET ${detailPath}`]: openDetail() },
    });
    const open = await screen.findByLabelText('Açık denetimler');
    expect(within(open).getByText('Haftalık hijyen')).toBeInTheDocument();
    expect(within(open).getByText('0 / 2 soru yanıtlandı')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Denetim başlat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Denetim başlat' });
    await user.click(within(dialog).getByLabelText(/Form/));
    await user.click(await screen.findByRole('option', { name: /Haftalık hijyen/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(api.find('POST', '/inspections')).toHaveLength(1));
    expect(api.find('POST', '/inspections')[0].body).toEqual({ branchId: BRANCH_ID, formId: FORM_ID, start: true });
    expect(await screen.findByRole('article', { name: '1. soru' })).toBeInTheDocument();
  });

  it('denetim izni olan kişinin ana ekranında denetim kartı görünür', async () => {
    renderApp('/m', { ...signedIn, routes: { ...baseRoutes(performerAccess()), 'GET /inspections/my': my() } });
    expect(await screen.findByText('Denetimlerim')).toBeInTheDocument();
  });

  it('başkasına atanmış açık denetim telefonda doldurulamaz', async () => {
    renderApp(`/m/denetimler/${INSPECTION_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(performerAccess()), [`GET ${detailPath}`]: { ...openDetail(), canPerform: false, canManage: false, canOversee: false } },
    });
    expect(await screen.findByText('Bu denetim başka bir denetçiye atanmış.')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: '1. soru' })).not.toBeInTheDocument();
  });
});

describe('arşiv sekmesi', () => {
  it('arşiv sekmesi archived süzgeciyle istenir', async () => {
    const { api } = renderApp('/panel/denetimler?durum=arsiv', {
      ...signedIn,
      routes: { ...baseRoutes(managerAccess()), 'GET /inspections': list([row({ archived: true })]) },
    });
    await screen.findByRole('table', { name: 'Denetimler' });
    const call = api.find('GET', '/inspections').at(-1)!;
    expect(call.query.get('archived')).toBe('true');
    expect(call.query.get('status')).toBeNull();
  });
});
