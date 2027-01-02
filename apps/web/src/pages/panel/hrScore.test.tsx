import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { HrMetric, HrScoreReport, HrScoreRow, HrScoreSettings } from '../../api/phase54';
import { fmtScore, hrPeriod, scoreTone } from '../../lib/phase54';
import { gate, ACCOUNT_ID, business, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { factText } from './HrScorePage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const P1 = '77777777-7777-4777-8777-777777777771';
const P2 = '77777777-7777-4777-8777-777777777772';

const labels: Record<HrMetric, string> = {
  punctuality: 'Dakiklik',
  attendance: 'Devamlılık',
  breaks: 'Mola',
  tasks: 'Görev',
  taskRating: 'Görev puanı',
  inspection: 'Denetim',
  records: 'Kayıtlar',
};
const weights: Record<HrMetric, number> = { punctuality: 25, attendance: 25, breaks: 10, tasks: 15, taskRating: 10, inspection: 10, records: 5 };

function row(id: string, name: string, score: number | null, over: Partial<HrScoreRow['facts']> = {}): HrScoreRow {
  return {
    membershipId: id,
    personName: name,
    score,
    metrics: { punctuality: score, attendance: 5, breaks: null, tasks: 4, taskRating: null, inspection: null, records: 5 },
    facts: { shifts: 10, onTime: 8, late: 2, absent: 0, onLeave: 0, breaks: 0, overrunBreaks: 0, tasksDue: 0, tasksOnTime: 0, ratings: 0, warnings: 0, reprimands: 0, commendations: 0, ...over },
  };
}

function report(over: Partial<HrScoreReport> = {}): HrScoreReport {
  return {
    from: '2026-11-01',
    to: '2026-11-30',
    timeZone: 'Europe/Istanbul',
    business: { id: business.id, name: business.name, timezone: 'Europe/Istanbul' },
    branches: [],
    settings: { weights, graceMinutes: 5, staffCanSee: false },
    metricLabels: labels,
    rows: [row(P2, 'Zeynep Kaya', 3.24), row(P1, 'Mehmet Demir', 4.56)],
    best: { membershipId: P1, personName: 'Mehmet Demir', score: 4.56 },
    bestMinShifts: 3,
    ...over,
  };
}

function settings(over: Partial<HrScoreSettings> = {}): HrScoreSettings {
  return { businessId: business.id, weights, graceMinutes: 5, staffCanSee: false, updatedAt: null, updatedByName: null, defaults: weights, metricLabels: labels, canEdit: true, ...over };
}

describe('İK karnesi', () => {
  it('yardımcılar: puan yazımı, renk ve dönem', () => {
    expect(fmtScore(4.56)).toBe('4,6');
    expect(fmtScore(null)).toBe('-');
    expect([scoreTone(4.2), scoreTone(3.1), scoreTone(1), scoreTone(null)]).toEqual(['success', 'warning', 'error', 'default']);
    expect(hrPeriod('lastMonth', new Date(2026, 0, 15))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(hrPeriod('thisMonth', new Date(2026, 11, 13))).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(hrPeriod('last30', new Date(2026, 11, 13))).toEqual({ from: '2026-11-14', to: '2026-12-13' });
    expect(factText(row(P1, 'x', 4, { onLeave: 1, warnings: 1 }))).toBe('10 vardiya: 8 zamanında, 2 geç, 0 gelmedi · 1 gün izinli · 1 uyarı, 0 kınama, 0 teşekkür');
  });

  it('kişileri puana göre sıralar, dönemin en iyisini gösterir ve dışa aktarır', async () => {
    const { api } = renderApp('/panel/ik-karnesi?donem=custom&baslangic=2026-11-01&bitis=2026-11-30', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /hr-score': (r: { query: URLSearchParams }) => (r.query.get('format') ? 'xlsx' : report()) },
    });
    const table = await screen.findByRole('table', { name: 'İK karnesi' });
    const names = within(table).getAllByRole('link').map((a) => a.textContent);
    expect(names).toEqual(['Mehmet Demir', 'Zeynep Kaya']);
    expect(within(table).getByRole('link', { name: 'Mehmet Demir' })).toHaveAttribute('href', `/panel/kisiler/${P1}?sekme=ik-karnesi`);
    expect(screen.getByRole('region', { name: 'Dönemin en iyisi' })).toHaveTextContent('Mehmet Demir · 4,6');
    const q = api.find('GET', '/hr-score')[0].query;
    expect([q.get('businessId'), q.get('from'), q.get('to')]).toEqual([business.id, '2026-11-01', '2026-11-30']);

    await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.find('GET', '/hr-score').some((c) => c.query.get('format') === 'xlsx')).toBe(true));
  });

  it('en az vardiya şartını kimse sağlamıyorsa söyler', async () => {
    renderApp('/panel/ik-karnesi', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /hr-score': report({ best: null }) } });
    expect(await screen.findByText('En az 3 vardiyası olan kimse yok.')).toBeInTheDocument();
  });

  it('ağırlıkları doğrular ve kaydeder; kayıt sürerken pencere kapanmaz', async () => {
    const held = gate(settings());
    const { api } = renderApp('/panel/ik-karnesi?ayarlar=1', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /hr-score': report(), 'GET /hr-score/settings': settings(), 'PUT /hr-score/settings': held.route },
    });
    const dialog = await screen.findByRole('dialog', { name: 'İK karnesi ayarları' });
    const punctuality = await within(dialog).findByLabelText('Dakiklik');
    await userEvent.clear(punctuality);
    await userEvent.type(punctuality, '150');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Ağırlıklar 0 ile 100 arasında tam sayı olmalı.')).toBeInTheDocument();
    expect(api.find('PUT', '/hr-score/settings')).toHaveLength(0);

    await userEvent.clear(punctuality);
    await userEvent.type(punctuality, '40');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Çalışanlar kendi karnesini görsün' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/hr-score/settings')).toHaveLength(1));
    expect(api.find('PUT', '/hr-score/settings')[0].body).toEqual({ businessId: business.id, weights: { ...weights, punctuality: 40 }, graceMinutes: 5, staffCanSee: true });
    expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await new Promise((r) => setTimeout(r, 400));
    expect(dialog).toBeInTheDocument();
    held.open();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('çalışan kendi karnesini görür; işletme kapattıysa bunu söyler', async () => {
    const mine = report({ rows: [row(P1, 'Mehmet Demir', 4.2)], best: null });
    const { unmount } = renderApp('/m/karnem', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /hr-score/me': mine } });
    expect(await screen.findByText('Genel puanım')).toBeInTheDocument();
    expect(screen.getByText('4,2', { selector: '.MuiChip-label' })).toBeInTheDocument();
    unmount();

    renderApp('/m/karnem', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /hr-score/me': reply(403, { message: 'Kapalı.' }) } });
    expect(await screen.findByText('İşletmeniz çalışanların kendi karnesini görmesini açmamış.')).toBeInTheDocument();
  });
});
