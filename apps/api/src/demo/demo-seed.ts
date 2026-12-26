/**
 * Dolu demo hesabı (test sitesi için).
 *
 * Gerçekçi bir kafe zinciri kurar: üç şube, on dokuz kişi, haftalık vardiya,
 * giriş-çıkış ve molalar, haftalarca satış (kasa bağlantısı üzerinden), Z
 * raporları, hedef, prim ve puan, gün sonu sayımları, görevler, izinler.
 * Panelin her ekranı dolu görünsün diye.
 *
 * Kayıtlar mümkün olduğunca uygulamanın kendi uçlarından yazılır (kurallar,
 * hesaplar, denetim kaydı gerçek akıştan geçer). Uçların yalnızca bugünü
 * kabul ettiği birkaç kayıt (sayım günü, görev tamamlama ve izin karar
 * zamanı) yazıldıktan sonra veritabanında geçmiş güne taşınır.
 *
 * Aynı hesap ikinci kez kurulmaz: varsa dokunulmaz; `reset` verilirse hesap
 * ve demo kişileri silinip baştan kurulur. Rastgelelik sabit tohumludur.
 */
import { PrismaService } from '../db/prisma.service';
import { seedDemoPersonnel } from './demo-personnel';
import { seedDemoTaskDepth } from './demo-tasks';
import { seedDemoStock } from './demo-stock';
import { seedDemoPos } from './demo-pos';
import { openOrnekModules, seedDemoOrnek } from './demo-ornek';
import {
  BRANCHES,
  BUSINESS_MANAGER,
  CATEGORIES,
  CUSTOM_POSITIONS,
  DEMO_BUSINESS,
  DEMO_DOMAIN,
  DEMO_OWNER_EMAIL,
  DEMO_OWNER_NAME,
  DEMO_OWNER_PHONE,
  DEMO_PASSWORD,
  DemoBranch,
  DemoPerson,
  HOUR_WEIGHTS,
  MENU,
  MenuItem,
  PAYMENT_LABELS,
  PEOPLE,
  TZ_OFFSET_MIN,
  WEEKDAY_FACTOR,
} from './demo-data';

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

export interface DemoSeedOptions {
  /** Uygulamanın dinlediği adres, ör. http://127.0.0.1:41234 */
  baseUrl: string;
  db: PrismaService;
  now?: Date;
  /** Geriye dönük gün sayısı (bugün hariç). */
  days?: number;
  /** Fiş sayısı çarpanı (testte küçük tutulur). */
  scale?: number;
  /** Var olan demo hesabını silip baştan kur. */
  reset?: boolean;
  /** Kişilerin parolaları; verilmezse belgelerdeki örnek parola (yalnız kapalı test sitesi). */
  passwords?: { owner: string; staff: string };
  log?: (line: string) => void;
}

export interface DemoSeedResult {
  created: boolean;
  email: string;
  password: string;
  accountId: string;
  counts: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

/** Sabit tohumlu rastgele sayı (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)],
    weighted: <T>(list: readonly T[], weight: (t: T) => number) => {
      const total = list.reduce((s, x) => s + weight(x), 0);
      let r = next() * total;
      for (const x of list) {
        r -= weight(x);
        if (r <= 0) return x;
      }
      return list[list.length - 1];
    },
  };
}
type Rng = ReturnType<typeof rng>;

/** Yerel (İstanbul) gün + dakika → UTC an. */
function localInstant(day: string, minute: number): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + (minute - TZ_OFFSET_MIN) * MIN_MS);
}

/** Vardiya bitse bile gecikmeli çıkış henüz gerçekleşmediyse kayıt açık kalır. */
function demoClockOut(endAt: Date, offsetMinutes: number, nowMs: number): Date | null {
  const outMs = endAt.getTime() + offsetMinutes * MIN_MS;
  return outMs <= nowMs ? new Date(outMs) : null;
}

/** UTC an → yerel gün (YYYY-AA-GG). */
function localDay(instant: Date): string {
  return new Date(instant.getTime() + TZ_OFFSET_MIN * MIN_MS).toISOString().slice(0, 10);
}

/**
 * Saatin gösterdiği gün. Kurulum gece yarısını aşınca `today` dün kalır; geçmiş günü
 * reddeden uçlara bu verilir.
 */
const clockDay = () => localDay(new Date());

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Yerel saatle ISO metin: kasanın göndereceği biçim. */
function isoLocal(instant: Date): string {
  const local = new Date(instant.getTime() + TZ_OFFSET_MIN * MIN_MS).toISOString().slice(0, 19);
  return `${local}+03:00`;
}

/** Pazartesi = 0 … Pazar = 6 */
function weekdayMon0(day: string): number {
  return (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function slug(name: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };
  return name
    .split('')
    .map((c) => map[c] ?? c)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.|\.$/g, '');
}

export function demoEmail(name: string) {
  return `${slug(name)}@${DEMO_DOMAIN}`;
}

class Api {
  requests = 0;
  constructor(private readonly base: string) {}

  async call<T = any>(
    method: string,
    path: string,
    opts: { token?: string; accountId?: string; body?: unknown; ok?: number[] } = {},
  ): Promise<{ status: number; body: T }> {
    this.requests += 1;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.accountId) headers['x-account-id'] = opts.accountId;
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    const ok = opts.ok ?? [];
    if (!res.ok && !ok.includes(res.status)) {
      const msg = typeof body === 'object' && body ? JSON.stringify(body.message ?? body) : String(body);
      throw new Error(`${method} ${path} → ${res.status}: ${msg}`);
    }
    return { status: res.status, body };
  }
}

/** Bir kişinin oturumu: hesap başlığı hep aynı. */
interface Session {
  token: string;
  accountId: string;
}

interface Member {
  person: DemoPerson | null;
  name: string;
  email: string;
  membershipId: string;
  userId: string;
  session: Session;
  branchId: string | null;
}

interface PlannedShift {
  member: Member;
  branchId: string;
  day: string;
  start: number;
  end: number;
}

interface DaySales {
  net: number;
  receipts: number;
  cash: number;
  card: number;
  /** Ürün koduna göre satılan adet. */
  qty: Map<string, number>;
}

interface SalesPlanInput {
  plan: PlannedShift[];
  r: Rng;
  scale: number;
  start: string;
  today: string;
  nowMs: number;
}

/**
 * Kasanın göndereceği fişler (şubeye göre) ve gün özetleri; hiçbir uç çağırmaz.
 *
 * Satış ekranının menüsü ve reçeteler satılmış ürünlerden kurulur. Fişler
 * rastgeledir ve bugünün henüz gelmemiş saatleri yazılmaz: az fişli kurulumda seyrek bir
 * ürün hiç satılmayabilir, hangisi olduğu da kurulum saatine göre değişir. Bu yüzden
 * satılmamış ürün kalırsa düne birer fiş eklenir.
 */
