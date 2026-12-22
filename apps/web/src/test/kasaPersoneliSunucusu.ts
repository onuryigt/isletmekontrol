/**
 * Kasa personeli uçlarının sahte sunucusu: GET /members/till/options,
 * POST /members/till, PUT /pos/staff/:id/pin, ayrılış denetimi ve ayrılış.
 * Bütün yanıtlar gerçek sunucudan (#198, 87684d98) alındı; burada yalnız gönderilen
 * ad, rol, şube ve kimlik yerine konur. Denetim sırası sunucudakiyle aynı:
 * şube, yinelenen kimlik, rol, kontenjan, PIN.
 */
import type { Member, MyAccess } from '../api/types';
import { reply, type FakeRequest, type Route } from './fakeApi';
import { answer as people, peopleRoutes, posAccess, TILL_ID } from './kasaPersoneli';
import answers from './kasaPersoneliEkleme.json';

type Key = keyof typeof answers;
export const answer = <T = unknown>(key: Key): T => structuredClone(answers[key].body) as T;
export const refusal = (key: Key) => reply(answers[key].status, answer(key));

export interface TillRole { id: string; name: string; description: string | null; allowed: boolean; blockedReason: string | null; blockedPermissions: { permission: string; scope: string; label: string }[] }
export interface TillBranch { id: string; name: string; businessId: string; businessName: string; activeTillStaff: number; limit: number }
export interface TillOptions { roles: TillRole[]; branches: TillBranch[] }
export interface CreateBody { id: string; fullName: string; roleId: string; branchIds: string[]; pin?: string; hiredOn?: string; shiftEnabled?: boolean }
interface Created { member: Member; pin: string | null; replayed: boolean }

export const GENERATED_PIN = (answers.created.body as Created).pin!;
export const RENEWED_PIN = (answers.pinGenerated.body as { pin: string }).pin;
/** Bu PIN şubede başkasındadır. */
export const TAKEN_PIN = '5829';
export const MERKEZ = '33333333-3333-4333-8333-333333333333';
export const KADIKOY = '66666666-6666-4666-8666-666666666666';
export const DOLU = '88888888-8888-4888-8888-888888888888';

/** Yanıtın yolda kaybolması: sunucu kaydetmiştir, tarayıcı hiçbir şey alamaz. */
export function lostAnswer(): never {
  throw new TypeError('Failed to fetch');
}

export interface TillServerOptions {
  access?: MyAccess;
  options?: (o: TillOptions) => void;
  /** Kayıttan sonra, yanıttan önce (n: kaçıncı istek, 1'den başlar). */
  afterSave?: (n: number, body: CreateBody) => unknown;
  /** Kayıttan önce; değer dönerse kayıt yapılmaz ve bu yanıt gider. */
  beforeSave?: (n: number, body: CreateBody) => unknown;
  routes?: Record<string, Route>;
}

export function tillServer(o: TillServerOptions = {}) {
  const access = o.access ?? posAccess();
  const options = answer<TillOptions>('options');
  o.options?.(options);
  const members = people<Member[]>('members');
  const saved = new Map<string, Created>();
  let tries = 0;

  function save(body: CreateBody) {
    if (!body.branchIds.every((id) => options.branches.some((b) => b.id === id))) return refusal('branchInvalid');
    const before = saved.get(body.id)?.member;
    if (before) {
      const same = before.user.fullName === body.fullName && before.role.id === body.roleId && before.units.length === body.branchIds.length && body.branchIds.every((id) => before.units.some((u) => u.branchId === id));
      return same ? reply(201, { member: before, pin: null, replayed: true }) : refusal('idUsed');
    }
    const role = options.roles.find((r) => r.id === body.roleId);
    if (!role?.allowed) return refusal('roleNotAllowed');
    if (options.branches.some((b) => body.branchIds.includes(b.id) && b.activeTillStaff >= b.limit)) return refusal('branchFull');
    if (body.pin === '1234') return refusal('pinWeak');
    if (body.pin === TAKEN_PIN) return refusal('pinTaken');
    const created = answer<Created>(body.pin ? 'createdManual' : 'created');
    Object.assign(created.member, {
      id: body.id,
      user: { ...created.member.user, id: `u-${body.id}`, fullName: body.fullName },
      role: { ...created.member.role, id: role.id, name: role.name },
      units: body.branchIds.map((branchId) => ({ businessId: null, branchId })),
      hiredOn: body.hiredOn ?? null,
      shiftEnabled: body.shiftEnabled ?? true,
    });
    saved.set(body.id, created);
    members.push(created.member);
    for (const b of options.branches) if (body.branchIds.includes(b.id)) b.activeTillStaff += 1;
    return reply(201, created);
  }

  const routes = peopleRoutes(access, {
    'GET /members': () => structuredClone(members),
    'GET /members/till/options': () => structuredClone(options),
    'POST /members/till': async ({ body }: FakeRequest) => {
      tries += 1;
      const n = tries;
      const early = await o.beforeSave?.(n, body);
      if (early !== undefined) return early;
      const out = save(body);
      const late = await o.afterSave?.(n, body);
      return late === undefined ? out : late;
    },
    [`PUT /pos/staff/${TILL_ID}/pin`]: ({ body }: FakeRequest) => (body.generate && body.pin ? refusal('pinNoInput') : body.generate ? answer('pinGenerated') : body.pin === TAKEN_PIN ? refusal('pinTaken') : body.pin ? { ok: true, pin: null } : refusal('pinNoInput')),
    [`GET /personnel/people/${TILL_ID}/departure-check`]: answer('departureOpenWork'),
    [`POST /personnel/people/${TILL_ID}/departure`]: answer('departed'),
    [`POST /personnel/people/${TILL_ID}/rehire`]: answer('rehired'),
    ...o.routes,
  });
  return { routes, saved, members, options };
}
