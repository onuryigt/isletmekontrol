/**
 * POS-3: adisyonun düzenleme kirası (kilit). Ekranda açık adisyon için kira
 * alınır ve 4 sn'de bir yenilenir (sunucuda 60 sn). Başka personel
 * düzenliyorsa ekran salt okunur olur ve kimin, hangi terminalde
 * düzenlediği gösterilir; yetkili kişi "Devral" ile alır. Adisyondan
 * çıkınca kira bırakılır. Devralma bildirimi canlı akıştan gelir.
 *
 * POS-10a: kesikken kira yerelde tutulur (salt okunura düşülmez; yenileme
 * denenmez); bağlantı gelince hemen yeniden alınır. Bu arada başka cihaz
 * almışsa salt okunur şeridi çıkar ve kuyruktaki işlemler çakışma ekranına
 * düşer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import type { Ticket } from '../../lib/pos';
import type { TicketLock } from '../../lib/posFloor';
import type { LiveHub } from './floorHooks';
import { useOfflineOptional } from './offline/OfflineContext';
import type { OfflineRuntime } from './offline/runtime';
import type { PosApi } from './posApi';

export const LEASE_RENEW_MS = 4_000;

export interface ReadOnlyReason {
  kind: 'locked' | 'taken' | 'device';
  name: string | null;
  terminalName: string | null;
  /** Kira aynı kişinin başka terminaline geçti. */
  sameStaff?: boolean;
}

export function lockedReason(err: unknown): ReadOnlyReason | null {
  if (err instanceof ApiError && err.code === 'TICKET_FISCAL_LOCKED') {
    return { kind: 'device', name: err.message, terminalName: null };
  }
  if (!(err instanceof ApiError) || err.code !== 'TICKET_LOCKED') return null;
  const lock = (err.details as { lock?: TicketLock } | undefined)?.lock;
  return { kind: 'locked', name: lock?.name ?? null, terminalName: lock?.terminalName ?? null };
}

// Kilidi bırakmak aynı zamanda mutfağa gönderir. Eski ekran, aynı masanın
// yeni düzenleme oturumunu yanlışlıkla kapatmamalı.
type Editor = {
  key: string;
  id: string;
  active: boolean;
  needsRelease: boolean;
  inheritedExit?: boolean;
  revokedAt?: number;
  lastAcquire?: number;
  pending: Set<Promise<unknown>>;
  sendingAfter?: number;
  phase: 'editing' | 'sending' | 'released';
};
function revoke(editor: Editor, generation: number) {
  editor.revokedAt = generation;
  editor.needsRelease = false;
  editor.inheritedExit = false;
}

const editors = new Map<string, Editor>();
// Kuyruk bildirimleri arasında aynı masaya tekrar girilip çıkılabilir.
const deferredExits = new WeakMap<OfflineRuntime, Map<string, () => void>>();
const closing = new Map<string, Promise<unknown>>();

// Ağda takılı kalan bir yenileme satış ekranını süresiz bekletmesin.
async function waitForLock(editor: Editor) {
  const pending = [...editor.pending];
  const previous = closing.get(editor.key);
  if (previous) pending.push(previous);
  const delay = new Promise(resolve => setTimeout(resolve, 500));
  if (!pending.length) return delay;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all([delay, ...pending.map(task => task.catch(() => undefined))]),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'))), LEASE_RENEW_MS * 2);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function unlock(api: PosApi, editor: Editor, off: { rt: OfflineRuntime } | null) {
  const staff = off?.rt.staff;
  const version = staff && off?.rt.engine.knownTicket(editor.id)?.version;
  const task = api.unlock(editor.id);
  closing.set(editor.key, task);
  try {
    const res = await task;
    // Bırakınca ürünler mutfağa gider. Ekran kapansa da kesinti kopyası bunu bilsin, yoksa kasa aynı fişi bir daha basar.
    if (res.hidden && res.ticket === null) {
      // Eski görevlinin geç yanıtı yeni oturumun yerel kopyasını silemez.
      if (staff && off && version != null) await off.rt.hideReleasedTicket(editor.id, staff, version);
    } else if (res.ticket) off?.rt.noteTicket(res.ticket);
    return res;
  }
  finally { if (closing.get(editor.key) === task) closing.delete(editor.key); }
}

/** Kilit kimsede değil ve gönderilmemiş ürün yok: sipariş kayıtlı. */
const alreadySaved = (t: Ticket | undefined) => !!t && t.lock === null && t.lines.length > 0 && t.lines.every((l) => l.sent === true);

