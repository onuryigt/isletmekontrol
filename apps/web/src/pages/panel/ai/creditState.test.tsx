import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const settings = {
  modelOrder: [], taskModelOrder: {}, assistantEnabled: true, freeTextEnabled: true, documentEnabled: true, shiftExplainEnabled: true,
  invoiceReadEnabled: true, connectionsEnabled: true, perUserMonthlyLimit: null, warnPercent: 20, warnedPeriod: null,
};
const overview = (over: object) => ({
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: true,
  features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true },
  models: [], balance: { period: '2027-01', balance: 0, monthly: { granted: 500, used: 500, remaining: 0 }, extra: 0, low: false, exhausted: true },
  monthlyCredits: 500, me: { used: 0, limit: null }, presets: [], categories: [], retentionDays: 90, settings, ratings: null, ...over,
});
const open = (tab: string, over: object) => {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.AI_MANAGE = 'ACCOUNT';
  access.modules = { ...access.modules, AI: true };
  return renderApp(`/panel/yapay-zeka?sekme=${tab}`, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /ai': overview(over) } });
};
const NOTE = 'Asistanda şu an kredi düşülmüyor.';

describe('kredinin düşülmediği durum', () => {
  it('kendi anahtarıyla: kredi sekmesi nedeni yazar, biten kredi sorun gibi gösterilmez', async () => {
    open('kredi', { ownKey: { provider: 'claude', label: 'Claude', model: 'm', status: 'OK' } });
    expect((await screen.findByText(NOTE, { selector: 'strong' })).closest('[role="alert"]')).toHaveTextContent('kendi Claude anahtarınızla çalışır');
    expect(screen.getByText('Şu an düşülmüyor')).toBeInTheDocument();
    expect(screen.queryByText('Bu ayın kredisi bitti')).toBeNull();
  });

  it('sağlayıcı yokken ayarlarda da yazar', async () => {
    open('ayarlar', { providerAvailable: false });
    expect((await screen.findByText(NOTE, { selector: 'strong' })).closest('[role="alert"]')).toHaveTextContent('sağlayıcısı henüz bağlı değil');
  });

  it('kredi işliyorsa not çıkmaz, biten kredi yazılır', async () => {
    open('kredi', {});
    expect(await screen.findByText('Bu ayın kredisi bitti')).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
