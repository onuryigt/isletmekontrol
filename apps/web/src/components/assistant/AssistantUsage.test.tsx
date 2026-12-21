import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { AiMessage, AiModel, AiOverview, OwnKeyActive } from '../../lib/ai';
import { VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const revenue = { key: 'revenue_today', question: 'Bugünkü ciro ne kadar?', category: 'SALES', categoryLabel: 'Satış', featured: true } as const;
const model: AiModel = {
  key: 'derin', label: 'Derin', provider: 'ornek', providerLabel: 'Örnek', speed: 1, creditMultiplier: 3, recommended: false, description: '',
};
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [model], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null,
  presets: [revenue], categories: [{ key: 'SALES', label: 'Satış' }],
};
const ownKey: OwnKeyActive = { provider: 'ornek' as never, label: 'Örnek Sağlayıcı', model: 'kendi', status: 'OK' };
// Sunucu kişisel anahtarda modeli de listeler, ortak paketin bakiyesini yine döner.
const personal: AiOverview = {
  ...overview, ownKey, models: [{ ...model, key: 'kendi', label: 'Kendi modelim', creditMultiplier: 0 }],
  balance: { ...overview.balance, balance: 0, monthly: { granted: 100, used: 100, remaining: 0 }, exhausted: true },
};

const FREE = 'Hazır sorular kredi harcamaz.';
const SHARED = 'Serbest sorular ortak paketinizden kredi harcayabilir.';
const EDIT = 'Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.';
const OWN = 'Örnek Sağlayıcı hesabınız ücretlendirilebilir. Paket kredisi kullanılmaz.';

async function open(ai: Route = overview) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  const saved: AiMessage[] = [];
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': ai,
      'GET /ai/conversations/chat': () => ({ id: 'chat', messages: [...saved] }),
      'POST /ai/ask': ({ body }: FakeRequest) => {
        const n = saved.length / 2 + 1;
        const base = { sources: [], table: null, suggestions: null, model: null, credits: 0, createdAt: '2026-12-21T07:30:00.000Z' };
        const pair: AiMessage[] = [
          { ...base, id: 'q' + n, role: 'USER', content: body.text, intent: null, attachmentName: body.attachment?.name ?? null },
          { ...base, id: 'a' + n, role: 'ASSISTANT', content: 'Yanıt ' + n, intent: body.tool ?? (body.attachment ? 'document' : 'free'), attachmentName: null },
        ];
        saved.push(...pair);
        return { conversation: { id: 'chat' }, messages: pair, credits: 0 };
      },
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  const input = await panel.findByLabelText('Sorunuzu yazın');
  const write = (value: string) => fireEvent.change(input, { target: { value } });
  const asked = () => api.find('POST', '/ai/ask').map((c) => c.body);
  const send = async (n: number) => {
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    expect(await panel.findByText('Yanıt ' + n)).toBeVisible();
    await waitFor(() => expect(input).toBeEnabled());
  };
  return { panel, input, write, asked, send };
}
type Panel = Awaited<ReturnType<typeof open>>['panel'];

async function pickDeepModel(panel: Panel) {
  await userEvent.click(panel.getByRole('combobox', { name: 'Model' }));
  await userEvent.click(await screen.findByRole('option', { name: /Derin/ }));
  await userEvent.click(panel.getByRole('button', { name: 'Ayrıntılı' }));
}

async function attachDocument(panel: Panel) {
  const file = new File(['özel belge'], 'belge.txt', { type: 'text/plain' });
  // jsdom File.text() sağlamadığında da tarayıcı sözleşmesini uygula.
  Object.defineProperty(file, 'text', { value: async () => 'özel belge' });
  await userEvent.upload(panel.getByTestId('ai-file'), file);
  await panel.findByText('Belge: belge.txt');
}

afterEach(() => sessionStorage.removeItem(VIEW_KEY));