function planSales({ plan, r, scale, start, today, nowMs }: SalesPlanInput) {
  const sales = new Map<DemoBranch['key'], any[]>();
  const daySales = new Map<string, DaySales>(); // şube|gün
  const sold = new Set<string>(); // en az bir geçerli satışı olan ürün kodları
  const sellers = (branch: DemoBranch['key'], day: string, minute: number) =>
    plan.filter((s) => s.member.person?.branch === branch && s.day === day && s.start <= minute && minute < s.end && s.member.person.posCode);

  for (const b of BRANCHES) {
    const list: any[] = [];
    sales.set(b.key, list);
    let receiptNo = 1000;
    for (let day = start; day <= today; day = addDays(day, 1)) {
      const dayIndex = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS;
      const wdFactor = WEEKDAY_FACTOR[new Date(`${day}T00:00:00Z`).getUTCDay()];
      const trend = 1 + dayIndex * 0.003;
      const n = Math.max(3, Math.round(b.receipts * scale * wdFactor * trend * (0.9 + r.next() * 0.2)));
      const stat: DaySales = { net: 0, receipts: 0, cash: 0, card: 0, qty: new Map() };
      for (let i = 0; i < n; i++) {
        const hour = 8 + r.weighted(HOUR_WEIGHTS.map((_, h) => h), (h) => HOUR_WEIGHTS[h]);
        const minute = hour * 60 + r.int(0, 59);
        const soldAt = localInstant(day, minute);
        if (soldAt.getTime() > nowMs) continue;
        const menu = MENU.filter((m) => !m.hours || (hour >= m.hours[0] && hour < m.hours[1]));
        const lines = r.weighted([1, 2, 3, 4], (x) => [35, 35, 20, 10][x - 1]);
        const items: { m: MenuItem; q: number }[] = [];
        for (let k = 0; k < lines; k++) {
          const m = r.weighted(menu, (x) => x.weight);
          const found = items.find((x) => x.m.code === m.code);
          if (found) found.q += 1;
          else items.push({ m, q: r.chance(0.15) ? 2 : 1 });
        }
        const gross = items.reduce((s, x) => s + x.m.price * x.q, 0);
        const discount = r.chance(0.05) ? round2(gross * 0.1) : 0;
        const total = round2(gross - discount);
        const tax = round2(items.reduce((s, x) => s + (x.m.price * x.q * (gross ? total / gross : 1) * x.m.tax) / (100 + x.m.tax), 0));
        const cancelled = r.chance(0.006);
        const isReturn = !cancelled && r.chance(0.003);
        const sign = isReturn ? -1 : 1;
        const pay = r.weighted(['cash', 'card', 'meal'] as const, (x) => ({ cash: 28, card: 64, meal: 8 })[x]);
        const who = sellers(b.key, day, minute);
        const seller = who.length ? r.pick(who).member : null;
        receiptNo += 1;
        list.push({
          externalId: `${b.key}-${day}-${i}`,
          receiptNo: String(receiptNo),
          soldAt: isoLocal(soldAt),
          type: isReturn ? 'RETURN' : 'SALE',
          status: cancelled ? 'CANCELLED' : 'COMPLETED',
          total: sign * total,
          discountTotal: discount || undefined,
          taxTotal: tax,
          items: items.map((x) => ({
            name: x.m.name,
            code: x.m.code,
            category: x.m.category,
            quantity: sign * x.q,
            unitPrice: x.m.price,
            total: round2(sign * x.m.price * x.q * (gross ? total / gross : 1)),
            taxRate: x.m.tax,
            taxLabel: `%${x.m.tax}`,
          })),
          payments: [{ method: PAYMENT_LABELS[pay], amount: sign * total }],
          ...(seller ? { staff: { id: seller.person!.posCode, name: seller.name } } : {}),
          ...demoSaleDepth(i, hour, lines),
        });
        if (!cancelled) {
          stat.net += sign * total;
          stat.receipts += 1;
          if (pay === 'cash') stat.cash += sign * total;
          else stat.card += sign * total;
          if (!isReturn) for (const x of items) sold.add(x.m.code);
          for (const x of items) stat.qty.set(x.m.code, (stat.qty.get(x.m.code) ?? 0) + sign * x.q);
        }
      }
      if (b === BRANCHES[BRANCHES.length - 1] && day === addDays(today, -1)) {
        // Rastgele üreteci tüketmez; bütün ürünleri satılmış kurulumda hiçbir şey eklemez.
        for (const [k, m] of MENU.filter((x) => !sold.has(x.code)).entries()) {
          const minute = 12 * 60 + 30; // her ürünün satış saatine düşer
          const seller = sellers(b.key, day, minute)[0]?.member;
          receiptNo += 1;
          list.push({
            externalId: `${b.key}-${day}-${n + k}`,
            receiptNo: String(receiptNo),
            soldAt: isoLocal(localInstant(day, minute)),
            type: 'SALE',
            status: 'COMPLETED',
            total: m.price,
            taxTotal: round2((m.price * m.tax) / (100 + m.tax)),
            items: [{ name: m.name, code: m.code, category: m.category, quantity: 1, unitPrice: m.price, total: m.price, taxRate: m.tax, taxLabel: `%${m.tax}` }],
            payments: [{ method: PAYMENT_LABELS.card, amount: m.price }],
            ...(seller ? { staff: { id: seller.person!.posCode, name: seller.name } } : {}),
            ...demoSaleDepth(n + k, 12, 1),
          });
          sold.add(m.code);
          stat.net += m.price;
          stat.receipts += 1;
          stat.card += m.price;
          stat.qty.set(m.code, (stat.qty.get(m.code) ?? 0) + 1);
        }
      }
      daySales.set(`${b.key}|${day}`, stat);
    }
  }
  return { sales, daySales };
}

// ---------------------------------------------------------------------------
// Ana akış
// ---------------------------------------------------------------------------

