/** Kişi sayısının kadın, erkek ve çocuk ayrımı (docs/sozlesme/kisi-dagilimi.md). */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

export interface GuestMix { women: number; men: number; children: number }

/** Veritabanındaki değerin tipli hâli; ayrım yoksa null. */
export const guestMixOf = (v: unknown): GuestMix | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as GuestMix) : null);

/** İstekteki ayrım ve toplamı. Ekran ayrıca toplam gönderdiyse ikisi aynı olmalıdır. */
export function readGuests(input: { women: number; men: number; children?: number }, count?: number | null): { mix: GuestMix; count: number } {
  const mix = { women: input.women, men: input.men, children: input.children ?? 0 };
  const total = mix.women + mix.men + mix.children;
  if (!total || (count !== undefined && count !== total)) throw new BadRequestException({ statusCode: 400, code: 'POS_GUEST_MIX_INVALID', message: tmsg('Kadın, erkek ve çocuk sayısının toplamı kişi sayısına eşit olmalı.') });
  return { mix, count: total };
}

/** Birleşen iki adisyonun ayrımı. Kişisi olup ayrımı olmayan taraf varsa toplam bilinmez. */
export function mergeGuests(a: { guestCount: number | null; guestMix: unknown }, b: { guestCount: number | null; guestMix: unknown }): GuestMix | null {
  const known = [a, b].filter((t) => t.guestCount).map((t) => guestMixOf(t.guestMix));
  if (!known.length || known.some((m) => !m)) return null;
  return known.reduce<GuestMix>((s, m) => ({ women: s.women + m!.women, men: s.men + m!.men, children: s.children + m!.children }), { women: 0, men: 0, children: 0 });
}
