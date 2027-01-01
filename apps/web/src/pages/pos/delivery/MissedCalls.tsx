import { useState } from 'react';

import { WEEKDAY_LONG } from '../../../lib/availability';
import { currentLocale, dateFormat, t } from '../../../i18n';
import { useRead } from './shared';
import type { Client } from './types';

export interface MissedCallReport {
  days: number; from: string; calls: number; missed: number; ordered: number; lost: number;
  /** Sipariş gelmeyenlerden daha önce sipariş vermiş olanlar. */
  lostKnown: number;
  worst: { kind: 'HOUR' | 'DAY'; key: string; total: number; missed: number }[];
}

const hour = (n: number) => String(n % 24).padStart(2, '0') + ':00';
const num = (n: number) => n.toLocaleString(currentLocale());
const pct = (n: number, all: number) => num(Math.round((n * 100) / Math.max(1, all)));

/** Son 30 günde kasada açılmayan telefonlar. İstenince okunur. */
export function MissedCalls({ api }: { api: Client }) {
  const [open, setOpen] = useState(false);
  const { data, error, refresh } = useRead<MissedCallReport>(api, open ? '/caller/missed' : null);
  return <section className="stack" aria-labelledby="missed-calls"><h3 id="missed-calls">{t('Kaçan telefonlar')}</h3>
    {!open && <><p className="hint">{t('Kaç aramanın açılmadığını, kaçının siparişe döndüğünü ve en çok hangi saatte kaçtığını gösterir.')}</p>
      <div><button type="button" onClick={() => setOpen(true)}>{t('Göster')}</button></div></>}
    {error && <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{t('Yeniden dene')}</button></p>}
    {open && !data && !error && <p role="status">{t('Yükleniyor…')}</p>}
    {data && !data.calls && <p>{t('Henüz sonuçlanan arama yok. Her arama 24 saat sonra buraya eklenir.')}</p>}
    {data && data.calls > 0 && <>
      <p><strong>{t('{calls} aramanın {missed} tanesi açılmadı (%{pct}).', { calls: num(data.calls), missed: num(data.missed), pct: pct(data.missed, data.calls) })}</strong></p>
      {data.missed > 0 && <p>{t('Açılmayanların {ordered} tanesi 24 saat içinde sipariş verdi, {lost} tanesinden sipariş gelmedi.', { ordered: num(data.ordered), lost: num(data.lost) })}
        {data.lostKnown > 0 && ' ' + t('Sipariş gelmeyenlerin {n} tanesi daha önce sipariş vermiş müşteri.', { n: num(data.lostKnown) })}</p>}
      {data.worst.length > 0 && <><h4 id="missed-worst">{t('En çok kaçan zamanlar')}</h4>
        <ul aria-labelledby="missed-worst" style={{ margin: 0 }}>{data.worst.map((w) => <li key={w.kind + w.key}>
          {w.kind === 'DAY' ? t(WEEKDAY_LONG[Number(w.key)]) : t('Saat {bas} ile {son} arası', { bas: hour(Number(w.key)), son: hour(Number(w.key) + 1) })}
          {': '}{t('{total} aramanın {missed} tanesi açılmadı', { total: num(w.total), missed: num(w.missed) })}</li>)}</ul>
        <p>{t('Bu zamanlarda telefona bakacak birini belirleyin.')}</p></>}
      <small>{t('{tarih} tarihinden bu yana, en çok {n} gün.', { tarih: dateFormat({ dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(data.from)), n: data.days })} {t('Kasada beş dakika içinde açılmayan ve yarım saatte siparişi girilmeyen arama kaçmış sayılır. Art arda aramalar bir kez sayılır; son 24 saat girmez.')}</small>
    </>}
  </section>;
}