export async function runDemoSeed(options: DemoSeedOptions): Promise<DemoSeedResult> {
  const log = options.log ?? (() => undefined);
  const api = new Api(options.baseUrl);
  const db = options.db;
  const now = options.now ?? new Date();
  const days = options.days ?? 28;
  const scale = options.scale ?? 1;
  const passwords = options.passwords ?? { owner: DEMO_PASSWORD, staff: DEMO_PASSWORD };
  const r = rng(20261213);
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => (counts[k] = (counts[k] ?? 0) + n);

  // ---- Var mı? ----------------------------------------------------------
  // Tamamlanan kurulum sonunda işlem kaydına `demo.seeded` yazar. Kayıt yoksa
  // önceki kurulum yarıda kalmıştır: yarım hesap silinip baştan kurulur.
  const state = await demoState(db);
  if (state.kind === 'complete' && !options.reset) {
    log('Demo hesabı zaten var; dokunulmadı. Baştan kurmak için --sifirla verin.');
    return { created: false, email: DEMO_OWNER_EMAIL, password: passwords.owner, accountId: state.accountId, counts };
  }
  if (state.kind === 'partial' && !options.reset) {
    log('Önceki demo kurulumu yarıda kalmış (bitti kaydı yok). Yarım hesap silinip baştan kuruluyor.');
  }
  if (state.kind !== 'none') await removeDemo(db, log);

  const today = localDay(now);
  const start = addDays(today, -days);
  const nowMs = now.getTime();

  // ---- Hesap ------------------------------------------------------------
  log('Hesap kuruluyor…');
  const first = BRANCHES[0];
  const signup = await api.call('POST', '/auth/signup', {
    body: {
      fullName: DEMO_OWNER_NAME,
      email: DEMO_OWNER_EMAIL,
      phone: DEMO_OWNER_PHONE,
      password: passwords.owner,
      businessName: DEMO_BUSINESS,
      branchName: first.name,
      acceptTerms: true,
      acceptPrivacyNotice: true,
    },
  });
  const accountId: string = signup.body.account.id;
  const businessId: string = signup.body.business.id;
  const ownerUserId: string = signup.body.user.id;
  const owner: Session = { token: signup.body.accessToken, accountId };
  const as = (s: Session) => ({ token: s.token, accountId: s.accountId });
  const call = <T = any>(s: Session, method: string, path: string, body?: unknown) =>
    api.call<T>(method, path, { ...as(s), body }).then((x) => x.body);

  // Demo hesabı: e-posta doğrulanmış, deneme süresi uzun (vitrin hesabı kilitlenmesin).
  await db.run({ userId: ownerUserId }, (tx) => tx.$executeRaw`UPDATE users SET email_verified_at = now() WHERE id = ${ownerUserId}::uuid`);
  await db.run({ accountId }, (tx) =>
    tx.$executeRaw`UPDATE accounts SET status = 'TRIAL', trial_denied_reason = NULL,
      trial_ends_at = ${new Date(nowMs + 60 * DAY_MS)}, created_at = ${new Date(Date.parse(`${start}T06:00:00Z`) - 60 * DAY_MS)}
      WHERE id = ${accountId}::uuid`,
  );

  // Modüller: satış, prim ve kasa bağlantısı açık.
  for (const key of ['SALES', 'BONUS', 'POS_HUB']) await call(owner, 'PUT', `/modules/${key}`, { enabled: true });

  // ---- Şubeler ----------------------------------------------------------
  const branchIds = new Map<DemoBranch['key'], string>();
  branchIds.set(first.key, signup.body.branch.id);
  await call(owner, 'PATCH', `/branches/${signup.body.branch.id}`, { address: first.address, latitude: first.latitude, longitude: first.longitude });
  for (const b of BRANCHES.slice(1)) {
    const created = await call(owner, 'POST', '/branches', { businessId, name: b.name, address: b.address, latitude: b.latitude, longitude: b.longitude });
    branchIds.set(b.key, created.id);
  }
  bump('şube', BRANCHES.length);

  // ---- Roller (pozisyonlar) ---------------------------------------------
  const roles: any[] = await call(owner, 'GET', '/roles');
  const roleByKey = (key: string) => roles.find((x) => x.templateKey === key || x.key === key);
  const staffTemplate = roleByKey('STAFF');
  if (!staffTemplate) throw new Error('Personel rol şablonu bulunamadı.');
  const roleIds = new Map<string, string>();
  for (const key of ['OWNER', 'BUSINESS_MANAGER', 'BRANCH_MANAGER', 'SHIFT_LEAD', 'STAFF']) {
    const role = roleByKey(key);
    if (role) roleIds.set(key, role.id);
  }
  const staffPermissions = (staffTemplate.permissions as any[]).map((p) => ({ permission: p.permission ?? p.key, scope: p.scope }));
  for (const pos of CUSTOM_POSITIONS) {
    const created = await call(owner, 'POST', '/roles', {
      name: pos,
      description: `${pos} pozisyonu (personel yetkileri)`,
      permissions: staffPermissions,
    });
    roleIds.set(pos, created.id);
  }

  // ---- Kişiler (davet + kabul) -----------------------------------------
  log('Kişiler ekleniyor…');
  const members: Member[] = [];
  const invite = async (name: string, roleId: string, units: { branchId?: string; businessId?: string }[]) => {
    const email = demoEmail(name);
    const inv = await call(owner, 'POST', '/invitations', { email, roleId, units });
    const acc = await api.call('POST', '/invitations/accept', {
      body: { token: inv.token, fullName: name, password: passwords.staff, acceptTerms: true, acceptPrivacyNotice: true },
    });
    const userId = acc.body.user?.id ?? acc.body.userId;
    const session: Session = { token: acc.body.accessToken, accountId };
    return { email, membershipId: acc.body.membershipId as string, userId: userId as string, session };
  };
  for (const p of PEOPLE) {
    const roleId = roleIds.get(p.position);
    if (!roleId) throw new Error(`Rol yok: ${p.position}`);
    const branchId = branchIds.get(p.branch)!;
    const m = await invite(p.name, roleId, [{ branchId }]);
    members.push({ person: p, name: p.name, branchId, ...m });
  }
  const bm = await invite(BUSINESS_MANAGER.name, roleIds.get('BUSINESS_MANAGER')!, [{ businessId }]);
  const businessManager: Member = { person: null, name: BUSINESS_MANAGER.name, branchId: null, ...bm };
  bump('kişi', members.length + 1);

  // Üyelikler dönemin başından önce başlamış görünsün.
  await db.run({ accountId }, async (tx) => {
    const old = new Date(Date.parse(`${start}T06:00:00Z`) - 45 * DAY_MS);
    await tx.$executeRaw`UPDATE memberships SET created_at = ${old}`;
    await tx.$executeRaw`UPDATE businesses SET created_at = ${old}`;
    await tx.$executeRaw`UPDATE branches SET created_at = ${old}`;
  });

  const byBranch = (key: DemoBranch['key']) => members.filter((m) => m.person?.branch === key);
  const manager = (key: DemoBranch['key']) => byBranch(key).find((m) => m.person?.position === 'BRANCH_MANAGER')!;

  // ---- Ücretler, mola türleri, tatiller, kiosk ----------------------------
  const payFrom = addDays(start, -30);
  for (const m of [...members, businessManager]) {
    const pay = m.person?.pay ?? BUSINESS_MANAGER.pay;
    await call(owner, 'POST', `/payroll/members/${m.membershipId}/rates`, {
      payType: pay.type,
      amount: pay.amount,
      ...(pay.type === 'MONTHLY' ? { monthlyHours: 225 } : {}),
      effectiveFrom: payFrom,
    });
  }
  const lunch = await call(owner, 'POST', '/break-types', { businessId, name: 'Yemek molası', paid: false, maxMinutes: 30 });
  const tea = await call(owner, 'POST', '/break-types', { businessId, name: 'Çay molası', paid: true, maxMinutes: 15 });
  const year = Number(today.slice(0, 4));
  await api.call('POST', '/timesheet/holidays/turkey', { ...as(owner), body: { businessId, year }, ok: [409] });
  if (start.slice(0, 4) !== today.slice(0, 4)) {
    await api.call('POST', '/timesheet/holidays/turkey', { ...as(owner), body: { businessId, year: year - 1 }, ok: [409] });
  }
  for (const b of BRANCHES) await call(owner, 'POST', '/kiosks', { branchId: branchIds.get(b.key), name: 'Giriş kapısı tableti' });

  // ---- İzinler (vardiyadan önce: izindeki kişiye vardiya yazılmaz) -------
  log('İzinler…');
  const onLeave = new Set<string>(); // membershipId|gün
  const leavePlan: { who: string; type: string; from: number; to: number; note: string; decision?: 'APPROVED' | 'REJECTED'; decisionNote?: string }[] = [
    { who: 'Zeynep Aydın', type: 'ANNUAL', from: -18, to: -16, note: 'Ailemin yanına gideceğim.', decision: 'APPROVED' },
    { who: 'Burak Çelik', type: 'SICK', from: -6, to: -6, note: 'Doktor raporu var.', decision: 'APPROVED' },
    { who: 'Selin Yıldız', type: 'EXCUSE', from: -11, to: -11, note: 'Taşınma günü.', decision: 'APPROVED' },
    { who: 'Tolga Acar', type: 'ANNUAL', from: -25, to: -24, note: 'Hafta sonu kısa tatil.', decision: 'REJECTED', decisionNote: 'Hafta sonu yoğunluğu nedeniyle uygun değil.' },
    { who: 'Kaan Doğan', type: 'ANNUAL', from: 10, to: 12, note: 'Kardeşimin düğünü.' },
    { who: 'Merve Özkan', type: 'EXCUSE', from: 4, to: 4, note: 'Okul sınavım var.' },
  ];
  for (const l of leavePlan) {
    if (-l.from > days && l.from < 0) continue;
    const m = members.find((x) => x.name === l.who)!;
    const created = await api.call('POST', '/leaves', {
      ...as(m.session),
      body: { type: l.type, startDate: addDays(today, l.from), endDate: addDays(today, l.to), note: l.note },
      ok: [400],
    });
    if (created.status >= 300) {
      log(`  izin atlandı (${l.who}): ${JSON.stringify(created.body?.message)}`);
      continue;
    }
    bump('izin');
    if (l.decision) {
      const mgr = manager(m.person!.branch);
      await call(mgr.session, 'POST', `/leaves/${created.body.id}/decide`, { decision: l.decision, note: l.decisionNote });
      const decidedAt = localInstant(addDays(today, Math.min(l.from - 3, -1)), 10 * 60 + 15);
      await db.run({ accountId }, (tx) =>
        tx.$executeRaw`UPDATE leave_requests SET decided_at = ${decidedAt}, created_at = ${new Date(decidedAt.getTime() - DAY_MS)} WHERE id = ${created.body.id}::uuid`,
      );
      if (l.decision === 'APPROVED') for (let d = l.from; d <= l.to; d++) onLeave.add(`${m.membershipId}|${addDays(today, d)}`);
    }
  }

  // ---- Vardiya planı ----------------------------------------------------
  // Sabah 08:00–16:00, akşam 15:00–23:00; müdür 10:00–19:00. İki gün izin.
  const OFF: Record<string, number[]> = {
    BRANCH_MANAGER: [6],
    SHIFT_LEAD: [0, 1],
    Barista: [1, 2],
    Garson: [2, 3],
    Mutfak: [0, 3],
    Kasiyer: [3, 4],
  };
  const plan: PlannedShift[] = [];
  const lastDay = addDays(today, 7);
  for (let day = start; day <= lastDay; day = addDays(day, 1)) {
    const wd = weekdayMon0(day);
    const week = Math.floor((Date.parse(`${day}T00:00:00Z`) / DAY_MS + 3) / 7);
    for (const b of BRANCHES) {
      const branchId = branchIds.get(b.key)!;
      byBranch(b.key).forEach((m, i) => {
        const pos = m.person!.position;
        if (OFF[pos].includes(wd)) return;
        if (onLeave.has(`${m.membershipId}|${day}`)) return;
        let s: number;
        let e: number;
        if (pos === 'BRANCH_MANAGER') [s, e] = [600, 1140];
        else if (pos === 'SHIFT_LEAD') [s, e] = [900, 1380];
        else [s, e] = (week + i) % 2 === 0 ? [480, 960] : [900, 1380];
        plan.push({ member: m, branchId, day, start: s, end: e });
      });
    }
  }

  log(`Vardiya (${plan.length})…`);
  const shiftIds = new Map<PlannedShift, string>();
  for (const s of plan) {
    const created = await call(owner, 'POST', '/shifts', {
      branchId: s.branchId,
      membershipId: s.member.membershipId,
      startsAt: localInstant(s.day, s.start).toISOString(),
      endsAt: localInstant(s.day, s.end).toISOString(),
      allowUnavailable: true,
      // Hafta değişiminde akşamdan sabaha geçen kişide dinlenme uyarısı çıkar (36. aşama); plan bilerek böyle.
      allowWarnings: true,
    });
    shiftIds.set(s, created.id);
  }
  bump('vardiya', plan.length);

  // ---- Giriş-çıkış ve molalar -------------------------------------------
  log('Giriş-çıkış ve molalar…');
  let forgotten: PlannedShift | null = null;
  for (const s of plan) {
    const inAt = localInstant(s.day, s.start);
    if (inAt.getTime() > nowMs) continue;
    // Gelmeyen (geçmiş günlerde, nadiren): devamsızlık raporunda görünsün.
    if (s.day < today && r.chance(0.02)) {
      bump('devamsızlık');
      continue;
    }
    const late = r.chance(0.09) ? r.int(7, 28) : r.int(-12, 3);
    const clockIn = new Date(inAt.getTime() + late * MIN_MS);
    if (clockIn.getTime() > nowMs) continue;
    const endAt = localInstant(s.day, s.end);
    const shiftEnded = endAt.getTime() <= nowMs;
    // Bir kez çıkışı unutulan kayıt (geçmişte, Bornova).
    if (shiftEnded && !forgotten && s.member.person?.branch === 'bornova' && s.day === addDays(today, -9) && s.member.person.position !== 'BRANCH_MANAGER') {
      forgotten = s;
      continue;
    }
    const clockOut = shiftEnded ? demoClockOut(endAt, r.int(-4, 22), nowMs) : null;
    const rec = await call(owner, 'POST', '/attendance', {
      membershipId: s.member.membershipId,
      branchId: s.branchId,
      clockInAt: clockIn.toISOString(),
      ...(clockOut ? { clockOutAt: clockOut.toISOString() } : {}),
      ...(late > 15 ? { note: 'Toplu taşıma gecikmesi' } : {}),
    });
    bump('giriş-çıkış');
    // Gecikmeli çıkış beklenirken geçmiş molalar yine yazılır. Böylece
    // sonraki demo fişleri için rastgele sayı sırası da değişmez.
    if (!shiftEnded) continue;
    // Yemek molası (bazen uzun), çoğu gün bir çay molası.
    const mid = clockIn.getTime() + r.int(190, 260) * MIN_MS;
    const lunchLen = r.chance(0.12) ? r.int(36, 48) : r.int(25, 31);
    await call(owner, 'POST', `/attendance/${rec.id}/breaks`, {
      startedAt: new Date(mid).toISOString(),
      endedAt: new Date(mid + lunchLen * MIN_MS).toISOString(),
      breakTypeId: lunch.id,
    });
    bump('mola');
    if (r.chance(0.55)) {
      const t = clockIn.getTime() + r.int(80, 140) * MIN_MS;
      await call(owner, 'POST', `/attendance/${rec.id}/breaks`, {
        startedAt: new Date(t).toISOString(),
        endedAt: new Date(t + r.int(8, 16) * MIN_MS).toISOString(),
        breakTypeId: tea.id,
      });
      bump('mola');
    }
  }
  if (forgotten) {
    // Uygulamanın yaptığı gibi: ertesi girişte eski kayıt "çıkış yok" diye kapanır.
    const clockInAt = new Date(localInstant(forgotten.day, forgotten.start).getTime() - 3 * MIN_MS);
    const rec = await call(owner, 'POST', '/attendance', {
      membershipId: forgotten.member.membershipId,
      branchId: forgotten.branchId,
      clockInAt: clockInAt.toISOString(),
      clockOutAt: new Date(clockInAt.getTime() + MIN_MS).toISOString(),
    });
    await db.run({ accountId }, (tx) =>
      tx.$executeRaw`UPDATE attendance_records SET clock_out_at = clock_in_at, clock_out_missing = true WHERE id = ${rec.id}::uuid`,
    );
    bump('giriş-çıkış');
  }

  // ---- Satış: kaynak, anahtarlar, kategoriler ----------------------------
  log('Satışlar…');
  for (const c of CATEGORIES) await call(owner, 'POST', '/pos-hub/categories', { businessId, name: c });
  const source = await call(owner, 'POST', '/sales-sources', { businessId, name: 'Kasa (Kıyı POS)', kind: 'API' });
  const keys = new Map<DemoBranch['key'], string>();
  for (const b of BRANCHES) {
    const k = await call(owner, 'POST', `/sales-sources/${source.id}/keys`, { branchId: branchIds.get(b.key), name: `${b.name} kasası` });
    keys.set(b.key, k.key ?? k.token ?? k.apiKey);
  }

  const { sales, daySales } = planSales({ plan, r, scale, start, today, nowMs });
  for (const [key, list] of sales) {
    for (let i = 0; i < list.length; i += 400) {
      await api.call('POST', '/integrations/sales', { token: keys.get(key), body: { sales: list.slice(i, i + 400) } });
    }
  }
  for (const st of daySales.values()) bump('fiş', st.receipts);

  // Garson eşleme: kasadaki kod → kişi (prim ve hedef için).
  const mappings: any = await call(owner, 'GET', `/pos-hub/sources/${source.id}/mappings?kind=STAFF`);
  const mappingRows: any[] = Array.isArray(mappings) ? mappings : (mappings.items ?? mappings.rows ?? []);
  for (const row of mappingRows.filter((x) => x.kind === 'STAFF')) {
    // Kasa kodu "i:A02" biçiminde saklanır.
    const code = String(row.externalKey).replace(/^i:/, '').toUpperCase();
    const m = members.find((x) => x.person?.posCode === code);
    if (m) {
      await call(owner, 'PATCH', `/pos-hub/sources/${source.id}/mappings/${row.id}`, { membershipId: m.membershipId });
      bump('garson eşleme');
    }
  }

  // Z raporları: geçmiş günler; her şubede iki gün tutmuyor (kasada eksik fiş).
  for (const b of BRANCHES) {
    const reports: any[] = [];
    let z = 400;
    const off = new Set([addDays(today, -4 - BRANCHES.indexOf(b)), addDays(today, -13 + BRANCHES.indexOf(b))]);
    for (let day = start; day < today; day = addDays(day, 1)) {
      const st = daySales.get(`${b.key}|${day}`)!;
      const extra = off.has(day) ? round2(r.int(180, 640) + 0.5) : 0;
      z += 1;
      reports.push({ businessDate: day, zNo: String(z), total: round2(st.net + extra), receiptCount: st.receipts + (extra ? 1 : 0), cashTotal: round2(st.cash + extra), cardTotal: round2(st.card) });
    }
    for (let i = 0; i < reports.length; i += 60) {
      await api.call('POST', '/integrations/sales/z-reports', { token: keys.get(b.key), body: { zReports: reports.slice(i, i + 60) } });
    }
    bump('Z raporu', reports.length);
  }

  // ---- Hedefler ---------------------------------------------------------
  for (const b of BRANCHES) {
    const avg = (b.receipts * scale * 300) / 1;
    const daily = [0.85, 0.9, 0.95, 1.0, 1.15, 1.35, 1.25].map((f) => Math.round((avg * f * 1.06) / 100) * 100);
    await call(owner, 'PUT', `/sales-targets/${branchIds.get(b.key)}`, { dailyAmounts: daily, alertEnabled: true, openHour: 8, closeHour: 23, intradayEnabled: true });
  }

  // ---- Prim ve puan -----------------------------------------------------
  log('Prim ve puan…');
  const frontRoles = ['SHIFT_LEAD', 'Barista', 'Garson', 'Kasiyer'].map((k) => roleIds.get(k)!).filter(Boolean);
  const target = await call(owner, 'POST', '/bonus/plans', {
    businessId,
    name: 'Aylık satış primi',
    kind: 'TARGET',
    period: 'MONTHLY',
    metric: 'REVENUE',
    attribution: 'SHIFT',
    roleIds: frontRoles,
    tiers: [
      { min: Math.round(150000 * scale), max: Math.round(300000 * scale), rate: 1 },
      { min: Math.round(300000 * scale), rate: 1.5, fixed: 750 },
    ],
  });
  const points = await call(owner, 'POST', '/bonus/plans', {
    businessId,
    name: 'Tatlı ve paket kahve puanı',
    kind: 'POINTS',
    period: 'WEEKLY',
    roleIds: frontRoles,
    pointsPerTask: 2,
    productPoints: [
      { match: ['Cheesecake', 'San Sebastian', 'Brownie'], points: 3 },
      { match: ['Paket Kahve 250 g'], points: 10 },
    ],
    rewards: [
      { points: Math.max(20, Math.round(120 * scale)), label: 'Kahve çekirdeği hediye paketi' },
      { points: Math.max(40, Math.round(260 * scale)), label: 'Yarım gün ek izin' },
    ],
  });
  bump('prim planı', 2);
  const adjust = [
    { who: 'Zeynep Aydın', points: 15, reason: 'Müşteriden teşekkür mesajı geldi', d: -5 },
    { who: 'Berk Kılıç', points: 10, reason: 'Yeni personele barista eğitimi verdi', d: -8 },
    { who: 'Oğuz Aslan', points: -5, reason: 'Kasa açılışına geç kaldı', d: -3 },
  ];
  for (const a of adjust) {
    const m = members.find((x) => x.name === a.who)!;
    await call(owner, 'POST', `/bonus/plans/${points.id}/points`, { membershipId: m.membershipId, points: a.points, reason: a.reason, businessDate: addDays(today, a.d) });
  }
  // Geçen haftanın ödülleri ve geçen ayın primi verilmiş/ödenmiş görünsün.
  const lastWeekDay = addDays(today, -7);
  const lastMonthDay = addDays(`${today.slice(0, 7)}-01`, -1);
  for (const [plan, day] of [
    [points, lastWeekDay],
    [target, lastMonthDay],
  ] as const) {
    if (day < start) continue;
    const res: any = await call(owner, 'GET', `/bonus/plans/${plan.id}/results?day=${day}`);
    const periodStart: string = res.period.start;
    for (const row of res.members as any[]) {
      if (plan === points) {
        for (const reward of (row.rewardsEarned ?? []) as { points: number }[]) {
          const done = await api.call('POST', '/bonus/payouts', {
            ...as(owner),
            body: { planId: plan.id, membershipId: row.membershipId, periodStart, rewardPoints: reward.points, note: 'Vardiya sonunda teslim edildi.' },
            ok: [400, 409],
          });
          if (done.status < 300) bump('ödül verildi');
        }
      } else if (row.amount > 0 && r.chance(0.75)) {
        // Birkaç kişinin primi henüz ödenmemiş: "ödenecek" listesi boş kalmasın.
        const done = await api.call('POST', '/bonus/payouts', {
          ...as(owner),
          body: { planId: plan.id, membershipId: row.membershipId, periodStart, note: 'Maaşla birlikte ödendi.' },
          ok: [400, 409],
        });
        if (done.status < 300) bump('prim ödendi');
      }
    }
  }

  // ---- Gün sonu sayımı ---------------------------------------------------
  log('Gün sonu sayımları…');
  const template = await call(owner, 'POST', '/counts/templates', {
    businessId,
    name: 'Gün sonu kasa ve vitrin',
    items: [
      { kind: 'CASH', name: 'Kasa (nakit)', expectation: 'SALES', openingAmount: 2000, tolerance: 50 },
      { kind: 'ITEM', name: 'Cheesecake', unit: 'dilim', expectation: 'SALES', productMatch: ['Cheesecake'], tolerance: 1 },
      { kind: 'ITEM', name: 'Süt', unit: 'lt', expectation: 'NONE' },
    ],
  });
  const items: any[] = template.items;
  const cashItem = items.find((x) => x.kind === 'CASH');
  const cakeItem = items.find((x) => x.name === 'Cheesecake');
  const milkItem = items.find((x) => x.name === 'Süt');
  const countDays = Math.min(days, 14);
  for (const b of BRANCHES) {
    const counter = byBranch(b.key).find((m) => m.person?.position === 'SHIFT_LEAD')!;
    const mgr = manager(b.key);
    let cake = 24;
    for (let d = -countDays; d <= -1; d++) {
      const day = addDays(today, d);
      const st = daySales.get(`${b.key}|${day}`)!;
      const cashOuts = r.chance(0.35)
        ? [{ amount: r.int(3, 9) * 100, note: r.pick(['Fırın ödemesi', 'Manav ödemesi', 'Temizlik malzemesi']) }]
        : [];
      const out = cashOuts.reduce((s, x) => s + x.amount, 0);
      const roll = r.next();
      const noise = roll < 0.82 ? 0 : roll < 0.94 ? r.int(-40, 40) : -r.int(120, 420);
      const sold = st.qty.get('TT01') ?? 0;
      // Vitrin her gün satılacak kadar ve dört dilim fazlasıyla dolar: fark yalnız bilerek eksik sayılan günlerde çıkar.
      const received = Math.max(0, sold + 4 - cake);
      const expectedCake = cake + received - sold;
      const countedCake = expectedCake - (r.chance(0.15) ? r.int(1, 3) : 0);
      const body = {
        templateId: template.id,
        branchId: branchIds.get(b.key),
        // Uç yalnız bugünü ve dünü kabul eder; gün aşağıda doğrusuna çekilir.
        businessDate: addDays(clockDay(), -1),
        note: noise < -100 ? 'Kasa açığı var, kamera kayıtlarına bakılacak.' : undefined,
        entries: [
          { itemId: cashItem.id, counted: round2(2000 + st.cash - out + noise), cashOuts },
          { itemId: cakeItem.id, counted: countedCake, received },
          { itemId: milkItem.id, counted: r.int(6, 18) },
        ],
      };
      const session = await call(counter.session, 'POST', '/counts', body);
      cake = countedCake;
      const at = localInstant(day, 23 * 60 + r.int(10, 35));
      await db.run({ accountId }, (tx) =>
        tx.$executeRaw`UPDATE count_sessions SET business_date = ${new Date(`${day}T00:00:00Z`)}, submitted_at = ${at}, created_at = ${at} WHERE id = ${session.id}::uuid`,
      );
      bump('sayım');
      // Bir sayım yanlış girilmiş, müdür geçersiz saymış.
      if (d === -7 && b.key === 'karsiyaka') {
        await call(mgr.session, 'POST', `/counts/${session.id}/void`, { reason: 'Nakit iki kez sayılmış, yeniden sayıldı.' });
        const again = await call(counter.session, 'POST', '/counts', body);
        await db.run({ accountId }, (tx) =>
          tx.$executeRaw`UPDATE count_sessions SET business_date = ${new Date(`${day}T00:00:00Z`)}, submitted_at = ${new Date(at.getTime() + 20 * MIN_MS)}, created_at = ${new Date(at.getTime() + 20 * MIN_MS)} WHERE id = ${again.id}::uuid`,
        );
      }
    }
  }

  // ---- Görevler ---------------------------------------------------------
  log('Görevler…');
  for (const b of BRANCHES) {
    const branchId = branchIds.get(b.key)!;
    const staff = byBranch(b.key);
    const kitchen = staff.find((m) => m.person?.position === 'Mutfak')!;
    const lead = staff.find((m) => m.person?.position === 'SHIFT_LEAD')!;
    await call(owner, 'POST', '/task-recurrences', {
      branchId,
      title: 'Açılış kontrol listesi',
      frequency: 'DAILY',
      dueTime: '08:30',
      checklist: ['Kahve makinesi kalibrasyonu', 'Vitrin dolumu', 'Kasa avansı kontrolü', 'Masa düzeni'],
      startsOn: clockDay(),
    });
    await call(owner, 'POST', '/task-recurrences', {
      branchId,
      title: 'Kapanış temizliği',
      frequency: 'DAILY',
      dueTime: '23:00',
      assigneeId: kitchen.membershipId,
      checklist: ['Izgara ve ocak', 'Buzdolabı sıcaklık kaydı', 'Zemin'],
      startsOn: clockDay(),
    });
    await call(owner, 'POST', '/task-recurrences', {
      branchId,
      title: 'Haftalık derin temizlik',
      frequency: 'WEEKLY',
      weekdays: [1],
      dueTime: '11:00',
      assigneeId: lead.membershipId,
      photoRequired: true,
      startsOn: clockDay(),
    });
    bump('tekrarlı görev', 3);

    const titles = [
      'Süt tedarikçisine sipariş geç',
      'Buzdolabı sıcaklıklarını kaydet',
      'Menü panosunu güncelle',
      'Kahve çekirdeği stok sayımı',
      'Teras camlarını sil',
      'Yeni personele kasa eğitimi',
      'Bulaşık makinesi filtresini temizle',
    ];
    for (let d = -Math.min(days, 14); d <= 1; d++) {
      const day = addDays(today, d);
      const n = r.int(1, 2);
      for (let k = 0; k < n; k++) {
        const working = plan.filter((s) => s.member.person?.branch === b.key && s.day === day && s.member.person.position !== 'BRANCH_MANAGER');
        const assignee = working.length ? r.pick(working).member : null;
        const due = localInstant(day, r.pick([11 * 60, 14 * 60, 17 * 60, 20 * 60]));
        const task = await call(manager(b.key).session, 'POST', '/tasks', {
          branchId,
          title: r.pick(titles),
          assigneeId: assignee?.membershipId,
          dueAt: due.toISOString(),
          checklist: r.chance(0.4) ? ['Hazırla', 'Kontrol et', 'Fotoğrafla bildir'] : undefined,
        });
        bump('görev');
        const created = new Date(due.getTime() - r.int(4, 30) * 60 * MIN_MS);
        const overdueOpen = d < 0 && d >= -3 && k === 1;
        if (d < 0 && !overdueOpen && assignee && r.chance(0.92)) {
          await call(assignee.session, 'POST', `/tasks/${task.id}/complete`, { done: true });
          const doneAt = new Date(due.getTime() + (r.chance(0.15) ? r.int(20, 150) : -r.int(10, 180)) * MIN_MS);
          await db.run({ accountId }, (tx) =>
            tx.$executeRaw`UPDATE tasks SET completed_at = ${doneAt}, created_at = ${created} WHERE id = ${task.id}::uuid`,
          );
          bump('görev tamamlandı');
        } else {
          await db.run({ accountId }, (tx) => tx.$executeRaw`UPDATE tasks SET created_at = ${created} WHERE id = ${task.id}::uuid AND created_at > ${created}`);
        }
      }
    }
  }

  // ---- Müsaitlik, açık vardiya, değişim isteği ----------------------------
  log('Müsaitlik ve açık vardiyalar…');
  const irem = members.find((x) => x.name === 'İrem Şimşek')!;
  await api.call('PUT', '/availability/mine/weekly', {
    ...as(irem.session),
    body: {
      slots: [
        { weekday: 1, start: '09:00', end: '14:00', kind: 'UNAVAILABLE', note: 'Okul' },
        { weekday: 3, start: '09:00', end: '14:00', kind: 'UNAVAILABLE', note: 'Okul' },
      ],
    },
    ok: [400],
  });
  const ayse = members.find((x) => x.name === 'Ayşe Arslan')!;
  await api.call('PUT', '/availability/mine/weekly', {
    ...as(ayse.session),
    body: { slots: [{ weekday: 6, start: '08:00', end: '16:00', kind: 'AVAILABLE', note: 'Cumartesi sabahları uygun' }] },
    ok: [400],
  });
  const nextSat = (() => {
    // En az iki gün sonrası: gece yarısını aşan kurulumda cumartesi akşamı geçmişte kalmasın.
    let d = addDays(today, 2);
    while (weekdayMon0(d) !== 5) d = addDays(d, 1);
    return d;
  })();
  for (const b of BRANCHES.slice(0, 2)) {
    const os = await call(owner, 'POST', '/open-shifts', {
      branchId: branchIds.get(b.key),
      startsAt: localInstant(nextSat, 17 * 60).toISOString(),
      endsAt: localInstant(nextSat, 23 * 60).toISOString(),
      note: 'Hafta sonu yoğunluğu için ek garson',
    });
    bump('açık vardiya');
    const applicants = byBranch(b.key).filter((m) => ['Garson', 'Barista'].includes(m.person!.position));
    for (const m of applicants) {
      const ap = await api.call('POST', `/open-shifts/${os.id}/apply`, { ...as(m.session), body: { note: 'Bu akşam müsaitim.' }, ok: [400, 404, 409] });
      if (ap.status < 300) bump('açık vardiya başvurusu');
    }
  }
  // Bornova: barista gelecek bir vardiyasını garsona devretmek istiyor.
  const ayseShift = plan.find((s) => s.member === ayse && s.day > today && s.day <= addDays(today, 6));
  const kaan = members.find((x) => x.name === 'Kaan Doğan')!;
  if (ayseShift) {
    const req = await api.call('POST', '/shift-requests', {
      ...as(ayse.session),
      body: { type: 'HANDOVER', shiftId: shiftIds.get(ayseShift), targetMembershipId: kaan.membershipId, note: 'Hastane randevum var, devredebilir miyim?' },
      ok: [400, 409],
    });
    if (req.status < 300) bump('vardiya isteği');
    else log(`  vardiya isteği atlandı: ${JSON.stringify(req.body?.message)}`);
  }

  await seedDemoPersonnel({ call, owner, members: [...members, businessManager], today, addDays, bump, log });
  await seedDemoTaskDepth({ call, owner, branches: BRANCHES.map((b) => ({ branchId: branchIds.get(b.key)!, staff: byBranch(b.key).filter((m) => m.person?.position !== 'BRANCH_MANAGER') })), today: clockDay(), bump, log });
  await seedDemoStock({ call, owner, businessId, branchIds: BRANCHES.map((b) => branchIds.get(b.key)!), today, addDays, bump, log });
  await openOrnekModules({ call, owner });
  await seedDemoPos({ call, owner, businessId, branchIds: BRANCHES.map((b) => branchIds.get(b.key)!), bump, log });
  await seedDemoOrnek({
    baseUrl: options.baseUrl, db, call, owner, manager: businessManager.session, accountId, businessId, members, sold: daySales, start, today, clockDay, addDays, bump, log,
    branches: BRANCHES.map((b) => ({ id: branchIds.get(b.key)!, key: b.key, name: b.name })),
  });

  // İlk kurulum sihirbazı tamamlanır: hesap sahibinin ana sayfasını her girişte kaplamasın.
  const { business: { id: _id, ...business } } = await call(owner, 'GET', '/onboarding');
  await call(owner, 'PUT', '/onboarding/business', business);
  await call(owner, 'POST', '/onboarding/team/complete');

  // Kurulumun bittiğini işaretle: bir sonraki çalıştırma hesaba dokunmaz.
  await db.run({ accountId }, (tx) =>
    tx.auditLog.create({ data: { accountId, action: 'demo.seeded', entityType: 'account', entityId: accountId, meta: { days, scale, counts } } }),
  );
  log(`Bitti: ${api.requests} istek.`);
  return { created: true, email: DEMO_OWNER_EMAIL, password: passwords.owner, accountId, counts };
}

