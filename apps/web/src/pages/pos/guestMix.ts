import type { GuestMix } from '../../lib/pos';

export type GuestMode = 'OFF' | 'ADULTS' | 'CHILD';
export type TableInfo = { guestCount: number | null; customerName: string | null; guests?: GuestMix | null };

export function guestMode(settings: object): GuestMode {
  const value = 'guestMix' in settings && settings.guestMix;
  return value === 'ADULTS' || value === 'CHILD' ? value : 'OFF';
}

export function guestTotal(mix: GuestMix) {
  return mix.women + mix.men + mix.children;
}
