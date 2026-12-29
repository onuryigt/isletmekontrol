import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const CHAT = 'cccccccc-0000-4000-8000-000000000001';
const preset = (key: string, question: string) => ({ key, question, category: 'SALES', categoryLabel: 'Satış', featured: false });
const msg = (id: string, role: string, content: string) => ({ id, role, content, sources: [], table: null, suggestions: null, intent: null, model: null, credits: 0, attachmentName: null, createdAt: '2026-12-28T07:00:00.000Z', questionId: role === 'ASSISTANT' ? 'q1' : null });
const run = { id: 'r1', requestId: 'x', conversationId: CHAT, questionId: 'q1', status: 'READY', step: null, reading: null, errorCode: null, error: null, credits: 0, attempts: 1, totalCredits: 0, createdAt: '2026-12-28T07:00:00.000Z', startedAt: null, finishedAt: null, question: msg('q1', 'USER', 'Menüde ne düşük?'), answer: msg('a1', 'ASSISTANT', 'Tost az satıyor.') };
function start(path: string, use = true, presets = [preset('revenue_today', 'Ciro?'), preset('weekly_deviations', 'Bu hafta ne saptı?'), preset('menu_suggestions', 'Menüde ne düşük?')], extra: object = {}) {
  const access = ownerAccess();
  if (use) access.permissions.AI_USE = 'ACCOUNT';
  else delete access.permissions.AI_USE;
  return renderApp(path, {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      'GET /ai': {
        greeting: 'Günaydın', driver: 'none', providerAvailable: false, canManage: false, features: { assistant: true, freeText: false, document: false, invoiceRead: false, shiftExplain: false, connections: false }, models: [],
        balance: { period: '2026-12', balance: 0, monthly: { granted: 0, used: 0, remaining: 0 }, extra: 0, low: false, exhausted: false }, monthlyCredits: 0, me: { used: 0, limit: null }, retentionDays: 90, settings: null, presets, categories: [], backgroundAnswers: { pollSeconds: 0.02 }, ...extra,
      },
      'GET /ai/unread-count': { unread: 0 }, 'GET /ai/conversations': { retentionDays: 90, topics: [], archivedCount: 0, unread: 0, items: [] },
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: null, messages: [run.question, run.answer], run: null },
      'POST /ai/runs': reply(202, run), 'GET /ai/runs/r1': run,
    },
  });
}

describe('Ana sayfada asistan önerileri', () => {
  it('menü önerisi önce gelir; dokununca soru bir kez ve kredisiz sorulur, yanıt açılır', async () => {
    const { api } = start('/panel');
    const card = await screen.findByRole('region', { name: 'Asistandan öneriler' });
    const links = [...card.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['Menüde ne düşük?', 'Bu hafta ne saptı?']);
    await userEvent.click(links[0]);
    expect(await screen.findByText('Tost az satıyor.')).toBeVisible();
    expect(api.find('POST', '/ai/runs')).toHaveLength(1);
    expect(api.find('POST', '/ai/runs')[0].body).toMatchObject({ tool: 'menu_suggestions', text: 'Menüde ne düşük?' });
  });

  it('birden çok şubeyi gören kişiyi genel merkez metni karşılar; tek şubede çıkmaz', async () => {
    const many = start('/panel/yapay-zeka', true, undefined, { manyBranches: true });
    expect(await screen.findByText(/^Genel merkez/)).toBeVisible();
    expect(screen.getByText('Şubelerinizi birlikte sorabilir ya da karşılaştırabilirsiniz. Hazır sorular kredi harcamaz.')).toBeVisible();
    many.unmount();
    start('/panel/yapay-zeka');
    await screen.findByText(/^Günaydın/);
    expect(screen.queryByText(/^Genel merkez/)).toBeNull();
  });

  it('uzun soru 8000 karaktere kadar yazılır', async () => {
    start('/panel/yapay-zeka', true, undefined, { providerAvailable: true, features: { assistant: true, freeText: true, document: false, invoiceRead: false, shiftExplain: false, connections: false } });
    const box = await screen.findByLabelText('Sorunuzu yazın');
    fireEvent.change(box, { target: { value: 'a'.repeat(9000) } });
    expect((box as HTMLTextAreaElement).value).toHaveLength(8000);
  });

  it('yetkisi olmayana kart çıkmaz; bilinmeyen soru adresten sorulmaz', async () => {
    const a = start('/panel', false);
    await screen.findByText(/^Merhaba/);
    expect(screen.queryByRole('region', { name: 'Asistandan öneriler' })).toBeNull();
    expect(a.api.find('GET', '/ai')).toHaveLength(0);
    a.unmount();
    const b = start('/panel/yapay-zeka?soru=olmayan');
    await waitFor(() => expect(b.api.find('GET', '/ai').length).toBeGreaterThan(0));
    await screen.findByLabelText('Sorunuzu yazın');
    expect(b.api.find('POST', '/ai/runs')).toHaveLength(0);
  });
});