type DemoState = { kind: 'none' } | { kind: 'partial' } | { kind: 'complete'; accountId: string };

/** `demo.seeded` kaydı olan hesap mı? */
const isSeeded = (db: PrismaService, accountId: string) =>
  db.run({ accountId }, (tx) => tx.auditLog.count({ where: { accountId, action: 'demo.seeded' } })).then((n) => n > 0);

/** Demo alan adındaki kullanıcılar ve üye oldukları hesaplar. */
async function demoUsers(db: PrismaService) {
  const users = await db.run({}, (tx) =>
    tx.$queryRaw<{ id: string; email: string }[]>`SELECT id, email FROM users WHERE email LIKE ${`%@${DEMO_DOMAIN}`}`,
  );
  const accountsOf = new Map<string, string[]>();
  for (const { id } of users) {
    const rows = await db.run({ userId: id }, (tx) => tx.$queryRaw<{ account_id: string }[]>`SELECT account_id FROM memberships WHERE user_id = ${id}::uuid`);
    accountsOf.set(id, rows.map((r) => r.account_id));
  }
  return { users, accountsOf, accounts: [...new Set([...accountsOf.values()].flat())] };
}

/**
 * Demo hesabı var mı, kurulumu tamamlanmış mı? Hesap sahibi giriş e-postasını
 * değiştirmiş olabilir; bu yüzden bütün demo kişilerinin hesaplarına bakılır.
 */
