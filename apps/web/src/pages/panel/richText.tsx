import { Fragment, type ReactNode } from 'react';

const MARK = '\u0000';

/** Çeviriye konacak işaret: `t('… {adres} …', { adres: slot('adres') })`. */
export const slot = (name: string) => `${MARK}${name}${MARK}`;

/**
 * Çevrilmiş cümledeki işaretlerin yerine öğe koyar (kalın değer, bağlantı).
 * Cümle tek anahtar olarak çevrilir; dil söz dizimini değiştirse de öğe doğru yere düşer.
 */
export function rich(text: string, nodes: Record<string, ReactNode>) {
  return <>{text.split(MARK).map((part, i) => (i % 2 ? <Fragment key={i}>{nodes[part]}</Fragment> : part))}</>;
}
