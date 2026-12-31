import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import type { Client } from './types';

const EVERY_MS = 8000;
/** Bu süreden sonra yanıtlanmayan çağrı izlenmez. */
const STOP_MS = 30 * 60_000;
/** `/call` yanıtı; `watch` yoksa sunucu eskidir, çağrının durumu sorulmaz. */
export type CallReply = { id?: string; watch?: boolean };

/** Misafirin son çağrısını izler; garson görünce bir kez haber verir. Bağlantı kesilirse sormayı sürdürür. */
export function useCallSeen(api: Client, session: string, onSeen: () => void) {
  // Her yanıt yeni nesnedir: aynı çağrı yinelenince süre baştan başlar.
  const [call, watch] = useState<{ id: string }>();
  const notify = useRef(onSeen);
  notify.current = onSeen;
  useEffect(() => {
    if (!call) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const until = Date.now() + STOP_MS;
    const ask = async () => {
      try {
        const { seen } = await api.post<{ seen: boolean }>('/call-state', { session, id: call.id });
        if (!live) return;
        if (seen) { watch(undefined); return notify.current(); }
      } catch (e) {
        // Çağrı artık bulunmuyorsa ya da menü kapandıysa sormanın yararı yok.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) return;
      }
      if (live && Date.now() < until) timer = setTimeout(ask, EVERY_MS);
    };
    timer = setTimeout(ask, EVERY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [api, session, call]);
  return (reply: CallReply) => { if (reply?.watch && reply.id) watch({ id: reply.id }); };
}
