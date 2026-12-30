import { currentRequestMeta, type RequestMeta } from '../db/request-context';
import { writeMark } from '../db/write-mark';
/**
 * Satış terminalinin kimliği (POS-1). Terminal uçlarında kişi oturumu yoktur:
 *
 *  - `Authorization: Bearer ipt_...` cihaz anahtarı terminali (hesap, şube) bulur;
 *  - `X-Pos-Session: pss_...` personel oturumu, PIN ile alınır.
 *
 * Her istekte denetlenir: hesap salt okunur değil (yazma isteğinde), POS ve
 * Satış modülleri açık, şube kapatılmamış, personel etkin ve şubeyi kapsayan
 * POS_SELL yetkisi var, PIN değişmemiş. Çözümden sonra her şey o hesabın
 * bağlamında, satır düzeyi güvenlik altında çalışır.
 */
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { PIN_SESSION_PERMISSIONS } from '../access/till-permissions';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { loadModuleState } from '../modules/module-state';
import { requirePosBranch } from './branch-availability';
import { PosEventsService } from './events.service';
import { issuedAt, pinVersion, sessionRevoked, type StaffSessionClaims, verifyStaffSession } from './pin';
import { releaseSessionLocks } from './session-locks';
import { recordedDayShift } from '../common/clock';
import { tmsg } from '../i18n/msg';

export const TERMINAL_TOKEN_PREFIX = 'ipt_';
const LAST_SEEN_EVERY_MS = 2 * 60_000;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface TerminalCtx {
  accountId: string;
  businessId: string;
  branchId: string;
  terminalId: string;
  terminalName: string;
  pairedAt?: Date | null;
  branchName: string;
  businessName: string;
  timezone: string;
  /** İş gününün takvim gününden kayması (dakika, `recordedDayShift`). */
  dayShift?: number;
  currency: string;
  /** D1-13: bu andan önce verilmiş personel oturumları geçersiz. */
  sessionsValidAfter?: Date | null;
}

export interface StaffCtx extends TerminalCtx {
  membershipId: string;
  userId: string;
  staffName: string;
  access: Access;
  /** İsteği yapan personel oturumunun kaydı; panel ve yerel merkez aktarımında yoktur. */
  sessionDigest?: string;
  /** Kapalı adisyon tek işlemde iptal ediliyor: araya giren yeniden açma masayı tutmaz (panel-tickets `cancel`). */
  cancelling?: true;
}