function finishExit(api: PosApi, editor: Editor, off: { rt: OfflineRuntime } | null) {
  if (editor.active || editor.pending.size || editors.get(editor.key) !== editor) return;
  editors.delete(editor.key);
  if (!editor.inheritedExit && (!editor.needsRelease || off?.rt.conn.offline)) return;
  const release = () => void unlock(api, editor, off).catch(() => undefined);
  if (!off) return release();
  // Sunucu ürünsüz bırakılan masayı iptal eder. Ürün ya da ödeme kuyruktayken bırakma, kuyruğun bitmesini bekle.
  const outbox = off.rt.outbox;
  const waiting = () => outbox.forTicket(editor.id).some((e) => e.state !== 'conflict');
  if (!waiting()) {
    if (!off.rt.conn.offline) release();
    return;
  }
  const exits = deferredExits.get(off.rt) ?? new Map<string, () => void>();
  deferredExits.set(off.rt, exits);
  const stop = () => {
    unsubscribe();
    exits.delete(editor.key);
  };
  const unsubscribe = outbox.subscribe(() => {
    // Bu sırada aynı adisyon yeniden açıldıysa kilit artık yeni oturumundur.
    if (editors.has(editor.key)) return stop();
    if (waiting()) return;
    stop();
    if (!off.rt.conn.offline) release();
  });
  exits.set(editor.key, stop);
}

