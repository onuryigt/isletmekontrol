/**
 * Canlı bildirim (docs/sozlesme/canli-bildirim.md): akış yalnız "bir şey oldu"
 * der; metin her zaman `GET /notifications` yanıtından okunur. Dakikalık sayaç
 * yoklaması durur; akış ona ektir.
 */
import { type Query, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import type { NotificationItem, NotificationList } from '../api/types';
import { connectLive } from '../pages/pos/liveStream';
import { useSession } from './session';

const LATEST = '/notifications?limit=5&unread=true';
/** Aynı anda ekranda duran kısa mesaj sayısı; fazlası zilde kalır. */
export const MAX_TOASTS = 3;

/** Değişen konuya göre tazelenecek sorguların ilk anahtarı. Yalnız ekranda açık olanlar yeniden okunur. */
export const TOPIC_KEYS: Record<string, readonly string[]> = {
  LEAVES: ['leaves', 'leaves-mine', 'leave-balances', 'weekly-offs'],
  SHIFTS: ['shifts', 'shift-requests', 'shift-requests-mine', 'open-shifts', 'open-shifts-available'],
  REPORTS: ['report-files'],
  FINANCE: ['invoice-batches'],
  ASSISTANT_REPLIES: ['ai-conversations', 'ai-conversation', 'ai-unread'],
  TASKS: ['tasks'],
  INSPECTIONS: ['inspections', 'inspection', 'inspection-my'],
};
const COMPLAINT_PATH = /^(complaints|delivery\/[^/]+\/(report|feedback-forms))/;

export function topicMatches(topics: readonly string[], query: Pick<Query, 'queryKey'>): boolean {
  const [name, , path] = query.queryKey;
  if (topics.some((t) => TOPIC_KEYS[t]?.includes(String(name)))) return true;
  return topics.includes('COMPLAINTS') && name === 'pos6' && COMPLAINT_PATH.test(String(path));
}

/** İlk okumadan sonra düşen, daha önce gösterilmemiş bildirimler; eskiden yeniye. */
export function freshItems(items: readonly NotificationItem[], seen: ReadonlySet<string>, since: string): NotificationItem[] {
  return items.filter((n) => !n.read && !seen.has(n.id) && n.createdAt > since).reverse();
}

/** Sunucunun yeni bildirim uçlarını tanıyıp tanımadığı (`next` anahtarı) ve sayfa açılırken var olanlar. */
export function useNoticeStart() {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['notice-start', accountId],
    queryFn: () => api.get<NotificationList>(LATEST),
    enabled: !!accountId,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}
/**
 * Gösterilenler zilden uzun yaşar: personel ana sayfasından çıkıp dönünce zil yeniden
 * kurulur, eski bildirim yeniden çıkmamalı. Başlangıç yanıtıyla birlikte gider (çıkışta `qc.clear()`).
 */
const SEEN = new WeakMap<NotificationList, Set<string>>();
function seenOf(start: NotificationList): Set<string> {
  let ids = SEEN.get(start);
  if (!ids) SEEN.set(start, (ids = new Set(start.items.map((n) => n.id))));
  return ids;
}
export const supportsLive = (start: NotificationList | undefined) => !!start && 'next' in start;

const visible = () => document.visibilityState !== 'hidden';

export function useLiveNotices() {
  const { api, token, accountId, fetchImpl, view } = useSession();
  const qc = useQueryClient();
  const start = useNoticeStart();
  const [toasts, setToasts] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(visible);
  const started = start.data;
  const on = supportsLive(start.data) && !view;

  // Arka plandaki sekme bağlantı tutmaz; öne gelince bağlanıp arada düşeni okur.
  useEffect(() => {
    const sync = () => setOpen(visible());
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => () => setToasts([]), [accountId]);

  const refresh = useCallback(
    () => Promise.all([qc.invalidateQueries({ queryKey: ['notifications-count'] }), qc.invalidateQueries({ queryKey: ['notifications'] })]),
    [qc],
  );

  useEffect(() => {
    if (!on || !open || !token || !accountId || !started) return;
    const seen = seenOf(started);
    const since = started.items[0]?.createdAt ?? '';
    let stopped = false;
    const check = async () => {
      void refresh();
      try {
        const list = await api.get<NotificationList>(LATEST);
        if (stopped) return;
        const fresh = freshItems(list.items, seen, since);
        list.items.forEach((n) => seen.add(n.id));
        if (fresh.length) setToasts((now) => [...now, ...fresh].slice(-MAX_TOASTS));
      } catch {
        /* sayaç yoklaması sürüyor; zilde görünür */
      }
    };
    const stop = connectLive({
      fetchImpl,
      path: '/notifications/stream',
      headers: () => ({ Authorization: 'Bearer ' + token, 'X-Account-Id': accountId }),
      onStatus: () => undefined,
      onFatal: () => undefined,
      onEvent: (e) => {
        if (e.type === 'notification' || e.type === 'hello') void check();
        if (e.type === 'resync') {
          void check();
          void qc.invalidateQueries({ predicate: (q) => topicMatches([...Object.keys(TOPIC_KEYS), 'COMPLAINTS'], q) });
        }
        const topics = (e as { topics?: unknown }).topics;
        if (e.type === 'changed' && Array.isArray(topics)) void qc.invalidateQueries({ predicate: (q) => topicMatches(topics.map(String), q) });
      },
      onReconnected: () => void qc.invalidateQueries({ predicate: (q) => topicMatches([...Object.keys(TOPIC_KEYS), 'COMPLAINTS'], q) }),
    });
    return () => {
      stopped = true;
      stop();
    };
  }, [on, open, api, token, accountId, fetchImpl, qc, refresh, started]);

  const drop = useCallback((id: string) => setToasts((now) => now.filter((n) => n.id !== id)), []);
  return { toasts, drop };
}
