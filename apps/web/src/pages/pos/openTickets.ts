import type { Ticket } from '../../lib/pos';
import type { LiveHub } from './floorHooks';
import type { PosApi } from './posApi';

export const OPEN_PAGE_SIZE = 100;

/** Liste eksikse görünmeyen hesapları kapanmış saymamak için hiç kaydetme. */
export async function readOpenTickets(api: Pick<PosApi, 'listTickets'>, current: () => boolean): Promise<Ticket[] | null> {
  // Sayfalar kaydıysa bir kez baştan oku. Eski sunucu skip'i yok sayarsa döngüye girme.
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows: Ticket[] = [];
    const ids = new Set<string>();
    while (current() && rows.length <= 100_000) {
      const page = rows.length
        ? await api.listTickets('OPEN', { q: '', sort: 'NEWEST', skip: rows.length })
        : await api.listTickets('OPEN');
      if (!current()) return null;
      if (page.some(row => ids.has(row.id))) break;
      for (const row of page) ids.add(row.id);
      rows.push(...page);
      if (page.length < OPEN_PAGE_SIZE) return rows;
    }
  }
  return null;
}

/** Salon ve satış ekranı aynı sıklıkta güncel kopya tutar. */
export function watchOpenTickets(live: LiveHub, read: () => Promise<void>) {
  void read();
  const poll = setInterval(() => void read(), 30_000);
  let soon: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = live.subscribe(event => {
    if (soon || (event.type !== 'ticket' && event.type !== 'reconnected')) return;
    soon = setTimeout(() => {
      soon = undefined;
      void read();
    }, 120);
  });
  return () => {
    clearInterval(poll);
    unsubscribe();
    clearTimeout(soon);
  };
}
