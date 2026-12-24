/**
 * Dil çözümü (tek yer).
 *
 * İstek dili: önce `Accept-Language` (yalnız desteklenen yedi dil, ağırlık
 * sırasıyla ilk desteklenen); başlık yoksa ya da desteklenen dil içermiyorsa
 * isteğin hesabının varsayılan dili; o da yoksa Türkçe. Hesap yalnız kimlik
 * kapısı kişinin o hesabın üyesi olduğunu doğruladıktan sonra (`req.access`)
 * kullanılır; doğrulanmamış `X-Account-Id` başlığına bakılmaz.
 *
 * Dış API (`/v1`): başlık yoksa Türkçe, yani yanıt bugünküyle aynı.
 *
 * Arka plan işleri (zamanlayıcı, bildirim, e-posta) alıcının dilini
 * `recipientLanguage` ile, müşteriye/üyeye giden iletiler işletmenin dilini
 * `accountLanguage` ile alır.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { effectiveLanguage, isPanelLanguage, PANEL_LANGUAGES, type PanelLanguage } from '../accounts/languages';
import type { PrismaService, Tx } from '../db/prisma.service';

export type { PanelLanguage as Lang } from '../accounts/languages';

/**
 * `Accept-Language` başlığından desteklenen ilk dil. Ağırlık (`q`) sırası
 * izlenir, eşit ağırlıkta yazılış sırası; `q=0` ve `*` yok sayılır.
 */
export function parseAcceptLanguage(header: string | string[] | undefined | null): PanelLanguage | null {
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const items = raw
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      let q = 1;
      for (const p of params) {
        const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
        if (m) q = Number(m[1]);
      }
      return { lang: tag.trim().toLowerCase().split(/[-_]/)[0], q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((x) => x.lang && x.lang !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const x of items) if (isPanelLanguage(x.lang)) return x.lang;
  return null;
}

/** Dış API yolu mu (`/v1/...`, önünde `/api` olabilir). */
export function isExternalApiPath(path: string | undefined): boolean {
  return typeof path === 'string' && /^(?:\/api)?\/v1(?:\/|$|\?)/.test(path);
}

// --- Hesabın varsayılan dili (kısa süreli önbellek) ---

const ACCOUNT_TTL_MS = 30_000;
const accountCache = new Map<string, { lang: PanelLanguage; at: number }>();

/** Hesabın dil ayarı değişince çağrılır. */
export function forgetAccountLanguage(accountId?: string) {
  if (accountId) accountCache.delete(accountId);
  else accountCache.clear();
}

function cachedAccountLanguage(accountId: string): PanelLanguage | undefined {
  const hit = accountCache.get(accountId);
  if (hit && Date.now() - hit.at < ACCOUNT_TTL_MS) return hit.lang;
  return undefined;
}

/** İşletmenin varsayılan dili (müşteriye/üyeye giden iletilerin dili). */
export async function accountLanguage(tx: Tx, accountId: string): Promise<PanelLanguage> {
  const cached = cachedAccountLanguage(accountId);
  if (cached) return cached;
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { defaultLanguage: true, languages: true } });
  const lang = account ? effectiveLanguage(account) : 'tr';
  accountCache.set(accountId, { lang, at: Date.now() });
  return lang;
}

/**
 * Bildirim/e-posta alıcısının dili: üyeliğinde seçtiği dil (hesapta açıksa),
 * yoksa hesabın varsayılanı, o da yoksa Türkçe. Üyelik `membershipId` ya da
 * `userId` ile bulunur.
 */
export async function recipientLanguage(
  tx: Tx,
  who: { accountId: string; membershipId?: string | null; userId?: string | null },
): Promise<PanelLanguage> {
  const account = await tx.account.findUnique({ where: { id: who.accountId }, select: { defaultLanguage: true, languages: true } });
  if (!account) return 'tr';
  let own: string | null | undefined = null;
  if (who.membershipId) {
    own = (await tx.membership.findFirst({ where: { id: who.membershipId, accountId: who.accountId }, select: { language: true } }))?.language;
  } else if (who.userId) {
    own = (await tx.membership.findFirst({ where: { userId: who.userId, accountId: who.accountId }, select: { language: true } }))?.language;
  }
  return effectiveLanguage(account, own);
}

