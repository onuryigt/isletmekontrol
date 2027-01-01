import { useState } from 'react';

import { currentLocale, t } from '../../../i18n';
import { useRead } from './shared';
import type { Client } from './types';

interface Advice {
  days: number; limit: number; tours: number; skipped: number;
  /** Bir paketin yolda kaldığı olağan süre ve "uzun" sayılan süre (dakika). */
  usual: number | null; long: number | null;
  sizes: { /** 5: beş ve daha çok. */ size: number; tours: number; minutes: number; long: number }[];
  advice: { limit: number; tours: number; long: number; otherTours: number; otherLong: number } | null;
}
const num = (n: number) => n.toLocaleString(currentLocale());

/** Kurye kaç paketle çıkınca paketler yolda uzun kalıyor; istenince okunur. Sayıyı yalnız alana yazar, kaydetmez. */
export function CourierLimitAdvice({ api, saved, onUse }: { api: Client; /** Kayıtlı sınır; 0: yok. */ saved: number; onUse: (limit: number) => void }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState<number>();
  const { data: r, error, refresh } = useRead<Advice>(api, open ? '/courier-deliveries/limit' : null);
  if (!open) return <div><button type="button" onClick={() => setOpen(true)}>{t('Kuryeye kaç paket verelim?')}</button></div>;
  const a = r?.advice;
  return <section className="stack rule" aria-labelledby="courier-limit"><h3 id="courier-limit">{t('Kuryeye kaç paket verelim?')}</h3>
    {error && <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{t('Yeniden dene')}</button></p>}
    {!r && !error && <p role="status">{t('Yükleniyor…')}</p>}
    {r && !r.tours && <p>{t('Son {n} günde süresi ölçülebilen kurye turu yok.', { n: r.days })}</p>}
    {r && r.tours > 0 && <>
      {a && saved > 0 && saved < a.limit ? <p>{t('Kayıtlı sınırınız {n}. Kayıtlarda yol {m} paketten sonra uzuyor; kuryeniz azsa sınırı {m} pakete kadar artırabilirsiniz.', { n: num(saved), m: num(a.limit) })}</p> : a && saved === a.limit ? <p>{t('Kayıtlı sınırınız ({n}) kayıtlarınıza uyuyor: daha çok paketle çıkılan turlarda paketler yolda uzun kalıyor.', { n: num(saved) })}</p> : a ? <>
        <p><strong>{t('Kurye başına en çok {n} paket deneyin.', { n: num(a.limit) })}</strong> {t('{n} ve daha çok paketle çıkılan {tours} turun {long} tanesinde paketler yolda uzun kaldı; daha az paketle çıkılan {other} turda bu sayı {otherLong}.', { n: num(a.limit + 1), tours: num(a.tours), long: num(a.long), other: num(a.otherTours), otherLong: num(a.otherLong) })}</p>
        <div><button type="button" onClick={() => { onUse(a.limit); setUsed(a.limit); }}>{t('Sınıra {n} yaz', { n: num(a.limit) })}</button></div>
        {used !== undefined && <p role="status">{t('Sınır alana yazıldı. Geçerli olması için şube kurallarını kaydedin.')}</p>}
        <p className="hint">{t('Sınır düşünce paketler dükkânda daha uzun kurye bekleyebilir. Kuryeniz azsa önce birkaç gün deneyin.')}</p>
      </> : <p>{t('Paket sayısı arttıkça yolun belirgin uzadığını gösteren yeterli kayıt yok; sınırı değiştirmeniz gerekmiyor.')}</p>}
      <div className="scroll" role="region" aria-label={t('Paket sayısına göre yol süresi')} tabIndex={0}><table aria-label={t('Paket sayısına göre yol süresi')}>
        <thead><tr>{[t('Turdaki paket'), t('Kurye turu'), t('Yolda geçen süre'), t('Uzun süren tur')].map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{r.sizes.map((x) => <tr key={x.size}><td>{x.size === 5 ? t('5 ve üstü') : num(x.size)}</td><td>{num(x.tours)}</td><td>{t('{n} dk', { n: x.minutes })}</td><td>{num(x.long)}</td></tr>)}</tbody>
      </table></div>
      <small>{t('Son {n} gün. On dakika içinde birlikte yola çıkan paketler bir turdur. Paketleri yolda ortalama {long} dakikadan uzun kalan tur uzun sayılır (az paketli turda olağan süre {usual} dk). Kalabalık turlar aynı saatte çıkan az paketli turlarla da karşılaştırılır.', { n: r.days, long: r.long!, usual: r.usual! })}
        {r.skipped > 0 && ' ' + t('Teslimi toplu işaretlenen {n} tur sayılmadı.', { n: num(r.skipped) })}</small>
    </>}
  </section>;
}
