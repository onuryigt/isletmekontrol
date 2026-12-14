import { useSyncExternalStore } from 'react';

const key = 'ik.pos.language';
function subscribe(listener: () => void) {
  window.addEventListener(key, listener);
  return () => window.removeEventListener(key, listener);
}
export function useLanguage() {
  const en = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) === 'en'; } catch { return false; }
  });
  return {
    en,
    tableState: (state: string, tr: string) => en ? ({ EMPTY: 'Free', OPEN: 'Open', WAITING: 'Waiting', DIRTY: 'Needs cleaning', BILL: 'Bill requested', PAYING: 'Paying' } as Record<string, string>)[state] ?? tr : tr,
    t: (tr: string, english: string) => en ? english : tr,
    toggle() {
      try { localStorage.setItem(key, en ? 'tr' : 'en'); } catch { return; }
      window.dispatchEvent(new Event(key));
    },
  };
}

export function localize<T extends { name: string; nameI18n?: Record<string, string> }>(items: T[], en: boolean): T[] {
  return en ? items.map(i => i.nameI18n?.en ? { ...i, name: i.nameI18n.en } : i) : items;
}