/** Birden çok alıcının dili tek sorguda: `userId → dil`. */
export async function recipientLanguages(tx: Tx, accountId: string, userIds: readonly string[]): Promise<Map<string, PanelLanguage>> {
  const out = new Map<string, PanelLanguage>();
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { defaultLanguage: true, languages: true } });
  if (!account) {
    for (const id of userIds) out.set(id, 'tr');
    return out;
  }
  const rows = userIds.length
    ? await tx.membership.findMany({ where: { accountId, userId: { in: [...userIds] } }, select: { userId: true, language: true } })
    : [];
  const own = new Map(rows.map((r) => [r.userId, r.language]));
  for (const id of userIds) out.set(id, effectiveLanguage(account, own.get(id)));
  return out;
}

// --- İstek bağlamı ---

interface LanguageRequest {
  headers: Record<string, string | string[] | undefined>;
  originalUrl?: string;
  url?: string;
  access?: { accountId?: string };
}

interface LanguageState {
  req: LanguageRequest;
  db?: PrismaService;
  resolved?: PanelLanguage;
}

const languageStorage = new AsyncLocalStorage<LanguageState>();

/** Ara katman: isteği dil bağlamına koyar (bkz. `response-language.ts`). */
export function runWithRequestLanguage<T>(req: LanguageRequest, db: PrismaService | undefined, fn: () => T): T {
  return languageStorage.run({ req, db }, fn);
}

/**
 * Hesaba bakmadan çözülebiliyorsa dil, değilse `undefined` (hesap
 * varsayılanı gerekir ve önbellekte yok).
 */
export function requestLanguageSync(req: LanguageRequest): PanelLanguage | undefined {
  const header = parseAcceptLanguage(req.headers['accept-language']);
  if (header) return header;
  if (isExternalApiPath(req.originalUrl ?? req.url)) return 'tr';
  const accountId = req.access?.accountId;
  if (!accountId) return 'tr';
  return cachedAccountLanguage(accountId);
}

/** İsteğin dili (gerekirse hesabın varsayılanı okunur). */
export async function resolveRequestLanguage(req: LanguageRequest, db?: PrismaService): Promise<PanelLanguage> {
  const sync = requestLanguageSync(req);
  if (sync) return sync;
  const accountId = req.access!.accountId!;
  if (!db) return 'tr';
  try {
    return await db.run({ accountId }, (tx) => accountLanguage(tx, accountId));
  } catch {
    return 'tr';
  }
}

/**
 * Şu anki isteğin dili. Dışa aktarım uçları başlık ve sabit metinler için
 * kullanır. İstek dışında (zamanlayıcı) Türkçe döner; orada
 * `recipientLanguage`/`accountLanguage` kullanılır.
 */
export async function requestLanguage(): Promise<PanelLanguage> {
  const state = languageStorage.getStore();
  if (!state) return 'tr';
  if (state.resolved) return state.resolved;
  state.resolved = await resolveRequestLanguage(state.req, state.db);
  return state.resolved;
}

/**
 * Şu anki isteğin dili, beklemeden: yanıt satırlarını kuran eşzamanlı kod için.
 * Dil ancak hesabın ayarından bulunabiliyorsa önce `prepareLanguage`
 * beklenmiş olmalıdır; yoksa Türkçe döner.
 */
export function currentLanguage(): PanelLanguage {
  const state = languageStorage.getStore();
  if (!state) return 'tr';
  return state.resolved ?? requestLanguageSync(state.req) ?? 'tr';
}

/** `currentLanguage` için hesabın dilini açık işlemin içinde okur (ikinci bağlantı açmaz). */
export async function prepareLanguage(tx: Tx): Promise<void> {
  const state = languageStorage.getStore();
  if (!state || state.resolved || requestLanguageSync(state.req)) return;
  state.resolved = await accountLanguage(tx, state.req.access!.accountId!);
}

export const SUPPORTED_LANGUAGES = PANEL_LANGUAGES;
