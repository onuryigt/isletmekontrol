import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { ConfirmDialog, errorText, Loading } from '../../../components/common';
import { answerLost } from '../../../lib/safePost';
import { t } from '../../../i18n';
import { tlInput } from '../../../lib/finance';
import { fmtMoney, fmtPct } from '../../../lib/format';
import { readKurus } from '../../../lib/numberInput';
import { TAX_CHOICES } from '../../../lib/posPanel';
import { searchKey } from '../../../lib/searchKey';
import { useRead } from './shared';
import type { Client } from './types';

/** `minimum` boşsa (`null`) şubenin en az sepeti geçer. Tutarlar kuruş ve KDV dahildir. */
export type Zone = { id: string; name: string; neighborhoods: string[]; /** Mahallesi başka bölgede yazmayan bütün adresler. */ everywhere?: boolean; minimum: number | null; fee: number; taxRateBp: number; active: boolean; sortOrder: number };
export type ZoneClient = Client & { put<T>(path: string, body: unknown): Promise<T>; delete<T>(path: string): Promise<T> };

const MAX_ZONES = 100, MAX_NEIGHBORHOODS = 200, MAX_NAME = 80;
const plain = (text: string) => searchKey(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Sunucu "Caferağa Mah." ile "CAFERAĞA" yazımını aynı mahalle sayar; ayraçtaki ilçe başkaysa ayrı mahalledir. */
const key = (name: string) => {
  const [, place = name, district = ''] = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim()) ?? [];
  const bare = plain(place).replace(/ (mahallesi|mahalle|mah|mh)$/, '');
  return plain(district) ? `${bare} (${plain(district)})` : bare;
};

export function neighborhoodsOf(text: string) {
  const names = new Map<string, string>();
  for (const part of text.split(/[\n,;]/)) {
    const name = part.trim().replace(/\s+/g, ' ');
    if (key(name) && !names.has(key(name))) names.set(key(name), name);
  }
  return [...names.values()];
}

export function DeliveryZones({ api, branchMinimum }: { api: ZoneClient; branchMinimum: number }) {
  const { data, error, refresh } = useRead<{ zones: Zone[]; /** Ülkenin oranları; eski sunucu göndermez. */ taxRates?: number[] }>(api, '/zones');
  const [editing, setEditing] = useState<Zone | 'new'>();
  const [removing, setRemoving] = useState<Zone>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [notice, setNotice] = useState('');
  async function remove(zone: Zone) {
    if (busy) return;
    setBusy(true); setFailure(undefined);
    try {
      await api.delete('/zones/' + zone.id);
      setRemoving(undefined);
      setNotice(t('{ad} bölgesi silindi.', { ad: zone.name }));
    } catch (e) { setFailure(e); }
    finally { setBusy(false); await refresh(); }
  }
  if (!data) return error ? <div className="card warn" role="alert">{error} <button type="button" onClick={() => void refresh()}>{t('Yeniden dene')}</button></div> : <Loading />;
  return <section className="card stack" aria-labelledby="zones-heading" data-tour="f-teslimat-bolgeleri">
    <div className="row spread"><h2 id="zones-heading">{t('Teslimat bölgeleri')}</h2>
      <button type="button" className="go" disabled={data.zones.length >= MAX_ZONES} onClick={() => { setNotice(''); setEditing('new'); }}>{t('Bölge ekle')}</button></div>
    <p className="hint">{t('Bütün adreslere tek ücret ya da mahallelere göre ayrı ücret ve en az sepet belirleyin. Yalnız mahalle yazdığınız bölgeler varsa listede olmayan mahalleye telefon siparişi alınmaz. Gel-al ve yemek platformu siparişleri etkilenmez.')}</p>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!data.zones.length && <p>{t('Bölge eklemezseniz her adrese sipariş alınır ve teslimat ücreti eklenmez.')}</p>}
    {!!data.zones.length && <ul className="p7-zones">{data.zones.map(z => <li key={z.id} className="rule">
      <div className="p7-zones__text">
        <strong dir="auto">{z.name}</strong>{!z.active && <> <span className="tag">{t('Kapalı')}</span></>}
        <p dir="auto">{z.everywhere ? t('Mahallesi başka bölgede yazmayan bütün adresler') : z.neighborhoods.join(', ')}</p>
        <small>{t('Teslimat ücreti')}: {z.fee ? `${fmtMoney(z.fee)} (${t('KDV')} ${fmtPct(z.taxRateBp / 100, 0)})` : t('Ücretsiz')} · {t('En az sepet')}: {z.minimum === 0 ? t('Sınır yok')
          : z.minimum === null ? `${fmtMoney(branchMinimum)} (${t('şubenin sınırı')})` : fmtMoney(z.minimum)}</small>
      </div>
      <div className="row">
        <button type="button" aria-label={t('{ad} bölgesini düzenle', { ad: z.name })} onClick={() => { setNotice(''); setEditing(z); }}>{t('Düzenle')}</button>
        <button type="button" aria-label={t('{ad} bölgesini sil', { ad: z.name })} onClick={() => { setNotice(''); setFailure(undefined); setRemoving(z); }}>{t('Sil')}</button>
      </div>
    </li>)}</ul>}
    {editing && <ZoneForm api={api} taxRates={data.taxRates} zone={editing === 'new' ? undefined : editing} branchMinimum={branchMinimum} onClose={() => setEditing(undefined)}
      onUnsure={() => void refresh()}
      onSaved={name => { setEditing(undefined); setNotice(t('{ad} bölgesi kaydedildi.', { ad: name })); void refresh(); }} />}
    <ConfirmDialog open={!!removing} danger busy={busy} error={failure} title={t('Bölge silinsin mi?')} confirmLabel={t('Bölgeyi sil')}
      text={t('{ad} bölgesi silinir. Verilmiş siparişlerdeki bölge adı ve ücreti değişmez.', { ad: removing?.name ?? '' })}
      onConfirm={() => { if (removing) void remove(removing); }} onClose={() => { if (!busy) setRemoving(undefined); }} />
  </section>;
}

