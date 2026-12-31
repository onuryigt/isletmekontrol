import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, form, FORM_ID, managerAccess, signedIn } from './fixtures';
import type { SurveyIssue } from './SurveyIssues';

const issue = (over: Partial<SurveyIssue> = {}): SurveyIssue => ({
  state: 'REPEATING', streak: 4, noDays: 5, answeredDays: 9, since: '2027-01-10', lastDay: '2027-01-14', lastNo: 1, lastYes: 0, onlyPerson: null, reasons: [{ day: '2027-01-14', personName: 'Ali', reason: 'Conta yırtık' }], after: null, // i18n-ignore: test verisi
  formId: FORM_ID, formName: 'Açılış anketi', questionId: 'q1', text: 'Dolap sıcaklığı uygun mu?', branchId: BRANCH_ID, branchName: 'Kadıköy', task: null, canTask: true, ...over, // i18n-ignore: test verisi
});
const task = { id: 't1', title: 'Conta', done: false, assigneeName: 'Veli', overdue: false, completedAt: null }; // i18n-ignore: test verisi
const summary = { form: { id: FORM_ID, name: 'Açılış anketi' }, from: '2027-01-01', to: '2027-01-14', totals: { responses: 0, yesPct: null }, days: [], questions: [], people: [], responses: [] }; // i18n-ignore: test verisi

const access = managerAccess();
const manager = { ...access, permissions: { ...access.permissions, TASK_MANAGE: 'ACCOUNT' } } as typeof access;

const start = (items: SurveyIssue[] | null, extra = {}) =>
  renderApp('/panel/denetimler/formlar', {
    ...signedIn,
    routes: {
      ...baseRoutes(manager),
      'GET /inspections/forms': { canEdit: true, items: [{ ...form, dailySurvey: true }] },
      'GET /inspection-surveys/issues': items ? { days: 35, items } : reply(404, { message: 'Cannot GET' }),
      'GET /inspection-surveys/summary': summary,
      [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: 'm9', fullName: 'Veli', roleName: 'Personel' }], // i18n-ignore: test verisi
      ...extra,
    },
  });
const open = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /anket sonuçları/ }));
  return screen.findByRole('dialog', { name: /Anket sonuçları/ });
};

describe('ankette tekrar eden sorunlar', () => {
  it('form satırında sayısı yazar; görev sorudan dolu açılır ve soruya bağlanır', async () => {
    let made = false;
    const { api } = start([], {
      'GET /inspection-surveys/issues': () => ({ days: 35, items: [made ? issue({ state: 'TASKED', task }) : issue()] }),
      'POST /inspection-surveys/tasks': () => { made = true; return { id: 't1' }; },
    });
    expect(await screen.findByText('1 sorun tekrar ediyor')).toBeInTheDocument();
    const dialog = await open();
    expect(await within(dialog).findByText(/Son 4 anket gününün hepsinde "Hayır" · 10 Oca 2027/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Görev ver: Dolap sıcaklığı uygun mu? (Kadıköy)' }));
    const t = await screen.findByRole('dialog', { name: 'Görev ver' });
    expect(within(t).getByLabelText(/Başlık/)).toHaveValue('Dolap sıcaklığı uygun mu?');
    const text = (within(t).getByLabelText(/Açıklama/) as HTMLTextAreaElement).value;
    expect(text).toContain('Conta yırtık');
    // Görevi bütün şube görebilir: yazan kişinin adı gitmez.
    expect(text).not.toContain('Ali');
    await userEvent.click(within(t).getByRole('combobox', { name: /Kime/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Veli/ }));
    await userEvent.click(within(t).getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(api.find('POST', '/inspection-surveys/tasks')).toHaveLength(1));
    expect(api.find('POST', '/inspection-surveys/tasks')[0].body).toMatchObject({ formId: FORM_ID, questionId: 'q1', task: { branchId: BRANCH_ID, title: 'Dolap sıcaklığı uygun mu?', assignees: [{ membershipId: 'm9' }] } });
    // Liste yenilenip satır değişse de onay penceresi kapanmaz.
    expect(await within(t).findByText(/Görev açıldı/)).toBeInTheDocument();
    await userEvent.click(within(t).getByRole('button', { name: 'Kapat' }));
    expect(await within(dialog).findByText('Görev sürüyor: Veli')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Görev ver/ })).not.toBeInTheDocument();
  });

  it('görevin sonucunu söyler; ayrıntı yerinde açılır', async () => {
    const done = { ...task, done: true, completedAt: '2027-01-11T10:00:00.000Z' };
    start([
      issue({ state: 'RETURNED', task: done, after: { days: 3, noDays: 2 }, onlyPerson: 'Ali' }), // i18n-ignore: test verisi
      issue({ questionId: 'q2', text: 'Zemin temiz mi?', state: 'FIXED', task: done, reasons: [], after: { days: 3, noDays: 0 } }),
      issue({ questionId: 'q3', text: 'Bone takılı mı?', state: 'CLEARED', task }),
      issue({ questionId: 'q4', text: 'Önlük temiz mi?', canTask: false }),
    ]);
    const dialog = await open();
    expect(await within(dialog).findByText('Görev 11 Oca 2027 günü bitti, sorun geri geldi')).toBeInTheDocument();
    expect(within(dialog).getByText('Görev 11 Oca 2027 günü bitti, sorun düzeldi')).toBeInTheDocument();
    expect(within(dialog).getByText('Son yanıt "Evet"; görev hâlâ açık')).toBeInTheDocument();
    expect(within(dialog).queryByText('Önlük temiz mi?')).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(dialog).getByText('Önlük temiz mi?')).toBeInTheDocument();
    // Şubeye görev verme yetkisi olmayan görür ama düğme çıkmaz.
    expect(within(dialog).getAllByRole('button', { name: /^Görev ver/ })).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: /Ayrıntı: Dolap/ }));
    expect(await within(dialog).findByText(/Yalnız Ali "Hayır" diyor/)).toBeInTheDocument();
    expect(within(dialog).getByText('Görevden sonra yanıtlanan gün: 3. "Hayır" denen: 2.')).toBeInTheDocument();
  });

  it('sorun yoksa ya da sunucu eskiyse bölüm çıkmaz, sonuçlar eskisi gibi açılır', async () => {
    start(null);
    const dialog = await open();
    expect(await within(dialog).findByText('Bu dönemde yanıt yok')).toBeInTheDocument();
    expect(within(dialog).queryByText('Tekrar eden sorunlar')).not.toBeInTheDocument();
    expect(screen.queryByText(/sorun tekrar ediyor/)).not.toBeInTheDocument();
  });
});