export async function demoState(db: PrismaService): Promise<DemoState> {
  const { users, accounts } = await demoUsers(db);
  if (!users.length) return { kind: 'none' };
  for (const accountId of accounts) if (await isSeeded(db, accountId)) return { kind: 'complete', accountId };
  return { kind: 'partial' };
}

/**
 * Demo hesabını ve demo kişilerini siler. Silinen hesap, "bitti" kaydı olan ya da
 * (yarım kurulumda) demo sahibinin sahibi olduğu hesaptır. Demo kişilerinden biri
 * başka bir hesapta da üyeyse hiçbir şey silinmez, hata verilir.
 */
export async function removeDemo(db: PrismaService, log: (line: string) => void = () => undefined) {
  const { users, accountsOf, accounts } = await demoUsers(db);
  const ownerId = users.find((u) => u.email === DEMO_OWNER_EMAIL)?.id;
  const ownersOf = (accountId: string) =>
    db.run({ accountId }, (tx) => tx.membership.findMany({ where: { accountId, role: { isOwner: true } }, select: { userId: true } })).then((rows) => rows.map((r) => r.userId));
  const seeded: string[] = [];
  for (const id of accounts) if (await isSeeded(db, id)) seeded.push(id);
  const mine = [...seeded];
  if (!seeded.length && ownerId) for (const id of accountsOf.get(ownerId)!) if ((await ownersOf(id)).includes(ownerId)) mine.push(id);
  const foreign = accounts.filter((id) => !mine.includes(id));
  if (foreign.length) {
    throw new Error(`@${DEMO_DOMAIN} kişilerinden biri başka bir hesapta da üye (${foreign.join(', ')}). O hesaba dokunmamak için hiçbir şey silinmedi; önce o üyeliği kaldırın.`);
  }
  const owners: string[] = [];
  for (const id of mine) {
    owners.push(...(await ownersOf(id)));
    await db.run(
      { accountId: id },
      async (tx) => {
        await tx.membership.deleteMany({});
        await tx.account.delete({ where: { id } });
      },
      { timeoutMs: 120_000 },
    );
    log(`Eski demo hesabı silindi (${id}).`);
  }
  if (users.length) {
    await db.run({}, (tx) => tx.$executeRaw`DELETE FROM users WHERE email LIKE ${`%@${DEMO_DOMAIN}`}`);
    log(`${users.length} demo kullanıcısı silindi.`);
  }
  // Sahibin e-postası değişmiş olsa da telefonu demo numarasıdır; bırakılmazsa yeni kurulumun kaydı reddedilir.
  await db.run({}, (tx) => tx.user.updateMany({ where: { id: { in: owners }, phone: DEMO_OWNER_PHONE }, data: { phone: null } }));
}

export const demoInternals = { localInstant, localDay, addDays, isoLocal, demoEmail, demoClockOut, planSales, rng };
export type { Member, Rng };

/**
 * 38. aşama: demo fişlerine isteğe bağlı derinlik alanları (kanal, masa,
 * kişi sayısı, cihaz). Rastgele sayı üretecini tüketmez ve fiş toplamını
 * değiştirmez; bu yüzden üretilen diğer demo verisi aynı kalır.
 */
function demoSaleDepth(i: number, hour: number, lines: number) {
  if (i % 11 === 0) return { channel: 'Paket servis', orderType: 'DELIVERY', device: 'Kasa 1' };
  if (i % 5 === 0) return { channel: 'Gel-al', orderType: 'TAKEAWAY', device: 'Kasa 1' };
  const table = ((i * 7 + hour) % 18) + 1;
  return {
    channel: 'Salon',
    orderType: 'DINE_IN',
    table: `Masa ${table}`,
    tableSection: table > 12 ? 'Bahçe' : 'Salon',
    guestCount: Math.min(6, Math.max(1, lines)),
    device: i % 3 === 0 ? 'El terminali' : 'Kasa 1',
  };
}
