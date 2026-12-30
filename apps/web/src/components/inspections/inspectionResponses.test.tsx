/** Şubenin denetime notu ve fotoğrafı, sonucun imzası, bu arada değişen not ve eski sunucu. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { InspectionAnswer, InspectionDetail } from '../../lib/inspections';
import { baseRoutes, completedDetail, INSPECTION_ID, managerAccess, meta, signedIn } from '../../pages/panel/inspections/fixtures';
import { reply } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const PATH = `/inspections/${INSPECTION_ID}`;
const NOTE = `PUT ${PATH}/answers/a-1/response`;
const response = (note: string, over = {}) => ({ note, byName: 'Şube Müdürü', updatedAt: '2026-12-11T10:00:00.000Z', canEdit: true, ...over }); // i18n-ignore: test verisi
const withFirst = (first: Partial<InspectionAnswer>) => completedDetail().answers.map((a, i) => ({ ...a, response: null, branchPhotos: [], ...(i === 0 && first) }));
const open = (detail: Partial<InspectionDetail>, routes: Record<string, unknown> = {}, url = `/panel/denetimler/${INSPECTION_ID}`) => {
  let current: InspectionDetail = { ...completedDetail(), answers: withFirst({}), canRespond: false, canSignAs: null, signatures: [], ...detail };
  const app = renderApp(url, { ...signedIn, routes: { ...baseRoutes(managerAccess()), 'GET /inspections/meta': meta({ acceptsResponses: true }), [`GET ${PATH}`]: () => current, ...routes } });
  return { ...app, set: (d: Partial<InspectionDetail>) => { current = { ...current, ...d }; } };
};

describe('şubenin denetime yanıtı', () => {
  it('uygunsuz maddeye not yazılır; uygun maddede düğme yoktur', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ canRespond: true }, { [NOTE]: () => { set({ answers: withFirst({ response: response('Tezgâh yenilendi') }) }); return { note: 'Tezgâh yenilendi', updatedAt: 'x' }; } }); // i18n-ignore: test verisi
    await user.click(await screen.findByRole('button', { name: '1. maddeye yanıt ekle' }));
    expect(screen.queryByRole('button', { name: '2. maddeye yanıt ekle', hidden: true })).not.toBeInTheDocument();
    const box = screen.getByRole('dialog');
    expect(within(box).getByRole('button', { name: 'Notu kaydet' })).toBeDisabled();
    await user.type(within(box).getByRole('textbox', { name: 'Şubenin notu' }), ' Tezgâh yenilendi ');
    await user.click(within(box).getByRole('button', { name: 'Notu kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PUT', `${PATH}/answers/a-1/response`)[0].body).toEqual({ note: 'Tezgâh yenilendi', expected: null });
    expect(await screen.findByText(/Tezgâh yenilendi/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1. maddenin yanıtını düzenle' })).toBeInTheDocument();
  });

  it('not bu arada değiştiyse yazılan kaybolmaz, yeni hâli gösterilir ve kayıt ona göre gider', async () => {
    const user = userEvent.setup();
    let first = true;
    const { api, set } = open({ canRespond: true, answers: withFirst({ response: response('Eski') }) }, {
      [NOTE]: () => {
        if (!first) return { note: 'Benim', updatedAt: 'z' };
        first = false;
        set({ answers: withFirst({ response: response('Arkadaşın notu', { updatedAt: '2026-12-11T11:00:00.000Z' }) }) }); // i18n-ignore: test verisi
        return reply(409, { statusCode: 409, code: 'RESPONSE_CHANGED', message: 'Bu not bu arada değişti. Yeni hâline bakıp yeniden deneyin.' }); // i18n-ignore: test verisi
      },
    });
    await user.click(await screen.findByRole('button', { name: '1. maddenin yanıtını düzenle' }));
    const box = screen.getByRole('dialog');
    const field = within(box).getByRole('textbox', { name: 'Şubenin notu' });
    await user.clear(field);
    await user.type(field, 'Benim');
    await user.click(within(box).getByRole('button', { name: 'Notu kaydet' }));
    expect(await within(box).findByText('Bu not bu arada değişti. Şimdiki hâli: Arkadaşın notu')).toBeInTheDocument();
    expect(field).toHaveValue('Benim');
    await user.click(within(box).getByRole('button', { name: 'Notu kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PUT', `${PATH}/answers/a-1/response`).map((c) => (c.body as { expected: string }).expected)).toEqual(['2026-12-11T10:00:00.000Z', '2026-12-11T11:00:00.000Z']);
  });

  it('kaydın yanıtı kaybolduysa yeniden denemede not kaydedilmiş sayılır', async () => {
    const user = userEvent.setup();
    const { set } = open({ canRespond: true }, {
      [NOTE]: () => {
        set({ answers: withFirst({ response: response('Benim') }) });
        return reply(409, { statusCode: 409, code: 'RESPONSE_CHANGED', message: 'Bu not bu arada değişti. Yeni hâline bakıp yeniden deneyin.' }); // i18n-ignore: test verisi
      },
    });
    await user.click(await screen.findByRole('button', { name: '1. maddeye yanıt ekle' }));
    const box = screen.getByRole('dialog');
    await user.type(within(box).getByRole('textbox', { name: 'Şubenin notu' }), 'Benim');
    await user.click(within(box).getByRole('button', { name: 'Notu kaydet' }));
    expect(await within(box).findByText('Kaydedildi.')).toBeInTheDocument();
    expect(within(box).queryByText(/bu arada değişti/)).not.toBeInTheDocument();
    expect(within(box).getByRole('button', { name: 'Kapat' })).toBeEnabled();
  });

  it('fotoğraf hemen yüklenir ve kaldırılır', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ canRespond: true }, {
      [`POST ${PATH}/answers/a-1/response/photos`]: () => { set({ answers: withFirst({ branchPhotos: [{ id: 'f-1', createdAt: '2026-12-11T10:00:00Z', canRemove: true }] }) }); return { id: 'f-1' }; },
      [`DELETE ${PATH}/photos/f-1`]: () => { set({ answers: withFirst({}) }); return reply(204); },
    });
    await user.click(await screen.findByRole('button', { name: '1. maddeye yanıt ekle' }));
    const box = screen.getByRole('dialog');
    await user.upload(within(box).getByLabelText('Şubenin fotoğrafı'), new File(['x'], 'k.png', { type: 'image/png' }));
    await user.click(await within(box).findByRole('button', { name: '1. madde şube fotoğrafı 1: kaldır' }));
    await waitFor(() => expect(within(box).queryByRole('button', { name: /kaldır/ })).not.toBeInTheDocument());
    expect(api.find('DELETE', `${PATH}/photos/f-1`)).toHaveLength(1);
  });

  it('çizilen imza çizgileriyle gider, çizilmezse adla onaylanır', async () => {
    const user = userEvent.setup();
    const { api, set } = open({ canSignAs: 'BRANCH' }, {
      [`POST ${PATH}/signatures`]: () => {
        set({ canSignAs: null, signatures: [{ id: 's-1', role: 'BRANCH', name: 'Şube Müdürü', strokes: [[10, 20, 50, 60]], signedAt: '2026-12-11T10:00:00Z', scorePct: 40, passed: false }] }); // i18n-ignore: test verisi
        return { id: 's-1' };
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Sonucu imzala' }));
    const box = screen.getByRole('dialog');
    const pad = within(box).getByRole('img', { name: 'İmza alanı' });
    expect(within(box).getByRole('button', { name: 'Çizmeden adımla onayla' })).toBeInTheDocument();
    // jsdom'da PointerEvent konum taşımaz; konumlu fare olayına işaretçi kimliği eklenir.
    const point = (type: string, pointerId: number, clientX: number, clientY: number) => fireEvent(pad, Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY }), { pointerId }));
    point('pointerdown', 1, 10, 20);
    point('pointermove', 1, 11, 20);
    point('pointermove', 1, 50, 60);
    point('pointermove', 2, 300, 60);
    point('pointerup', 1, 0, 0);
    point('pointermove', 1, 90, 90);
    await user.click(within(box).getByRole('button', { name: 'İmzala' }));
    expect(await screen.findByRole('img', { name: 'Şube Müdürü imzası' })).toBeInTheDocument();
    expect(screen.getByText(/imza anındaki puan %40/)).toBeInTheDocument();
    expect(api.find('POST', `${PATH}/signatures`)[0].body).toEqual({ strokes: [[10, 20, 50, 60]] });
    expect(screen.queryByRole('button', { name: 'Sonucu imzala' })).not.toBeInTheDocument();
  });

  it('çıktıda şubenin yanıtı ve imzalar yer alır, düğme olmaz', async () => {
    open({ canRespond: true, canSignAs: 'AUDITOR', answers: withFirst({ response: response('Tezgâh yenilendi') }), signatures: [{ id: 's-1', role: 'AUDITOR', name: 'Deniz', strokes: [], signedAt: '2026-12-11T10:00:00Z', scorePct: 60, passed: false }] }, {}, `/denetim-raporu/${INSPECTION_ID}`); // i18n-ignore: test verisi
    expect(await screen.findByText(/Tezgâh yenilendi/)).toBeInTheDocument();
    expect(screen.getByText(/adıyla onayladı/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /yanıt|imza/i })).not.toBeInTheDocument();
  });

  it('eski sunucuda düğme ve imza bölümü çizilmez', async () => {
    open({ ...completedDetail(), answers: completedDetail().answers, canRespond: undefined, canSignAs: undefined, signatures: undefined });
    expect(await screen.findByText(/Un kalıntısı var/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /yanıt ekle/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'İmzalar' })).not.toBeInTheDocument();
  });
});