describe('Asistanda yazılan hazır soru', () => {
  it('ücretsiz olduğunu sormadan yazar, anahtarıyla ve seçili ücretli model olmadan gider', async () => {
    const { panel, write, asked, send } = await open();
    await pickDeepModel(panel);
    write('  ' + revenue.question + ' ');
    expect(panel.getByText(FREE)).toBeVisible();
    expect(panel.queryByText(SHARED)).toBeNull();
    expect(asked()).toEqual([]);
    await send(1);
    expect(asked()).toEqual([{ text: revenue.question, tool: revenue.key }]);
  });

  it.each(['bugünkü ciro ne kadar', 'BUGÜNKÜ CİRO NE KADAR?', 'Bugunku ciro ne kadar'])('%s yazımını da ücretsiz gösterir', async (text) => {
    const { panel, write } = await open();
    write(text);
    expect(panel.getByText(FREE)).toBeVisible();
    expect(panel.queryByText(SHARED)).toBeNull();
  });

  it('önceki soru düzenlenirken yazılınca da ücretsizdir, anahtarıyla gider', async () => {
    const { panel, write, asked, send } = await open();
    write('Ciro neden düştü?');
    await send(1);
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.getByText(EDIT)).toBeVisible();
    write(revenue.question);
    expect(panel.getByText(FREE)).toBeVisible();
    expect(panel.queryByText(EDIT)).toBeNull();
    await send(2);
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: revenue.question, tool: revenue.key });
  });

  it('belge ekliyken ücretsiz sayılmaz, belge hazır soruya kaybolmaz', async () => {
    const { panel, write, asked, send } = await open();
    await attachDocument(panel);
    expect(panel.getByText(SHARED)).toBeVisible();
    write(revenue.question);
    expect(panel.getByText(SHARED)).toBeVisible();
    expect(panel.queryByText(FREE)).toBeNull();
    await send(1);
    expect(asked()).toEqual([{ text: revenue.question, attachment: { name: 'belge.txt', text: 'özel belge' } }]);
  });
});

describe('Asistanda ödeme kaynağı', () => {
  it('serbest soruda ortak paketi göndermeden önce yazar, boş alanda yazmaz', async () => {
    const { panel, write, asked, send } = await open();
    await pickDeepModel(panel);
    expect(panel.queryByText(SHARED)).toBeNull();
    write('Ciro neden düştü?');
    expect(panel.getByText(SHARED)).toBeVisible();
    expect(panel.queryByText(FREE)).toBeNull();
    expect(asked()).toEqual([]);
    await send(1);
    expect(asked()).toEqual([{ text: 'Ciro neden düştü?', model: 'derin', effort: 'high' }]);
  });

  it('kişisel sınır varsa ortak paketi, kullanılanı ve sınırı birlikte yazar', async () => {
    const { panel, write } = await open({ ...overview, me: { used: 0, limit: 20 } });
    write('Ciro neden düştü?');
    expect(panel.getByText(/ortak paketinizden kredi harcayabilir/)).toBeVisible();
    expect(panel.getByText(/Kişisel kullanımınız 0 \/ 20 kredi/)).toBeVisible();
  });

  it('kişisel sınır dolunca yalnız hazır soruların kaldığını yazar', async () => {
    const { panel, write } = await open({ ...overview, me: { used: 20, limit: 20 } });
    write('Ciro neden düştü?');
    expect(panel.getByText(/Kişisel sınırınız doldu\. Hazır soruları ücretsiz kullanabilirsiniz\./)).toBeVisible();
    expect(panel.queryByText(/ortak paketinizden/)).toBeNull();
    write(revenue.question);
    expect(panel.getByText(FREE)).toBeVisible();
  });

  it('yeni konuşma önceki konuşmanın model ve ayrıntı seçimini taşımaz', async () => {
    const { panel, write, asked, send } = await open();
    await pickDeepModel(panel);
    await userEvent.click(panel.getByRole('button', { name: 'Yeni konuşma' }));
    write('Ciro neden düştü?');
    await send(1);
    expect(asked()).toEqual([{ text: 'Ciro neden düştü?' }]);
  });
});

