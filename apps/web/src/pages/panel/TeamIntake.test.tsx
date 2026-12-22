import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { Role } from '../../api/types';
import { SessionProvider } from '../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, fakeApi, ownerAccess, reply, signedInRoutes, STAFF_ROLE, type FakeRequest } from '../../test/fakeApi';
import { TeamIntake } from './TeamIntake';
import { draftProblem, isTeamRole, parseTeam, TEAM_LIMIT } from './teamDraft';

const staff: Role = {
  id: STAFF_ROLE, name: 'Personel', isOwner: false, templateKey: 'STAFF', description: null,
  permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }],
};
const server: Role = { ...staff, id: 'server', templateKey: null, name: 'Garson' };
const owner: Role = { ...staff, id: 'owner', templateKey: 'OWNER', name: 'Sahip', isOwner: true };
const manager: Role = { ...staff, id: 'manager', templateKey: null, name: 'Kasiyer', permissions: [{ permission: 'MEMBER_MANAGE', scope: 'ACCOUNT' }] };
const roles = [owner, manager, server, staff];

function open(routes: Record<string, unknown> = {}, onSendingChange?: (sending: boolean) => void) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const api = fakeApi({
    ...signedInRoutes(ownerAccess()),
    'GET /roles': roles,
    'GET /onboarding': { emailVerified: true, branch: { id: BRANCH_ID, name: 'Kıyı' } },
    ...routes,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const result = render(
    <QueryClientProvider client={client}>
      <SessionProvider fetchImpl={api.fetchImpl}><TeamIntake onSendingChange={onSendingChange} /></SessionProvider>
    </QueryClientProvider>,
  );
  return { ...result, api };
}

async function preview(text: string) {
  fireEvent.change(await screen.findByLabelText('Çalışan listesi'), { target: { value: text } });
  await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
}

describe('personel taslağı', () => {
  it('Türkçe cümle, satır ve tablodan isim ve görevleri çıkarır, eksik e-postayı uydurmaz', () => {
    expect(parseTeam('Ali garson Ali+1@ornek.com ve Ece kasiyer.\nAyça Yıldız;Garson;ayca@ornek.com', roles)).toEqual([
      { id: 0, label: 'Ali garson', email: 'ali+1@ornek.com', roleId: server.id },
      { id: 1, label: 'Ece kasiyer', email: '', roleId: staff.id },
      { id: 2, label: 'Ayça Yıldız Garson', email: 'ayca@ornek.com', roleId: server.id },
    ]);
  });

  it('sahip, özel yönetici ve yetkisi genişletilen personel şablonlarını toplu davete almaz', () => {
    expect(roles.filter(isTeamRole)).toEqual([server, staff]);
    expect(isTeamRole({ ...staff, permissions: manager.permissions })).toBe(false);
    expect(isTeamRole({ ...staff, permissions: [{ permission: 'POS_SELL', scope: 'ACCOUNT' }] })).toBe(false);
    expect(parseTeam('Ece müdür ece@ornek.com', roles)[0].roleId).toBe('');
    expect(parseTeam('Ali garson', [manager, owner])[0].roleId).toBe('');
    expect(parseTeam('ali@ornek.com ece@ornek.com', roles).map((row) => row.roleId)).toEqual(['', '']);
  });

  it('yinelenen, bekleyen ve hatalı kayıtları ayırır, uzun listeyi sessizce kesmez', () => {
    const rows = parseTeam('Ali@ornek.com, ALI@ornek.com, Ece, Veli <veli@ornek.com>', roles);
    expect(rows.map((row) => draftProblem(row, rows, new Set(['veli@ornek.com'])))).toEqual(['duplicate', 'duplicate', 'invalid', 'existing']);
    expect(parseTeam('Ali\n'.repeat(TEAM_LIMIT + 5), roles).length).toBeGreaterThan(TEAM_LIMIT);
    const typo = parseTeam('Ali ali@ornek.com@yanlis.com', roles);
    expect(draftProblem(typo[0], typo, new Set())).toBe('invalid');
    expect(parseTeam('Garsonumuz Ali ali@ornek.com', roles)[0].roleId).toBe(server.id);
  });
});

describe('kurulumda toplu davet', () => {
  it('onay ve son tıklamadan önce yazmaz, düzeltmede onayı sıfırlar, yalnız hatalı satırı tekrar gönderir', async () => {
    let attempt = 0;
    const { api } = open({
      'POST /invitations': ({ body }: FakeRequest) => ++attempt === 2
        ? reply(400, { message: 'Adres kontrolü gerekli.' })
        : { id: String(attempt), email: body.email, token: 'gizli', emailed: attempt === 1 },
    });
    await preview('Ali garson ali@ornek.com ve Ece kasiyer');
    const confirm = screen.getByRole('checkbox', { name: /Kıyı şubesi/ });
    expect(confirm).toBeDisabled();
    const email = screen.getAllByLabelText('E-posta')[1];
    fireEvent.change(email, { target: { value: 'ece@ornek.com' } });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    fireEvent.change(email, { target: { value: 'ece2@ornek.com' } });
    expect(confirm).not.toBeChecked();
    expect(screen.getByRole('button', { name: '2 daveti gönder' })).toBeDisabled();
    await userEvent.click(confirm);
    expect(api.calls.some((c) => c.method !== 'GET')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: '2 daveti gönder' }));
    expect(await screen.findByText('Adres kontrolü gerekli.')).toBeInTheDocument();
    expect(api.find('POST', '/invitations').map((c) => c.body)).toEqual([
      { email: 'ali@ornek.com', roleId: server.id, units: [{ branchId: BRANCH_ID }], onboardingStaffOnly: true },
      { email: 'ece2@ornek.com', roleId: staff.id, units: [{ branchId: BRANCH_ID }], onboardingStaffOnly: true },
    ]);
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await userEvent.click(screen.getByRole('button', { name: '1 daveti gönder' }));
    expect(await screen.findByText(/Bağlantıyı kendiniz iletin/)).toBeInTheDocument();
    expect(api.find('POST', '/invitations').map((c) => c.body.email)).toEqual(['ali@ornek.com', 'ece2@ornek.com', 'ece2@ornek.com']);
    expect(screen.queryByText(/gizli/)).not.toBeInTheDocument();
    expect(api.find('GET', '/onboarding').length).toBeGreaterThan(1);
  });

  it('mevcut üyeyi ve aktif daveti ikinci kez davet etmez', async () => {
    const { api } = open({
      'GET /members': [{ user: { email: 'ali@ornek.com' } }],
      'GET /invitations': [{ email: 'ece@ornek.com' }],
    });
    await preview('ali@ornek.com, ece@ornek.com');
    await waitFor(() => expect(screen.getAllByText('Bu adres zaten üye veya davetli.')).toHaveLength(2));
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(api.find('POST', '/invitations')).toHaveLength(0);
  });

  it('süresi dolan davet kişiyi engellemez, süren davet engeller', async () => {
    const { api } = open({
      'GET /invitations': [{ email: 'ali@ornek.com', expired: true }, { email: 'ece@ornek.com', expired: false }],
      'POST /invitations': ({ body }: FakeRequest) => ({ id: 'yeni', email: body.email, token: 'tkn', emailed: true }),
    });
    await preview('Ali garson ali@ornek.com ve Ece kasiyer ece@ornek.com');
    const [ali, ece] = screen.getAllByLabelText('E-posta');
    await waitFor(() => expect(ece).toHaveAccessibleDescription('Bu adres zaten üye veya davetli.'));
    expect(ali).toBeValid();
    expect(ali).not.toHaveAccessibleDescription();
    const confirm = screen.getByRole('checkbox');
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getAllByRole('button', { name: 'Kaldır' })[1]);
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await userEvent.click(screen.getByRole('button', { name: '1 daveti gönder' }));
    expect(await screen.findByText('Davet e-posta gönderimi için hazırlandı.')).toBeInTheDocument();
    expect(api.find('POST', '/invitations').map((c) => c.body.email)).toEqual(['ali@ornek.com']);
  });

  it('şube atanmamışsa veya e-posta doğrulanmamışsa davet adımı açılmaz', async () => {
    const { api } = open({ 'GET /onboarding': { emailVerified: false, branch: null } });
    await waitFor(() => expect(api.find('GET', '/onboarding')).toHaveLength(1));
    expect(screen.queryByLabelText('Çalışan listesi')).not.toBeInTheDocument();
  });
  it('onaylı liste işlenirken ekran kapanırsa sıradaki daveti başlatmaz', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const { api, unmount } = open({
      'POST /invitations': async ({ body }: FakeRequest) => {
        await gate;
        return { id: 'ilk', email: body.email, token: 'tkn', emailed: true };
      },
    });
    await preview('Ali ali@ornek.com ve Ece ece@ornek.com');
    const confirm = screen.getByRole('checkbox');
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await userEvent.click(screen.getByRole('button', { name: '2 daveti gönder' }));
    expect(api.find('POST', '/invitations')).toHaveLength(1);
    unmount();
    await act(async () => { finish(); await gate; });
    expect(api.find('POST', '/invitations')).toHaveLength(1);
  });

  it('gönderim sürerken liste ekrandan kalkarsa üstteki kurulumun kilidini açar', async () => {
    const sending = vi.fn();
    const { unmount } = open({ 'POST /invitations': () => new Promise(() => undefined) }, sending);
    await preview('Ali ali@ornek.com');
    const confirm = screen.getByRole('checkbox');
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await userEvent.click(screen.getByRole('button', { name: '1 daveti gönder' }));
    expect(sending.mock.calls).toEqual([[true]]);
    unmount();
    expect(sending.mock.calls).toEqual([[true], [false]]);
  });

  it('mevcut davetler denetlenemiyorsa gönderimi kapatır', async () => {
    const { api } = open({ 'GET /invitations': reply(503, { message: 'Davetler denetlenemedi.' }) });
    await preview('Ali ali@ornek.com');
    expect(await screen.findByText('Davetler denetlenemedi.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(api.find('POST', '/invitations')).toHaveLength(0);
  });

});
