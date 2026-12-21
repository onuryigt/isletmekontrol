import { Fragment, type ReactNode } from 'react';

/** Yer tutucusu `⟦ad⟧` işaretiyle verilmiş cümlede işaretleri öğeyle (kalın tutar, bağlantı) değiştirir.
 *  Böylece cümle tek çeviri anahtarı kalır, diller söz dizimini değiştirebilir:
 *  `richText(t('Ciro {once} yerine {sonra} olurdu', { once: mark('once'), sonra: mark('sonra') }), { once: <b>…</b>, sonra: <b>…</b> })` */
export const mark = (name: string) => `⟦${name}⟧`;

export function richText(sentence: string, parts: Record<string, ReactNode>): ReactNode {
  return (
    <>
      {sentence.split(/⟦(\w+)⟧/).map((piece, i) => (i % 2 ? <Fragment key={i}>{parts[piece]}</Fragment> : piece))}
    </>
  );
}