function ZoneForm({ api, taxRates = TAX_CHOICES, zone, branchMinimum, onClose, onSaved, onUnsure }: { api: ZoneClient; taxRates?: readonly number[]; zone?: Zone; branchMinimum: number; onClose(): void; onSaved(name: string): void; /** Yanıt kayboldu: kayıt yazılmış olabilir. */ onUnsure(): void }) {
  const [name, setName] = useState(zone?.name ?? '');
  const [everywhere, setEverywhere] = useState(zone?.everywhere ?? false);
  const [places, setPlaces] = useState(zone?.neighborhoods.join('\n') ?? '');
  const [fee, setFee] = useState(zone?.fee ? tlInput(zone.fee) : '');
  const [rate, setRate] = useState(zone?.fee ? String(zone.taxRateBp) : '');
  const [minimum, setMinimum] = useState(tlInput(zone?.minimum));
  const [active, setActive] = useState(zone?.active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const list = neighborhoodsOf(places);
  const rates = [...new Set([...taxRates, ...(zone?.fee ? [zone.taxRateBp] : [])])].sort((a, b) => a - b);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving.current) return;
    const feeKurus = fee.trim() ? readKurus(fee) : 0;
    const minimumKurus = minimum.trim() ? readKurus(minimum) : null;
    const title = name.trim().replace(/\s+/g, ' ');
    const long = list.find(n => n.length > MAX_NAME);
    const feeProblem = () => feeKurus === null || feeKurus < 0 ? t('Teslimat ücretini TL olarak yazın (ör. 29,90).')
      : feeKurus > 0 && rate === '' ? t('Teslimat ücretinin KDV oranını seçin.')
      : minimum.trim() && (minimumKurus === null || minimumKurus < 0) ? t('En az sepeti TL olarak yazın (ör. 150).') : '';
    const problem = !title ? t('Bölgeye bir ad verin.')
      : everywhere ? feeProblem()
      : !list.length ? t('En az bir mahalle yazın.')
      : list.length > MAX_NEIGHBORHOODS ? t('Bir bölgeye en çok {n} mahalle yazılır.', { n: MAX_NEIGHBORHOODS })
      : long ? t('Mahalle adı en çok {n} harf olabilir: {ad}', { n: MAX_NAME, ad: long })
      : feeProblem();
    setError(problem);
    if (problem) return;
    // Kayıt bütün olarak yazılır: gönderilmeyen ücret ve sınır eski değerinde kalmaz.
    const body = { name: title, neighborhoods: everywhere ? [] : list, ...(everywhere ? { everywhere } : {}), minimum: minimumKurus, fee: feeKurus, taxRateBp: feeKurus ? Number(rate) : 0, active, ...(zone ? { sortOrder: zone.sortOrder } : {}) };
    saving.current = true; setBusy(true);
    try {
      await (zone ? api.put('/zones/' + zone.id, body) : api.post('/zones', body));
      onSaved(title);
    } catch (x) { setError(errorText(x)); if (answerLost(x)) onUnsure(); }
    finally { saving.current = false; setBusy(false); }
  }
  return <Dialog open fullWidth maxWidth="sm" onClose={() => { if (!busy) onClose(); }} aria-labelledby="zone-title">
    <form className="p7-zones__dialog" onSubmit={e => void save(e)} onChange={() => setError('')} noValidate>
      <DialogTitle id="zone-title">{zone ? t('Teslimat bölgesini düzenle') : t('Yeni teslimat bölgesi')}</DialogTitle>
      <DialogContent className="p7 stack p7-zones__form">
        <label>{t('Bölge adı')}<input value={name} maxLength={60} autoFocus onChange={e => setName(e.target.value)} /></label>
        <label>{t('Geçerli olduğu adresler')}<select value={everywhere ? 'all' : 'list'} onChange={e => setEverywhere(e.target.value === 'all')}>
          <option value="list">{t('Yazdığım mahalleler')}</option><option value="all">{t('Öteki bütün adresler')}</option>
        </select></label>
        {everywhere ? <small>{t('Mahallesi başka açık bölgede yazmayan her adrese bu ücret uygulanır. Başka bölge yoksa bütün adresler buraya girer.')}</small> : <>
          <label>{t('Mahalleler (her satıra bir tane)')}<textarea rows={6} value={places} onChange={e => setPlaces(e.target.value)} /></label>
          <small>{t('{n} mahalle. Virgülle ayrılmış listeyi de yapıştırabilirsiniz.', { n: list.length })} {t('Aynı adlı mahalle birden çok ilçedeyse ilçesini ayraç içinde yazın: Cumhuriyet (Şişli).')}</small>
        </>}
        <div className="grid">
          <label>{t('Teslimat ücreti (TL, KDV dahil)')}<input inputMode="decimal" value={fee} placeholder={t('Ücretsiz')} onChange={e => setFee(e.target.value)} /></label>
          <label>{t('Ücretin KDV oranı')}<select value={rate} disabled={!fee.trim()} onChange={e => setRate(e.target.value)}>
            <option value="">{t('Seçin')}</option>{rates.map(r => <option key={r} value={r}>{fmtPct(r / 100, r % 100 ? 2 : 0)}</option>)}
          </select></label>
          <label>{t('En az sepet (TL)')}<input inputMode="decimal" value={minimum} placeholder={tlInput(branchMinimum)} onChange={e => setMinimum(e.target.value)} /></label>
        </div>
        <small>{t('En az sepeti boş bırakırsanız şubenin sınırı geçer, 0 yazarsanız sınır aranmaz. Teslimat ücreti sepete sayılmaz.')}</small>
        <label><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />{t('Bu bölge açık')}</label>
      </DialogContent>
      {/* Kaydırılan alanın dışında: dar ekranda da görünür. */}
      {error && <Alert severity="error" sx={{ mx: 2 }}>{error}</Alert>}
      <DialogActions>
        <Button type="button" disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
        <Button type="submit" variant="contained" disabled={busy}>{busy ? t('Kaydediliyor…') : t('Kaydet')}</Button>
      </DialogActions>
    </form>
  </Dialog>;
}
