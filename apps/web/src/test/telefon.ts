import { afterEach, beforeEach } from 'vitest';

/** Bu `describe` içindeki ekranlar telefon genişliğinde çizilir. */
export function telefonGenisligi() {
  const original = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = original;
  });
}
