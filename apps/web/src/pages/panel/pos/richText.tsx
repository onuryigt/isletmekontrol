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

/** Seçenek sözlüğünün değerlerini çevirir (anahtarlar aynı kalır); seçenekleri ham çizen ortak bileşenlere verilir. */
export function translatedOptions<K extends string>(options: Record<K, string>, translate: (text: string) => string): Record<K, string> {
  return Object.fromEntries(Object.entries(options).map(([k, v]) => [k, translate(v as string)])) as Record<K, string>;
}