describe('Asistanda kişisel API anahtarı', () => {
  it('sağlayıcı hesabını yazar, paket bakiyesi, bitti uyarısı ve model seçimi göstermez', async () => {
    const { panel, write, asked, send } = await open({ ...personal, me: { used: 20, limit: 20 } });
    expect(panel.queryByLabelText(/Bu ay kalan/)).toBeNull();
    expect(panel.queryByText(/Bu ayın kredisi bitti/)).toBeNull();
    expect(panel.queryByRole('combobox', { name: 'Model' })).toBeNull();
    write('Ciro neden düştü?');
    expect(panel.getByText(OWN)).toBeVisible();
    expect(panel.queryByText(/Kişisel kullanımınız|ortak paketinizden/)).toBeNull();
    await send(1);
    expect(asked()).toEqual([{ text: 'Ciro neden düştü?' }]);
    // Düzenlemede de paket kredisi değil sağlayıcı hesabı yazar.
    await userEvent.click(panel.getByRole('button', { name: 'Soruyu düzenle' }));
    expect(panel.getByText(OWN)).toBeVisible();
    expect(panel.queryByText(EDIT)).toBeNull();
  });

  it('hazır soruda sağlayıcı ücreti uyarısı vermez, anahtarla gönderir', async () => {
    const { panel, write, asked, send } = await open(personal);
    write(revenue.question);
    expect(panel.getByText(FREE)).toBeVisible();
    expect(panel.queryByText(OWN)).toBeNull();
    await send(1);
    expect(asked()).toEqual([{ text: revenue.question, tool: revenue.key }]);
  });

  it('konuşma sırasında etkinleşince önceden seçilen paket modelini göndermez', async () => {
    let current = overview;
    const { panel, write, asked, send } = await open(() => current);
    await userEvent.click(panel.getByRole('combobox', { name: 'Model' }));
    await userEvent.click(await screen.findByRole('option', { name: /Derin/ }));
    write('Ciro neden düştü?');
    // Aynı model anahtarı kişisel listede de bulunsa bile seçim sunucuya bırakılır.
    current = { ...personal, models: [model] };
    await send(1);
    await waitFor(() => expect(panel.queryByRole('combobox', { name: 'Model' })).toBeNull());
    write('Peki dün?');
    expect(panel.getByText(OWN)).toBeVisible();
    await send(2);
    expect(asked()).toEqual([{ text: 'Ciro neden düştü?', model: 'derin' }, { conversationId: 'chat', text: 'Peki dün?' }]);
  });

  it('listeden kaldırılan paket modelini de göndermez', async () => {
    let current = overview;
    const { panel, write, asked, send } = await open(() => current);
    await pickDeepModel(panel);
    write('Ciro neden düştü?');
    current = { ...overview, models: [{ ...model, key: 'hizli', label: 'Hızlı' }] };
    await send(1);
    await waitFor(() => expect(panel.getByRole('combobox', { name: 'Model' })).toHaveTextContent('Otomatik'));
    write('Peki dün?');
    await send(2);
    expect(asked()[1]).toEqual({ conversationId: 'chat', text: 'Peki dün?', effort: 'high' });
  });
});

describe('Kullanıcı menüsünde konuşma hakkı', () => {
  const CLOSED = 'Kredili konuşmalar kapalı. Hazır sorular ücretsizdir.';
  const costs = { retentionDays: 90, topics: [], archivedCount: 0, items: [{ creditsUsed: 4 }, { creditsUsed: 0 }, { creditsUsed: 6 }] };

  async function menu(ai: unknown) {
    const access = ownerAccess();
    access.permissions.AI_USE = 'ACCOUNT';
    const { api } = renderApp('/panel', {
      accountId: ACCOUNT_ID, token: 'token',
      routes: { ...signedInRoutes(access), 'GET /ai': ai, 'GET /ai/conversations': costs },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kullanıcı menüsü' }));
    const box = within(await screen.findByRole('menu'));
    const settled = () => waitFor(() => expect(api.find('GET', '/ai')).toHaveLength(1));
    return { api, box, settled };
  }

  it('kalan hakkı son kredili görüşmelerden, kişisel sınırı aşmadan tahmin eder', async () => {
    const { box } = await menu({ ...overview, me: { used: 5, limit: 30 } });
    expect(await box.findByText(/Tahmini konuşma sayısı 5 .*Hazır sorular ücretsizdir\./)).toBeVisible();
  });

  it('kişisel anahtarda paket tahmini yerine sağlayıcı hesabını yazar', async () => {
    const { api, box } = await menu(personal);
    expect(await box.findByText(OWN)).toBeVisible();
    expect(box.queryByText(/Tahmini konuşma/)).toBeNull();
    expect(api.find('GET', '/ai/conversations')).toEqual([]);
  });

  it('kredili bütün işler kapalıysa kişisel anahtarda da ücret değil kapalı yazar', async () => {
    const none = { ...overview.features, freeText: false, document: false, invoiceRead: false };
    const { box } = await menu({ ...personal, features: none });
    expect(await box.findByText(CLOSED)).toBeVisible();
    expect(box.queryByText(OWN)).toBeNull();
  });

  it('yalnız belge okuma açıkken kişisel anahtarın ücretini yazar', async () => {
    const { box } = await menu({ ...personal, features: { ...overview.features, freeText: false, invoiceRead: false } });
    expect(await box.findByText(OWN)).toBeVisible();
    expect(box.queryByText(CLOSED)).toBeNull();
  });

  it('yalnız serbest soru yetkisi dönen eski yanıtta tahmini korur', async () => {
    const { box } = await menu({ ...overview, features: { freeText: true } });
    expect(await box.findByText(/Tahmini konuşma sayısı 19 /)).toBeVisible();
  });

  it('kapalı asistanda hak bilgisi göstermez', async () => {
    const { api, box, settled } = await menu({ ...overview, features: { ...overview.features, assistant: false } });
    await settled();
    await waitFor(() => expect(box.queryByRole('alert')).toBeNull());
    expect(api.find('GET', '/ai/conversations')).toEqual([]);
  });

  it('salt okunur destek oturumunda kullanım bilgisini istemez', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    const { api, box } = await menu(overview);
    expect(box.queryByRole('alert')).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith('/ai'))).toEqual([]);
  });
});
