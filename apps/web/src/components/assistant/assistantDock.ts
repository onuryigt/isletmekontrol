/** Asistanın yanda açık kalma tercihi: kişiye ve hesaba özel, bu tarayıcıda saklanır. */
import { useCallback, useEffect, useState } from 'react';

import { useSession } from '../../lib/session';

export const DOCK_MIN = 416;
const STEP = 32;
/** Sol menü ile sayfanın sıkışmadan durduğu genişlik; asistan bundan yer almaz. */
const PAGE_MIN = 268 + 720;
/** Ekranın yarısından fazlasını da kaplamaz. */
export const dockMax = () => Math.max(DOCK_MIN, Math.floor(Math.min(window.innerWidth / 2, window.innerWidth - PAGE_MIN)));
export const clampDock = (w: number) => Math.round(Math.min(dockMax(), Math.max(DOCK_MIN, w)));

export interface DockPref { pinned: boolean; open: boolean; width: number }
const NONE: DockPref = { pinned: false, open: false, width: DOCK_MIN };

function read(key: string | null): DockPref {
  if (!key) return NONE;
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<DockPref> | null;
    return { pinned: v?.pinned === true, open: v?.open === true, width: Number.isFinite(v?.width) ? Number(v!.width) : DOCK_MIN };
  } catch {
    return NONE;
  }
}

export function useAssistantDock() {
  const { accountId, user } = useSession();
  const key = accountId && user ? `ik.assistant.dock.${accountId}.${user.id}` : null;
  const [state, setState] = useState(() => ({ key, pref: read(key) }));
  // Hesap değişince eski hesabın tercihi bir an bile kullanılmaz.
  const pref = state.key === key ? state.pref : read(key);
  const change = useCallback((patch: Partial<DockPref>) => setState((s) => {
    const next = { ...(s.key === key ? s.pref : read(key)), ...patch };
    try {
      if (key) localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Tarayıcı saklamaya izin vermezse tercih bu oturumda kalır.
    }
    return { key, pref: next };
  }), [key]);
  return { pref, change };
}

/** Sayfa içeriği asistanın yanında daralsın diye genişlik CSS değişkeninde durur (PanelLayout okur). */
export function useDockSpace(width: number | null) {
  useEffect(() => {
    const root = document.documentElement;
    if (width === null) return;
    root.style.setProperty('--assistant-dock', `${width}px`);
    return () => { root.style.removeProperty('--assistant-dock'); };
  }, [width]);
}

/** Klavyeyle genişlik: panel sağda durduğu için sol ok büyütür (sağdan sola dillerde tersi). */
export function dockKey(key: string, width: number): number | null {
  const grow = document.documentElement.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  if (key === grow) return clampDock(width + STEP);
  if (key === 'ArrowLeft' || key === 'ArrowRight') return clampDock(width - STEP);
  if (key === 'Home') return DOCK_MIN;
  if (key === 'End') return dockMax();
  return null;
}