export function useLease(
  api: PosApi,
  ticket: Ticket | null,
  live: LiveHub,
  opts: { terminalId: string; onTicket(t: Ticket): void; onFatal(err: unknown): boolean; renewMs?: number },
) {
  const [readOnly, setReadOnly] = useState<ReadOnlyReason | null>(null);
  const [takingOver, setTakingOver] = useState(false);
  const id = ticket && ticket.status === 'OPEN' ? ticket.id : null;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const current = useRef<Editor | null>(null);
  const generation = useRef(0);
  const acquiring = useRef<number | undefined>(undefined);
  const held = useRef<string | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const off = useOfflineOptional();
  const offRef = useRef(off);
  offRef.current = off;
  const offlineRef = useRef(!!off?.offline);
  offlineRef.current = !!off?.offline;
  const connState = off?.conn.state;

  const acquire = useCallback(
    async (ticketId: string, takeover = false) => {
      const editor = current.current;
      if (!editor || editor.id !== ticketId || editor.phase !== 'editing' || offlineRef.current) return false;
      const request = ++generation.current;
      acquiring.current = request;
      editor.lastAcquire = request;
      let task: ReturnType<PosApi['lock']> | undefined;
      try {
        const previous = closing.get(editor.key);
        if (previous) {
          await previous.catch(() => undefined);
          if (request !== generation.current || offlineRef.current) return false;
        }
        task = api.lock(ticketId, takeover);
        editor.pending.add(task);
        const res = await task;
        // Devralma öncesinde yola çıkan yanıt, ekran kapansa da kilidi geri vermez.
        if (editor.revokedAt != null && request <= editor.revokedAt) return false;
        editor.inheritedExit = false;
        if (!editor.active) {
          editor.needsRelease = true;
          return false;
        }
        if (request !== generation.current) {
          // Gönderim önceki yenilemenin yanıtını beklerken çıkış olursa kilit yine bırakılmalı.
          if (editor.sendingAfter === request && request + 1 === generation.current) held.current = ticketId;
          return false;
        }
        held.current = ticketId;
        setReadOnly(null);
        optsRef.current.onTicket(res.ticket);
        return true;
      } catch (err) {
        const reason = lockedReason(err);
        if (reason && reason.kind !== 'device' && request === editor.lastAcquire) revoke(editor, request);
        if (request !== generation.current) return false;
        if (reason) {
          held.current = null;
          setReadOnly(reason);
          const fresh = (err as ApiError).details as { ticket?: Ticket } | undefined;
          if (fresh?.ticket) optsRef.current.onTicket(fresh.ticket);
          return false;
        }
        if (optsRef.current.onFatal(err)) return false;
        // Kapanmış adisyon ya da ağ hatası: kira alınamadı; komutlar sunucuda yine denetlenir.
        if (takeover) throw err;
        return false;
      } finally {
        if (task) editor.pending.delete(task);
        finishExit(api, editor, offRef.current);
        if (acquiring.current === request) acquiring.current = undefined;
      }
    },
    [api],
  );

  // Adisyon değişince kira al; çıkınca bırak.
  useEffect(() => {
    // Yeni satışa geçildi ya da hesap kapandı: önceki hesabın "başkası düzenliyor" kilidi ekranda kalmasın.
    if (!id) return setReadOnly(null);
    const editor: Editor = {
      key: JSON.stringify([opts.terminalId, id]), id, active: true,
      needsRelease: false, pending: new Set(), phase: 'editing',
    };
    const runtime = offRef.current?.rt;
    // Yeni kilit alınana kadar eski siparişi bırakma sorumluluğunu devral.
    // Ağ hatası kilidin başka birine geçtiği anlamına gelmez.
    const deferred = runtime && deferredExits.get(runtime)?.get(editor.key);
    editor.inheritedExit = !!deferred || editors.get(editor.key)?.inheritedExit;
    deferred?.();
    current.current = editor;
    editors.set(editor.key, editor);
    setReadOnly(null);
    void acquire(id);
    const renew = setInterval(() => {
      if (!readOnlyRef.current && !offlineRef.current && acquiring.current === undefined) void acquire(id);
    }, optsRef.current.renewMs ?? LEASE_RENEW_MS);
    return () => {
      generation.current++;
      clearInterval(renew);
      editor.active = false;
      current.current = null;
      if (held.current === id) editor.needsRelease = true;
      held.current = null;
      finishExit(api, editor, offRef.current);
    };
  }, [id, api, acquire, opts.terminalId]);

  // POS-10a: bağlantı geri geldi: kira hemen yeniden alınır (yerelde tutulan kira sunucuda düşmüş olabilir).
  const prevConn = useRef(connState);
  useEffect(() => {
    const was = prevConn.current;
    prevConn.current = connState;
    if (id && !readOnlyRef.current && was === 'offline' && connState && connState !== 'offline') void acquire(id);
  }, [connState, id, acquire]);

  // Devralındı: salt okunura düş.
  useEffect(
    () =>
      live.subscribe((e) => {
        if (e.type === 'takeover' && e.ticketId && e.ticketId === id && e.terminalId === optsRef.current.terminalId) {
          held.current = null;
          if (current.current) revoke(current.current, generation.current);
          generation.current++;
          setReadOnly({ kind: 'taken', name: e.byName ?? null, terminalName: e.byTerminalName ?? null, sameStaff: e.sameStaff });
        }
      }),
    [live, id],
  );

  const takeover = useCallback(async () => {
    if (!id || readOnlyRef.current?.kind === 'device') return;
    setTakingOver(true);
    try {
      await acquire(id, true);
    } finally {
      setTakingOver(false);
    }
  }, [id, acquire]);

  /** Komut TICKET_LOCKED ile reddedildiğinde. */
  const markLocked = useCallback((err: unknown) => {
    const reason = lockedReason(err);
    // Ekranda sunucudaki açık bir hesap yoksa (geç gelen yanıt) yalnız uyarı gösterilir, yeni satış kilitlenmez.
    if (reason && id) {
      generation.current++;
      if (reason.kind !== 'device') {
        held.current = null;
        if (current.current?.id === id) revoke(current.current, generation.current);
      }
      setReadOnly(reason);
    }
    return !!reason;
  }, [id]);

  // Son komutun ardından yenilemeyi durdur. Eski kilit yanıtı yeni oturuma taşınmaz.
  const sendOrder = useCallback(async (ticketId: string) => {
    const editor = current.current;
    if (!editor || editor.id !== ticketId || editor.phase !== 'editing') throw new ApiError(409, 'Gönderim durdu. Adisyonu yeniden açıp gönderilen ürünleri kontrol edin.', 'POS_LEASE_CHANGED');
    editor.phase = 'sending';
    editor.sendingAfter = acquiring.current;
    const request = ++generation.current;

    try {
      // Yenileme ağda bekliyorsa, bırakma isteğinin önüne geçmesine izin verme.
      await waitForLock(editor);
      if (request !== generation.current || current.current !== editor) throw new ApiError(409, 'Gönderim durdu. Adisyonu yeniden açıp gönderilen ürünleri kontrol edin.', 'POS_LEASE_CHANGED');
      // Yanıt beklerken ekran kapanırsa temizleme ikinci bir istek yollamasın.
      const beforeRelease = held.current;
      const inherited = editor.inheritedExit;
      editor.inheritedExit = false;
      held.current = null;
      const same = () => current.current === editor && generation.current === request;
      let saved: Awaited<ReturnType<PosApi['unlock']>>;
      try {
        saved = await unlock(api, editor, offRef.current);
        // Sunucu kilidi bırakmadıysa sipariş gitmemiştir; sonraki deneme yine istek göndermeli.
        // İlk isteğin yanıtı kaybolup istek yinelendiyse kilit zaten boştur ve bütün ürünler gönderilmiştir.
        if (!saved.hidden && !saved.released && !alreadySaved(saved.ticket)) throw new ApiError(409, 'Sipariş kayda geçmedi. Adisyonu yeniden açın.', 'POS_ORDER_NOT_SAVED');
      } catch (err) {
        // Yenilemeden önce çıkılırsa bu ekranın kendi kilidini bırakabilmesini sağla.
        // Devralınmış ya da değişmiş bir oturumun kilidine dokunma.
        if (same() && !lockedReason(err)) {
          held.current = beforeRelease;
          editor.inheritedExit = inherited;
        }
        throw err;
      }
      // Sipariş kayda geçti: ekran bu arada kapandıysa da sonuç başarılıdır, yalnız oturuma dokunulmaz.
      editor.phase = same() ? 'released' : 'editing';
      return saved.ticket;
    } catch (err) {
      editor.phase = 'editing';
      throw err;
    }
  }, [api, id]);

  // Aynı masada kalındığında satış ekranı açıkça yeni bir düzenleme başlatır.
  const retry = useCallback(() => {
    const editor = current.current;
    if (!id || editor?.id !== id || editor.phase === 'sending') return Promise.resolve(false);
    editor.phase = 'editing';
    return acquire(id);
  }, [id, acquire]);

  const release = useCallback(async () => {
    if (held.current) await sendOrder(held.current);
  }, [sendOrder]);

  const restoreReleased = useCallback(() => {
    if (current.current?.phase === 'released' && !readOnlyRef.current) void retry();
  }, [retry]);
  return { restoreReleased, sendOrder, readOnly, takingOver, takeover, markLocked, release, retry, local: !!id && !!off?.offline };
}
