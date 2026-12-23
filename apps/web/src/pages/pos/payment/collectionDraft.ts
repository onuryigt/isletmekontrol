/**
 * Cari tahsilatın tekrarı (docs/pos-8.md "Cari tahsilatın tekrarı"). Taslak,
 * kesin yanıta kadar cari başına burada saklanır; kişi pencereyi kapatıp
 * dönse de aynı istek aynı kimlikle sürer.
 */
import { answerLost } from '../../../lib/safePost';
import { errorCode } from '../../../lib/posTicketOps';
import { newOpId, type PosApi } from '../posApi';

/** Cari yanıtının en üst düzeyindeki alanlar; eski sunucuda yoktur. */
export interface CollectCaps {
  acceptsRequestId?: boolean;
  acceptsSessionId?: boolean;
  drawerSessionId?: string | null;
}

export interface CollectContent {
  amount: number;
  discount?: number;
  method: string;
  note?: string;
}

export interface CollectDraft {
  content: CollectContent;
  /** Yoksa sunucu eskidir: tekrar koruması yok. */
  clientRequestId?: string;
  /** Kişinin formu açtığında gördüğü kasa. */
  sessionId?: string;
  /** `uncertain`: sonucu bilinmiyor. `till`: kasa değişti, onay bekliyor. */
  state: 'uncertain' | 'till';
}

export type CollectOutcome =
  | { kind: 'done'; otherTill: boolean }
  | { kind: 'uncertain' }
  /** Yanıt kayboldu, sunucu eski: ne sorulabilir ne güvenle yinelenir. */
  | { kind: 'unknown' }
  | { kind: 'till' }
  | { kind: 'reused' }
  | { kind: 'failed'; error: unknown };

interface Recorded {
  recorded: boolean;
  sessionId?: string | null;
}

const drafts = new Map<string, CollectDraft>();
/** Sonucu bir kez belirsiz kalan kimlik reddedilse de korunur: yolda kalan ilk istek ikinci kayıt açamaz. */
const keptIds = new Map<string, string>();

export const pendingCollection = (accountId: string) => drafts.get(accountId);
/** Kasa değişikliğini onaylamayan kişi tahsilattan vazgeçti; hiçbir şey yazılmamıştı. */
export const dropCollection = (accountId: string) => drafts.delete(accountId);
/** Testler için. */
export const forgetCollections = () => {
  drafts.clear();
  keptIds.clear();
};

export function newCollection(accountId: string, content: CollectContent, caps: CollectCaps): Omit<CollectDraft, 'state'> {
  return {
    content,
    ...(caps.acceptsRequestId ? { clientRequestId: keptIds.get(accountId) ?? newOpId() } : {}),
    ...(caps.acceptsSessionId && caps.drawerSessionId ? { sessionId: caps.drawerSessionId } : {}),
  };
}

/** Kasa değişikliği onaylandı: aynı kimlik, yeni kasa. */
export function acceptTill(draft: CollectDraft, caps: CollectCaps): Omit<CollectDraft, 'state'> {
  return { content: draft.content, clientRequestId: draft.clientRequestId, ...(caps.drawerSessionId ? { sessionId: caps.drawerSessionId } : {}) };
}

export async function sendCollection(api: PosApi, accountId: string, draft: Omit<CollectDraft, 'state'>): Promise<CollectOutcome> {
  const { content, clientRequestId, sessionId } = draft;
  const hold = (state: CollectDraft['state']) => drafts.set(accountId, { content, clientRequestId, sessionId, state });
  const done = (r?: Recorded): CollectOutcome => {
    drafts.delete(accountId);
    keptIds.delete(accountId);
    return { kind: 'done', otherTill: !!r?.sessionId && !!sessionId && r.sessionId !== sessionId };
  };
  const wasUncertain = drafts.get(accountId)?.state === 'uncertain';
  // Pencere istek sürerken kapanıp açılırsa da aynı taslakla karşılaşılır.
  if (clientRequestId) hold('uncertain');

  try {
    const res = await api.collect(accountId, { ...content, ...(clientRequestId ? { clientRequestId } : {}), ...(sessionId ? { sessionId } : {}) });
    if (!clientRequestId || !(res as { duplicate?: boolean } | undefined)?.duplicate) return done();
    return done(await api.collectionResult(clientRequestId).catch(() => undefined));
  } catch (err) {
    if (answerLost(err)) {
      // Eski sunucuda sonuç sorulamaz ve istek yinelenmez.
      if (!clientRequestId) return { kind: 'unknown' };
      keptIds.set(accountId, clientRequestId);
      const result = await api.collectionResult(clientRequestId).catch(() => undefined);
      return result?.recorded ? done(result) : { kind: 'uncertain' };
    }
    const code = errorCode(err);
    if (code === 'REQUEST_ID_REUSED') {
      done();
      return { kind: 'reused' };
    }
    if (code === 'POS_DRAWER_SESSION_CHANGED' && clientRequestId) {
      hold('till');
      return { kind: 'till' };
    }
    const status = (err as { status: number }).status;
    // Oturum, yetki ve sıklık hatası ilk isteğin yazılmadığını kanıtlamaz: taslak belirsiz kalır.
    if (!wasUncertain || status === 400 || status === 404 || status === 409) drafts.delete(accountId);
    return { kind: 'failed', error: err };
  }
}
