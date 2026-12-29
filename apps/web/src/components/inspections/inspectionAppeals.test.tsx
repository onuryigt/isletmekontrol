/** Denetim itirazı: itiraz, bağımsız karar, geri alma ve eski sunucu. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { InspectionAppeal, InspectionDetail } from '../../lib/inspections';
import { baseRoutes, completedDetail, INSPECTION_ID, list, managerAccess, meta, row, signedIn } from '../../pages/panel/inspections/fixtures';
import { reply } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const PATH = `/inspections/${INSPECTION_ID}`;
const appeal = (over: Partial<InspectionAppeal> = {}): InspectionAppeal => ({
  id: 'ap-1', status: 'PENDING', reason: 'Ölçüm kapı açıkken alındı', mine: false, items: [{ answerId: 'a-1', text: 'Tezgâhlar temiz mi?', note: 'Servis fişi var' }], // i18n-ignore: test verisi
  createdByName: 'Şube Müdürü', createdAt: '2026-12-11T10:00:00Z', decidedByName: null, decisionNote: null, decidedAt: null,
  scoreBefore: null, scoreAfter: null, passedBefore: null, passedAfter: null, changes: [], ...over,
});
const open = (detail: Partial<InspectionDetail>, routes: Record<string, unknown> = {}, url = `/panel/denetimler/${INSPECTION_ID}`) => {
  let current: InspectionDetail = { ...completedDetail(), appeals: [], canAppeal: false, canDecideAppeal: false, ...detail };
  const app = renderApp(url, { ...signedIn, routes: { ...baseRoutes(managerAccess()), 'GET /inspections/meta': meta({ acceptsAppeals: true }), 'GET /inspections': list([row({ appealStatus: 'PENDING' })]), [`GET ${PATH}`]: () => current, ...routes } });
  return { ...app, set: (d: Partial<InspectionDetail>) => { current = { ...current, ...d }; } };
};

describe('denetim itirazı', () => {
  it('itiraz seçilen madde ve notuyla gider; karar verecek kimse yoksa uyarır', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ canAppeal: true }, { [`POST ${PATH}/appeals`]: () => { set({ canAppeal: false, appealStatus: 'PENDING', appeals: [appeal({ mine: true })] }); return { id: 'ap-1', status: 'PENDING', deciders: 0 }; } });
    await user.click(await screen.findByRole('button', { name: 'İtiraz et' }));
    const box = screen.getByRole('dialog');
    expect(within(box).queryByText(/Buzdolabı/)).not.toBeInTheDocument();
    await user.type(within(box).getByRole('textbox', { name: /İtiraz gerekçesi/ }), 'Yanlış ölçüldü');
    await user.click(within(box).getByRole('checkbox', { name: /Tezgâhlar/ }));
    await user.type(within(box).getByRole('textbox', { name: '1. madde için not' }), 'Fiş var');
    await user.click(within(box).getByRole('button', { name: 'İtirazı gönder' }));
    expect(await screen.findByText(/bağımsız bir yönetici yok/)).toBeInTheDocument();
    expect(api.find('POST', `${PATH}/appeals`)[0].body).toEqual({ reason: 'Yanlış ölçüldü', items: [{ answerId: 'a-1', note: 'Fiş var' }] });
    expect(screen.queryByRole('button', { name: 'Yeniden aç' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Arşivle' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'İtirazı geri al' })).toBeInTheDocument();
  });

  it('kabul için yanıt düzeltmek gerekir; sonuç, eski değer ve açık kalan görev yazılır', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ appealStatus: 'PENDING', canDecideAppeal: true, appeals: [appeal()] }, {
      [`POST ${PATH}/appeals/ap-1/decide`]: () => {
        set({ appealStatus: 'ACCEPTED', canDecideAppeal: false, appeals: [appeal({ status: 'ACCEPTED', decidedByName: 'Merkez', decisionNote: 'Fiş görüldü', decidedAt: '2026-12-12T10:00:00Z', scoreBefore: 60, scoreAfter: 100, passedBefore: false, passedAfter: true, changes: [{ answerId: 'a-1', text: 'Tezgâhlar temiz mi?', before: { na: false, yes: false }, after: { na: false, yes: true } }] })] }); // i18n-ignore: test verisi
        return { status: 'ACCEPTED', scoreBefore: 60, scoreAfter: 100, passedBefore: false, passedAfter: true, openTaskIds: ['t-1'] };
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Karar ver' }));
    const box = screen.getByRole('dialog');
    await user.click(within(box).getByRole('button', { name: 'Kabul et' }));
    await user.type(within(box).getByRole('textbox', { name: /Karar gerekçesi/ }), 'Fiş görüldü');
    const save = within(box).getByRole('button', { name: 'Düzelt ve kabul et' });
    expect(save).toBeDisabled();
    await user.click(within(box).getByRole('switch', { name: 'Bütün maddeleri göster' }));
    const number = within(box).getByRole('textbox', { name: '2. madde: yeni yanıt' });
    await user.clear(number);
    await user.type(number, 'x');
    await user.click(within(within(box).getByRole('group', { name: '1. madde: yeni yanıt' })).getByRole('button', { name: 'Evet' }));
    expect(save).toBeDisabled();
    await user.clear(number);
    await user.type(number, '-1,5');
    await user.click(save);
    expect(await screen.findByText(/Yeni puan %100, Geçti.*1 düzeltici görev açık kaldı/)).toBeInTheDocument();
    expect(api.find('POST', `${PATH}/appeals/ap-1/decide`)[0].body).toEqual({ accept: true, note: 'Fiş görüldü', answers: [{ answerId: 'a-1', yes: true }, { answerId: 'a-2', number: -1.5 }] });
    expect(screen.getByText('Puan: %60 (Kaldı) → %100 (Geçti)')).toBeInTheDocument();
    expect(screen.getByText('Tezgâhlar temiz mi?: Hayır → Evet')).toBeInTheDocument();
  });

  it('ret yanıt göndermez; başkası karar vermişse neden yazılır ve denetim yenilenir', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ appealStatus: 'PENDING', canDecideAppeal: true, appeals: [appeal()] }, {
      [`POST ${PATH}/appeals/ap-1/decide`]: () => { set({ appealStatus: 'WITHDRAWN', canDecideAppeal: false, appeals: [appeal({ status: 'WITHDRAWN' })] }); return reply(409, { statusCode: 409, code: 'APPEAL_CLOSED', message: 'Bu itiraz karara bağlandı ya da geri alındı.' }); }, // i18n-ignore: test verisi
    });
    await user.click(await screen.findByRole('button', { name: 'Karar ver' }));
    const box = screen.getByRole('dialog');
    await user.click(within(box).getByRole('button', { name: 'Reddet' }));
    await user.type(within(box).getByRole('textbox', { name: /Karar gerekçesi/ }), 'Kanıt yok');
    await user.click(within(box).getByRole('button', { name: 'İtirazı reddet' }));
    expect(await screen.findByText('Bu itiraz karara bağlandı ya da geri alındı.')).toBeInTheDocument();
    expect(api.find('POST', `${PATH}/appeals/ap-1/decide`)[0].body).toEqual({ accept: false, note: 'Kanıt yok' });
    expect(await screen.findByText('İtiraz geri alındı')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('listede itiraz bekleyenler günden bağımsız süzülür', async () => {
    const { api } = open({}, {}, '/panel/denetimler?durum=itiraz');
    expect(await screen.findByText('İtiraz bekliyor')).toBeInTheDocument();
    const query = api.find('GET', '/inspections').at(-1)!.query;
    expect(query.get('appeal')).toBe('PENDING');
    expect(query.get('from')).toBeNull();
    expect(query.get('status')).toBeNull();
  });

  it('eski sunucuda bölüm de sekme de çizilmez', async () => {
    open({ appeals: undefined, canAppeal: undefined, canDecideAppeal: undefined }, { 'GET /inspections/meta': meta() });
    expect(await screen.findByRole('button', { name: 'Yeniden aç' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Denetim itirazı' })).not.toBeInTheDocument();
  });
});
