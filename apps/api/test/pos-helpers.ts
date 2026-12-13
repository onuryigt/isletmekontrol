/** POS-1 e2e testlerinin ortak kurulumu: hesap, modüller, terminal, PIN ve personel. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { as, SignedUp, uniqueEmail } from './helpers';

export interface Person {
  token: string;
  membershipId: string;
  name: string;
}

export function posKit(app: () => INestApplication, owner: () => SignedUp) {
  const server = () => app().getHttpServer();
  const api = (p: { token: string }, account: SignedUp = owner()) => as(app(), p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string, account: SignedUp = owner()): Promise<Person> {
    const roles = await api(account, account).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(account, account).post('/invitations').send({ email: uniqueEmail('pos'), roleId, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, name };
  }

  /** Terminal ekler ve kodla eşler. */
  async function pairedTerminal(account: SignedUp, branchId: string, name = 'Kasa 1') {
    const created = await api(account, account).post('/pos/terminals').send({ branchId, name }).expect(201);
    const paired = await request(server()).post('/pos/terminal/pair').send({ code: created.body.pairingCode }).expect(200);
    return { id: created.body.terminal.id as string, deviceToken: paired.body.deviceToken as string };
  }

  /** Terminal istemcisi: cihaz anahtarı ve (varsa) personel oturumu. */
  function terminal(deviceToken: string, session?: string) {
    const wrap = (r: request.Test) => {
      r.set('Authorization', `Bearer ${deviceToken}`);
      if (session) r.set('X-Pos-Session', session);
      return r;
    };
    return {
      get: (url: string) => wrap(request(server()).get(url)),
      post: (url: string) => wrap(request(server()).post(url)),
      put: (url: string) => wrap(request(server()).put(url)),
    };
  }

  async function login(deviceToken: string, membershipId: string, pin: string) {
    const res = await terminal(deviceToken).post('/pos/session').send({ membershipId, pin }).expect(200);
    return res.body.sessionToken as string;
  }

  /** Adisyona komut gönderir; sürüm verilmezse güncel sürüm kullanılır. */
  async function cmd(t: ReturnType<typeof terminal>, ticket: { id: string; version: number }, body: Record<string, unknown>, status = 200) {
    const res = await t.post(`/pos/tickets/${ticket.id}/commands`).send({ clientOpId: randomUUID(), version: ticket.version, ...body });
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  }

  return { api, invite, pairedTerminal, terminal, login, cmd };
}
