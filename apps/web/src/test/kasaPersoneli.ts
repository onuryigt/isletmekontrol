/**
 * E-postası olmayan kasa personeli testlerinin ortak verisi. Yanıtlar gerçek
 * sunucudan (#198, 87684d98) alındı; yalnız hesap, işletme, şube, rol ve kişi
 * kimlikleri `fakeApi.ts` ve `personnelFixtures.ts` içindekilerle değiştirildi.
 */
import type { Member, MyAccess, PersonCard } from '../api/types';
import { ownerAccess, reply, signedInRoutes, type Route } from './fakeApi';
import answers from './kasaPersoneli.json';
import { ID } from './personnelFixtures';

type Key = keyof typeof answers;
/** Her çağrıda yeni kopya: bir test ötekinin verisini değiştiremez. */
export const answer = <T = unknown>(key: Key): T => structuredClone(answers[key].body) as T;
export const refusal = (key: Key) => reply(answers[key].status, answer(key));

export const TILL_ID = ID;
export const TILL_NAME = 'Ali Demir';
export const tillMembers = () => answer<Member[]>('members');
export const tillCard = () => answer<PersonCard>('card');

export function posAccess(over: Partial<MyAccess> = {}): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { ...a.modules, POS: true }, ...over } as MyAccess;
}

export function peopleRoutes(access: MyAccess = posAccess(), over: Record<string, Route> = {}): Record<string, Route> {
  const profile = answer('monthProfile');
  return {
    ...signedInRoutes(access),
    'GET /members': tillMembers(),
    'GET /personnel/people': answer('people'),
    [`GET /personnel/people/${ID}`]: tillCard(),
    [`GET /personnel/people/${ID}/overview`]: answer('personOverview'),
    [`GET /members/${ID}/profile`]: profile,
    [`GET /members/${ID}/permission-overrides`]: answer('overrides'),
    [`GET /pos/staff/${ID}/pin-status`]: answer('pinStatus'),
    'GET /account/ownership-transfer/options': answer('ownershipOptions'),
    'GET /personnel/change-requests': { changes: [] },
    'GET /payroll/rates': [],
    ...over,
  };
}

/** Ekranda ve erişilebilir adlarda ham boş değer kalmamalı. */
export function expectNoRawEmpty(root: HTMLElement = document.body) {
  const names = [...root.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) ?? ''));
  for (const text of [root.textContent ?? '', ...names]) expect(text).not.toMatch(/\b(null|undefined|NaN)\b|\[object/);
}