function bearer(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

const notPaired = (message = 'Bu cihaz satış terminali olarak eşlenmemiş.') =>
  new UnauthorizedException({ statusCode: 401, code: 'POS_TERMINAL_NOT_PAIRED', message });
export const noSession = (message = 'Personel girişi gerekli. PIN ile giriş yapın.') =>
  new UnauthorizedException({ statusCode: 401, code: 'POS_SESSION_REQUIRED', message });

@Injectable()
export class PosAuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly events: PosEventsService,
  ) {}

  /** Cihaz anahtarı → terminal; hesap, modül ve şube durumu denetlenir. */
  async terminal(authorization: unknown, opts: { write?: boolean; now?: number } = {}): Promise<TerminalCtx> {
    return this.resolveTerminal(authorization, opts, false);
  }

  // Only session revocation can bypass the branch switch. Never expose a
  // TerminalCtx to operational callers through the revocation path.
  private async resolveTerminal(authorization: unknown, opts: { write?: boolean; now?: number }, revoking: boolean): Promise<TerminalCtx> {
    const now = opts.now ?? Date.now();
    const raw = bearer(authorization);
    if (!raw || !raw.startsWith(TERMINAL_TOKEN_PREFIX) || raw.length > 200) throw notPaired();
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ terminal_id: string; account_id: string; branch_id: string }[]>(
        Prisma.sql`SELECT terminal_id, account_id, branch_id FROM pos_terminal_resolve(${sha256(raw)})`,
      ),
    );
    const hit = rows[0];
    if (!hit) throw notPaired(tmsg('Bu terminalin eşlemesi kaldırılmış. Panelden yeni kod alıp yeniden eşleyin.'));
    return this.db.run({ accountId: hit.account_id }, async (tx) => {
      const [account, t, modules] = await Promise.all([
        tx.account.findUnique({ where: { id: hit.account_id } }),
        tx.posTerminal.findUnique({
          where: { id: hit.terminal_id },
          include: { branch: { select: { name: true, archivedAt: true, timezone: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } }, businessId: true, business: { select: { name: true, archivedAt: true, timezone: true, currency: true } } } } },
        }),
        loadModuleState(tx, hit.account_id, new Date(now)),
      ]);
      if (!account || !t || t.branchId !== hit.branch_id || t.revokedAt || t.tokenHash !== sha256(raw)) throw notPaired();
      currentRequestMeta().diagnosticTerminalAccount = hit.account_id;
      currentRequestMeta().branchId = t.branchId;
      const state = effectiveAccountState(account, new Date(now));
      if (state.status === 'SUSPENDED') throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_SUSPENDED', message: 'Hesap askıya alınmış; satış yapılamıyor.' });
      if (opts.write && state.status !== 'TRIAL' && state.status !== 'ACTIVE') {
        throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_READ_ONLY', message: 'Hesap şu an salt okunur; satış yapılamıyor. Hesap sahibine haber verin.' });
      }
      if (!modules.active.includes('POS')) throw moduleDisabled('POS');
      if (!modules.active.includes('SALES')) throw moduleDisabled('SALES');
      if (t.branch.archivedAt || t.branch.business.archivedAt) {
        throw new ForbiddenException({ statusCode: 403, code: 'POS_BRANCH_CLOSED', message: 'Şube kapatılmış; bu terminal kullanılamıyor.' });
      }
      if (!revoking) await requirePosBranch(tx, hit.account_id, t.branchId);
      if (!revoking && (!t.lastSeenAt || now - t.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS)) {
        await tx.posTerminal.update({ where: { id: t.id }, data: { lastSeenAt: new Date(now) } });
      }
      return {
        accountId: hit.account_id,
        businessId: t.branch.businessId,
        branchId: t.branchId,
        terminalId: t.id,
        terminalName: t.name,
        pairedAt: t.pairedAt,
        branchName: t.branch.name,
        businessName: t.branch.business.name,
        timezone: t.branch.timezone ?? t.branch.business.timezone,
        dayShift: recordedDayShift(t.branch.dayCutoffHour, t.branch.salesTarget),
        currency: t.branch.business.currency,
        sessionsValidAfter: t.staffSessionsValidAfter,
      };
    });
  }

  /** Oturum düşünce (401) ekranın gönderdiği çıkış. Masa kilidi `endSession` ile aynı kuralla bırakılır. */
  async logout(authorization: unknown, session: string | undefined) {
    const now = Date.now();
    const { accountId, terminalId } = await this.resolveTerminal(authorization, { now }, true);
    await this.db.run({ accountId }, tx => tx.posAccessGrant.deleteMany({ where: { terminalId, kind: 'SESSION', digest: sha256(session ?? '') } }));
    const claims = verifyStaffSession(session, now, { allowExpired: true });
    if (claims && claims.t === terminalId && claims.a === accountId) await this.releaseLocks(claims, now);
    return { ok: true };
  }

  /** Biten oturumun masa kilitlerini bırakır; öbür ekranlara işlem tamamlanınca haber verir. */
  private async releaseLocks(claims: StaffSessionClaims, now: number) {
    const released = await this.db.run({ accountId: claims.a }, (tx) =>
      releaseSessionLocks(tx, { accountId: claims.a, terminalId: claims.t, membershipId: claims.m, issuedAt: issuedAt(claims) }, now),
    );
    for (const t of released) this.events.publish(t.branchId, { type: 'ticket', ticketId: t.id, tableId: t.tableId, version: t.version });
  }

  /**
   * D1-13: personel oturumunu sunucuda bitirir ("Kilitle", hareketsizlik
   * kilidi, çevrimdışı kilitten sonra ilk bağlantı). Jetonun veriliş anı
   * terminale yazılır; o an ve öncesinde bu terminalde verilmiş jetonlar
   * geçersiz olur, sonra giriş yapanınki etkilenmez. Süresi dolmuş ya da
   * zaten geçersiz jeton sessizce kabul edilir (istek tekrar edilebilir).
   *
   * Personelin bu terminaldeki masa kilitleri de bırakılır (session-locks.ts).
   * Ayrı işlemdir: adisyonu tutan uzun bir işlem oturumun bitmesini
   * geciktirmez. Yarıda kalırsa isteğin tekrarı bırakır.
   */
  async endSession(authorization: unknown, session: unknown, now = Date.now()): Promise<{ ok: true; ended: boolean }> {
    const term = await this.resolveTerminal(authorization, { now }, true);
    const claims = verifyStaffSession(session, now, { allowExpired: true });
    if (!claims || claims.t !== term.terminalId || claims.a !== term.accountId) return { ok: true, ended: false };
    const ended = await this.revokeSession(term, claims, String(session));
    await this.releaseLocks(claims, now);
    return { ok: true, ended };
  }

  /** Oturumu geçersiz kılar; zaten bitmişse `false`. */
  private async revokeSession(term: TerminalCtx, claims: StaffSessionClaims, session: string): Promise<boolean> {
    const at = issuedAt(claims);
    // Terminal eşiği daha önce yükselmiş olsa da kayıt silinir: yoldaki istek kira almasın (session-locks.ts).
    const result = await this.db.run({ accountId: term.accountId }, async (tx) => {
      await tx.posAccessGrant.deleteMany({ where: { accountId: term.accountId, terminalId: term.terminalId, membershipId: claims.m, kind: 'SESSION', digest: sha256(session) } });
      return tx.posTerminal.updateMany({
        where: { id: term.terminalId, OR: [{ staffSessionsValidAfter: null }, { staffSessionsValidAfter: { lt: new Date(at) } }] },
        data: { staffSessionsValidAfter: new Date(at) },
      });
    });
    return result.count === 1;
  }

  /** Süren denetimler: aynı cihaz ve oturum. Bitince silinir, sonucu saklanmaz. */
  private readonly running = new Map<string, { mark: string; meta: RequestMeta; work: Promise<StaffCtx> }>();

  /**
   * Terminal + personel oturumu. Kasa açılırken yirmi kadar okuma birlikte gelir; aynı oturumun o anda süren denetimi
   * paylaşılır. Satış, ödeme ve öteki yazma istekleri kendi denetimini yapar. Denetim başladıktan sonra hesaba bir şey
   * yazıldıysa (oturum kapatma, PIN, yetki) yeni istek ona katılmaz.
   */
  async staff(authorization: unknown, session: unknown, opts: { write?: boolean; now?: number } = {}): Promise<StaffCtx> {
    const meta = currentRequestMeta();
    const claims = meta.method === 'GET' && !opts.write && opts.now === undefined ? verifyStaffSession(session, Date.now()) : null;
    if (!claims) return this.checkStaff(authorization, session, opts);
    const key = sha256(`${String(authorization)}\n${String(session)}`);
    const mark = writeMark(claims.a);
    const current = this.running.get(key);
    if (current?.mark === mark) {
      try {
        return { ...(await current.work) };
      } finally {
        // Tanılama ve bağlantı sırası her isteğin kendi bilgisinden okunur.
        meta.diagnosticTerminalAccount = current.meta.diagnosticTerminalAccount;
        meta.branchId = current.meta.branchId;
      }
    }
    const mine = { mark, meta, work: this.checkStaff(authorization, session, opts) };
    this.running.set(key, mine);
    try {
      return await mine.work;
    } finally {
      if (this.running.get(key) === mine) this.running.delete(key);
    }
  }

  private async checkStaff(authorization: unknown, session: unknown, opts: { write?: boolean; now?: number } = {}): Promise<StaffCtx> {
    const now = opts.now ?? Date.now();
    const term = await this.terminal(authorization, opts);
    const claims = verifyStaffSession(session, now);
    if (!claims || claims.t !== term.terminalId || claims.a !== term.accountId) throw noSession();
    if (sessionRevoked(claims, term.sessionsValidAfter)) throw noSession(tmsg('Oturum kapatıldı. PIN ile yeniden giriş yapın.'));
    const member = await this.db.run({ accountId: term.accountId }, async (tx) => {
      const grant = await tx.posAccessGrant.findFirst({ where: { digest: sha256(String(session)), terminalId: term.terminalId, membershipId: claims.m, kind: 'SESSION', expiresAt: { gt: new Date(now) } } });
      if (!grant) throw noSession();
      return tx.membership.findUnique({
        where: { id: claims.m },
        select: { id: true, status: true, userId: true, user: { select: { fullName: true } }, posStaffPin: { select: { pinHash: true } } },
      });
    });
    if (!member || member.status !== 'ACTIVE' || !member.posStaffPin || pinVersion(member.posStaffPin.pinHash) !== claims.v) {
      throw noSession(tmsg('Oturum geçersiz (PIN değişti ya da kişi pasif). Yeniden giriş yapın.'));
    }
    const loaded = await this.accessService.load(member.userId, term.accountId);
    if (!loaded.ok || !loaded.access.coversBranch('POS_SELL', { id: term.branchId, businessId: term.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_NOT_ALLOWED', message: 'Bu şubede satış yapma yetkiniz yok.' });
    }
    return { ...term, membershipId: member.id, userId: member.userId, staffName: member.user.fullName, access: loaded.access.only(PIN_SESSION_PERMISSIONS), sessionDigest: sha256(String(session)) };
  }
}
