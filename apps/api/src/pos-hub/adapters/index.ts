import { goposAdapter } from './gopos';
import { kardoAdapter } from './kardo';
import type { PullAdapter } from './types';

/** Çekme adaptörleri. Yeni kasa markası buraya eklenir. */
export const ADAPTERS: Record<string, PullAdapter<any, any>> = {
  KARDO: kardoAdapter,
  GOPOS: goposAdapter,
};

export function getAdapter(key: string | null | undefined): PullAdapter<any, any> | undefined {
  return key ? ADAPTERS[key] : undefined;
}

export function adapterList() {
  return Object.values(ADAPTERS).map((a) => ({ key: a.key, label: a.label, note: a.note }));
}
