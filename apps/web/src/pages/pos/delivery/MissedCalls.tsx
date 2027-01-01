import { useState } from 'react';

import { WEEKDAY_LONG } from '../../../lib/availability';
import { currentLocale, dateFormat, t } from '../../../i18n';
import { useRead } from './shared';
import type { Client } from './types';

export interface MissedCallReport {
  days: number; from: string; /** Süren siparişi için arayanlar (`existing`) dışında kalan aramalar. */ calls: number; existing: number; lost: number;
  /** Sipariş vermeyenlerden daha önce sipariş vermiş olanlar. */
  lostKnown: number;
  worst: { kind: 'HOUR' | 'DAY'; key: string; total: number; lost: number }[];
}

const hour = (n: number) => String(n % 24).padStart(2, '0') + ':00';
const num = (n: number) => n.toLocaleString(currentLocale());
const pct = (n: number, all: number) => num(Math.round((n * 100) / Math.max(1, all)));

/** Son 30 günde siparişe dönmeyen telefon aramaları. İstenince okunur. */
export function MissedCalls({ api }: { api: Client }) {
  const [open, setOpen] = useState(false);
  const { data, error, refresh } = useRead<MissedCallReport>(api, open ? '/caller/missed' : null);
  return <section className="stack" aria-labelledby="missed-calls"><h3 id="missed-calls">{t('Siparişe dönmeyen aramalar')}</h3>
    {!open && <><p className="hint">{t('Arayanların kaçından sipariş gelmediğini ve bunun en çok hangi saatte olduğunu gösterir.')}</p>
      <div><button type="button" onClick={() => setOpen(true)}>{t('Göster')}</button></div></>}
    {error && <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{t('Yeniden dene')}</button></p>}
    {open && !data && !error && <p role="status">{t('Yükleniyor…')}</p>}
    {data && !data.calls && !data.existing && <p>{t('Henüz sonuçlanan arama yok. Her arama 24 saat sonra buraya eklenir.')}</p>}
    {data && data.calls + data.existing > 0 && <>
      {data.calls > 0 && <p><strong>{t('{calls} aramanın {lost} tanesinden 24 saat içinde sipariş gelmedi (%{pct}).', { calls: num(data.calls), lost: num(data.lost), pct: pct(data.lost, data.calls) })}</strong>
        {data.lostKnown > 0 && ' ' + t('Bunların {n} tanesi daha önce sipariş vermiş müşteri.', { n: num(data.lostKnown) })}</p>}
      {data.existing > 0 && <p>{t('{n} arama, son üç saatte siparişi olan numaralardan geldi; yukarıdaki sayıya girmez.', { n: num(data.existing) })}</p>}
      {data.worst.length > 0 && <><h4 id="missed-worst">{t('Siparişe en az dönen zamanlar')}</h4>
        <ul aria-labelledby="missed-worst" style={{ margin: 0 }}>{data.worst.map((w) => <li key={w.kind + w.key}>
          {w.kind === 'DAY' ? t(WEEKDAY_LONG[Number(w.key)]) : t('Saat {bas} ile {son} arası', { bas: hour(Number(w.key)), son: hour(Number(w.key) + 1) })}
          {': '}{t('{total} aramanın {lost} tanesinden sipariş gelmedi', { total: num(w.total), lost: num(w.lost) })}</li>)}</ul></>}
      <p>{t('Telefonda konuşulmuş olabilir: program telefonun açılıp açılmadığını bilmez. Müşterisi ya da telefonu yazılmadan girilen sipariş de aramayla eşleşmez.')}</p>
      <small>{t('{tarih} tarihinden bu yana, en çok {n} gün.', { tarih: dateFormat({ dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(data.from)), n: data.days })} {t('Yarım saat içinde art arda gelen aramalar bir kez sayılır; son 24 saat girmez.')}</small>
    </>}
  </section>;
}
