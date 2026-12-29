// QR görüşlerinde "görüldü" işareti (docs/sozlesme/qr-gorus-goruldu.md). Alanlar yoksa sunucu eskidir ve hiçbir şey çizilmez.
import { useState } from 'react';
import { errorText } from '../../../components/common';
import { t as translate } from '../../../i18n';
import { panelWhen as when, type Client } from './types';

export type SeenMark = { seenAt?: string | null; seenBy?: string | null };
type Reply = { updated: number; unseen: number; items: ({ id: string } & SeenMark)[] };
/** Sunucunun tek istekte kabul ettiği en çok görüş. */
const CHUNK = 2000;

export function useSeen(api: Client, refresh: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  /** `asOf` listenin okunduğu andır: misafirin sonradan değiştirdiği yanıt görüldü sayılmaz. */
  async function mark(ids: string[], asOf: string | undefined, seen = true) {
    setBusy(true); setError(''); setNotice('');
    let changed = 0;
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const r = await api.post<Reply>('/feedback/seen', { ids: ids.slice(i, i + CHUNK), asOf, ...(seen ? {} : { seen: false }) });
        if (seen) changed += r.items.filter(x => !x.seenAt).length;
      }
      if (changed) setNotice(translate('{n} görüş işaretlenmedi: misafir yanıtını bu arada değiştirdi. Yeniden okuyun.', { n: changed }));
      else setNotice(seen ? translate('{n} görüş görüldü olarak işaretlendi.', { n: ids.length }) : translate('Görüş yeniden görülmemiş oldu.'));
    } catch (e) { setError(errorText(e)); }
    // Uzun listenin bir parçası işaretlenmiş olabilir; hata olsa da liste tazelenir.
    try { await refresh(); } finally { setBusy(false); }
  }
  return { busy, mark, message: <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</> };
}
export type Seen = ReturnType<typeof useSeen>;

/** Tek görüşün altındaki satır: kim ne zaman gördü ya da işaretleme düğmesi. */
export function SeenLine({ id, entry, timezone, asOf, seen }: { id?: string; entry: SeenMark; timezone: string; asOf?: string; seen: Seen }) {
  if (!id || entry.seenAt === undefined) return null;
  return <div className="row">
    {entry.seenAt
      ? <><small>{translate('Görüldü')} · {entry.seenBy && <><bdi>{entry.seenBy}</bdi> · </>}{when(entry.seenAt, timezone)}</small>
        <button type="button" disabled={seen.busy} onClick={() => void seen.mark([id], asOf, false)}>{translate('Görülmedi yap')}</button></>
      : <><span className="tag">{translate('Yeni|görüş')}</span>
        <button type="button" disabled={seen.busy} onClick={() => void seen.mark([id], asOf)}>{translate('Görüldü yap')}</button></>}
  </div>;
}

/** Listede görülmemiş görüş varsa hepsini birlikte işaretler. */
export function SeenAll({ rows, asOf, seen }: { rows: ({ id?: string } & SeenMark)[]; asOf?: string; seen: Seen }) {
  const ids = rows.flatMap(r => r.id && r.seenAt === null ? [r.id] : []);
  return ids.length ? <button type="button" disabled={seen.busy} onClick={() => void seen.mark(ids, asOf)}>{translate('Listedekileri görüldü yap ({n})', { n: ids.length })}</button> : null;
}
