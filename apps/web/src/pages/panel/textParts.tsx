import { Fragment, type ReactNode } from 'react';

/**
 * Çevrilmiş cümledeki `{ad}` yer tutucularını öğelerle (kalın yazı, bağlantı,
 * kod) değiştirir. Cümle tek anahtar olarak çevrilir; diller söz dizimini
 * değiştirse de parçalar doğru yere düşer. Karşılığı verilmeyen yer tutucu
 * olduğu gibi kalır.
 *
 *   withParts(t('{n} fiş {baglanti} sayfasından alınır.', { n }), { baglanti: <Link>…</Link> })
 */
export function withParts(sentence: string, parts: Record<string, ReactNode>): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of sentence.matchAll(/\{(\w+)\}/g)) {
    if (!(m[1] in parts)) continue;
    out.push(sentence.slice(last, m.index));
    out.push(<Fragment key={out.length}>{parts[m[1]]}</Fragment>);
    last = m.index! + m[0].length;
  }
  out.push(sentence.slice(last));
  return <>{out}</>;
}
