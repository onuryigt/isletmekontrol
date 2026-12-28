import { useCallback, useRef } from 'react';

/** Aynı içerik yeniden denenirse aynı kimlik gider (yanıtı kaybolan istek ikinci kez yazılmaz); içerik değişince yenisi üretilir. */
export function useRequestId() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return useCallback((body: object) => {
    const key = JSON.stringify(body);
    if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
    return last.current.id;
  }, []);
}
