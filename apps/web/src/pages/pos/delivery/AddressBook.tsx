import { RegisterInput } from '../RegisterInput';
import { NoteKeyboard } from '../NoteKeyboard';
import './order-entry.css';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { dropRepeat } from '../../../lib/doubleTap';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { importAddressFile } from './addressFile';
import { type Say, useLanguage, useSharedLocale } from '../terminalLanguage';
import type { Client, Customer, Address, PastOrder } from './types';

const empty = { name: '', kind: 'Bireysel', phone: '', address: '', location: '', note: '', label: '', contact: '' };
const fieldLabels = (tr: Say): Record<keyof typeof empty, string> => ({
  name: tr('Ad', 'Name'), kind: tr('Müşteri tipi', 'Customer type'), phone: tr('Telefon', 'Phone'), address: tr('Adres', 'Address'),
  location: tr('Konum', 'Location'), note: tr('Teslim notu', 'Delivery note'), label: tr('Adres adı', 'Address name'), contact: tr('İrtibat telefonu', 'Contact phone'),
});
/** Hazır müşteri tipi kayda Türkçe yazılır. */
const kindLabel = (kind: string, tr: Say) => kind === 'Bireysel' ? tr('Bireysel', 'Individual') : kind === 'Kurumsal' ? tr('Kurumsal', 'Company') : kind;
/** Ekranda çevrilmiş görünen hazır tip yazılınca kayıttaki karşılığı. */
const kindValue = (text: string, tr: Say) => ['Bireysel', 'Kurumsal'].find(k => kindLabel(k, tr).toLocaleLowerCase() === text.trim().toLocaleLowerCase()) ?? text;
/** Telefon başka adla kayıtlıysa kayıtlı ad; başka hatada boş. */
const takenName = (e: unknown) => (e instanceof ApiError && e.code === 'CUSTOMER_NAME_DIFFERENT' ? (e.details as { conflicts?: { name: string }[] } | undefined)?.conflicts?.[0]?.name ?? '' : '');
/** Ülke kodu ve baştaki sıfır yazılsa da yazılmasa da aynı numara. */
const tail = (phone: string) => phone.replace(/\D/g, '').slice(-10);
const PAST = 5;
/** Müşterinin geçmiş siparişleri; paket siparişi sepeti, notu ve ödeme türüyle yeniden açılır. */
export function PastOrders({ api, c, onRepeat }: { api: Client; c: Customer; onRepeat: (c: Customer) => void }) {
  const { t: tr } = useLanguage();
  const locale = useSharedLocale();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ count: number; orders: PastOrder[] } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setError('');
    api.get<{ history: { count: number; orders: PastOrder[] } }>(`/customers/${c.id}?page=${page}&pageSize=${PAST}`)
      .then(r => { if (live) setData(r.history); }).catch(e => { if (live) setError(errorText(e)); });
    // Önceki sayfanın siparişi, yenisi okunana kadar seçilemez.
    return () => { live = false; setData(null); };
  }, [api, c.id, open, page, attempt]);
  return <>
    <div className="row"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{tr('Geçmiş siparişler', 'Past orders')}</button></div>
    {open && <div className="stack">
      {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(n => n + 1)}>{tr('Tekrar dene', 'Try again')}</button></p>}
      {!data && !error && <small role="status">{tr('Geçmiş siparişler yükleniyor', 'Loading past orders')}</small>}
      {data && !data.orders.length && <small role="status">{tr('Bu müşterinin siparişi yok.', 'This customer has no orders.')}</small>}
      <ul className="address-book__past" aria-label={tr('{name} geçmiş siparişler', 'Past orders of {name}', { name: c.name })}>
        {data?.orders.map(o => <li key={o.ticketId} className="stack address-book__address">
          <p><strong>{fmtDateTime(o.at)}</strong> · {fmtMoney(o.total)}{o.status === 'CANCELLED' && ' · ' + tr('İptal', 'Cancelled')}{o.status === 'OPEN' && ' · ' + tr('Açık', 'Open')}<br />
            {o.items.map(i => `${i.quantity.toLocaleString(locale)} × ${i.name}`).join(', ')}</p>
          {o.repeat && <div className="row"><button type="button" onClick={() => onRepeat({ ...c, last: o.repeat })}>{tr('Bunu tekrarla', 'Repeat this')}</button></div>}
        </li>)}
      </ul>
      {data && data.count > PAST && <div className="row">
        {page > 0 && <button type="button" onClick={() => setPage(page - 1)}>{tr('Daha yeni siparişler', 'Newer orders')}</button>}
        {(page + 1) * PAST < data.count && <button type="button" onClick={() => setPage(page + 1)}>{tr('Daha eski siparişler', 'Older orders')}</button>}
      </div>}
    </div>}
  </>;
}
export function AddressBook({ api, zonesActive, phone = '', autoPick, onPick, onRepeat, download }: { /** Arayanın tek adresi sorulmadan seçilir. */ autoPick?: boolean; api: Client; zonesActive?: boolean; phone?: string; onPick?: (c: Customer, a?: Address) => void; onRepeat?: (c: Customer) => void; download?: () => void }) {
  const { t: tr } = useLanguage();
  const labels = fieldLabels(tr);
  const [query, setQuery] = useState(phone);
  const [list, setList] = useState<Customer[]>([]);
  const [draft, setDraft] = useState<typeof empty & { addressId?: string }>({ ...empty, phone });
  const [neighborhood, setNeighborhood] = useState('');
  const [neighborhoods, setNeighborhoods] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  /** Yanıt gelene kadar değişebilir: kasiyer yeni kart açtıysa ya da teslim şeklini seçtiyse adres seçilmez. */
  const auto = useRef(false);
  auto.current = !!autoPick && !editing;
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [taken, setTaken] = useState('');
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [searched, setSearched] = useState(false);
  async function search(q: string) {
    clearTimeout(debounce.current);
    const n = ++seq.current;
    try {
      const rows = await api.post<Customer[]>('/customers', { query: q });
      // Hazır tipin çevirisi arandıysa o tipteki müşteriler de gelir.
      const kind = kindValue(q, tr);
      if (kind !== q) rows.push(...(await api.post<Customer[]>('/customers', { query: kind })).filter(c => c.kind === kind && !rows.some(r => r.id === c.id)));
      if (seq.current !== n) return;
      setList(rows); setSearched(true); setError('');
      const [c] = rows;
      // Son paketin gittiği adres artık yoksa kalan adres sorulmadan seçilmez.
      const gone = c?.last?.ticket.orderType === 'DELIVERY' && c.last.addressId !== c.addresses[0]?.id;
      if (auto.current && !gone && rows.length === 1 && c.addresses.length === 1 && tail(q) === tail(phone) && tail(c.phone) === tail(phone)) onPick?.(c, c.addresses[0]);
    } catch (e) { if (seq.current === n) setError(errorText(e)); }
  }
  useEffect(() => {
    // Never leave a previous caller selectable while the next lookup is pending.
    setList([]); setSearched(false); setError('');
    debounce.current = setTimeout(() => void search(query), query ? 300 : 0);
    return () => { clearTimeout(debounce.current); seq.current++; };
  }, [query, api]);
  useEffect(() => {
    if (!editing || !zonesActive) return;
    let live = true;
    setNeighborhoods([]);
    api.get<{ zones: { active: boolean; neighborhoods: string[] }[] }>('/zones').then(({ zones }) => {
      if (live) setNeighborhoods(zones.filter(z => z.active).flatMap(z => z.neighborhoods).sort((a, b) => a.localeCompare(b, 'tr')));
    }).catch(e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [editing, zonesActive, api]);
  function edit(c?: Customer, a?: Address) {
    const number = query.replace(/[\s()-]/g, '');
    setNeighborhood(a?.neighborhood ?? '');
    setDraft({ name: c?.name ?? '', kind: c?.kind ?? 'Bireysel', phone: c?.phone ?? (/^\+?\d{10,14}$/.test(number) ? number : ''), address: a?.address ?? '', note: a?.note ?? '', location: a?.location ?? '', label: a?.label ?? '', contact: a?.contact ?? '', addressId: a?.id });
    setTaken('');
    setEditing(true);
  }
  async function run(fn: () => Promise<unknown>, q = query, handled?: (e: unknown) => boolean) {
    try { await fn(); setEditing(false); setMessage(tr('Adres defteri güncellendi.', 'Address book updated.')); if (q === query) await search(q); else setQuery(q); }
    catch (e) { if (!handled?.(e)) setError(errorText(e)); }
  }
  /** Sipariş alırken yazılan adres kaydedilince seçilir; bulunamazsa liste açık kalır. */
  async function save(onNameConflict?: 'KEEP' | 'UPDATE') {
    if (saving) return;
    const address = draft.address.trim();
    const row = { ...draft, kind: kindValue(draft.kind, tr), address: draft.address || undefined,
      ...(zonesActive && address ? { neighborhood } : {}), ...(onNameConflict ? { onNameConflict } : {}) };
    setSaving(true); setError(''); setTaken('');
    try {
      await run(async () => {
        await (download ? api.post('/import', { rows: [row] }) : api.post('/customer', row));
        if (!onPick || !address) return;
        const [c] = await api.post<Customer[]>('/customers', { query: draft.phone }).catch(() => []);
        const a = c?.addresses.find(x => x.id === draft.addressId) ?? c?.addresses.find(x => x.address === address);
        if (a) onPick(c, a);
      }, draft.phone, e => { const name = takenName(e); setTaken(name); return !!name; });
    } finally { setSaving(false); }
  }
  return <section className="stack address-book">
    <div className="row address-book__search">
      <RegisterInput label={tr('Müşteri ara', 'Find customer')} type="search" value={query} aria-label={tr('Müşteri ara', 'Find customer')} placeholder={tr('Telefon, ad veya tip', 'Phone, name or type')}
        autoComplete="off" enterKeyHint="search" onValue={setQuery}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
          void search(query);
        }} />
      <button onClick={() => search(query)}>{tr('Ara', 'Search')}</button><button onClick={() => edit()}>{tr('Yeni müşteri', 'New customer')}</button>
      {download && <><button onClick={download}>{tr('XLSX indir', 'Download XLSX')}</button><label>{tr('XLSX yükle', 'Upload XLSX')}
        <input type="file" accept=".xlsx" onChange={e => {
          const file = e.target.files?.[0];
          if (file) void run(() => importAddressFile(api, file), '');
        }} />
      </label></>}
    </div>
    {message && <small role="status">{message}</small>}
    {error && <p role="alert">{error}</p>}
    {!editing && !error && searched && query.trim() && !list.length && <small role="status">{tr('Eşleşen müşteri bulunamadı.', 'No matching customer found.')}</small>}
    {editing && <form className="card stack" autoComplete="off" onSubmit={e => {
      e.preventDefault();
      void save();
    }}>
      <div className="grid">{(Object.keys(empty) as (keyof typeof empty)[]).map(k => {
        const phoneField = k === 'phone' || k === 'contact';
        const update = (value: string) => { setDraft(d => ({ ...d, [k]: value })); if (k === 'name' || k === 'phone') setTaken(''); };
        return k === 'note' ? (
          <NoteKeyboard key={k} value={draft.note} onChange={update} label={labels.note}>
            <label>{labels.note}<input value={draft.note} onChange={e => update(e.target.value)} /></label>
          </NoteKeyboard>
        ) : (
          <label key={k}>{labels[k]}
            <RegisterInput label={labels[k]} type={phoneField ? 'tel' : 'text'} numeric={phoneField}
              required={k === 'name' || k === 'kind' || k === 'phone' || (!!draft.addressId && k === 'address')}
              value={k === 'kind' ? kindLabel(draft.kind, tr) : draft[k]} onValue={update} />
          </label>
        );
      })}</div>
      {zonesActive && !!draft.address.trim() && !!(neighborhoods.length || neighborhood) && <label>{tr('Mahalle', 'Neighbourhood')}<select value={neighborhood} onChange={e => setNeighborhood(e.target.value)}>
        <option value="">{tr('Adresten belirle', 'Detect from address')}</option>
        {neighborhood && !neighborhoods.includes(neighborhood) && <option value={neighborhood}>{neighborhood}</option>}
        {neighborhoods.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>}
      <small>{tr('Aynı cep telefonu bir karta bağlanır. Aynı adres yeniden yüklenirse not ve konum güncellenir.', 'The same mobile number links to one card. If the same address is added again, its note and location are updated.')}</small>
      {taken && <div role="alert" className="stack">
        <p>{tr('Bu telefon "{ad}" adına kayıtlı. Hangi ad kalsın?', 'This phone is registered to "{ad}". Which name should be kept?', { ad: taken })}</p>
        <div className="row">
          <button type="button" onClick={() => void save('KEEP')}>{tr('Kayıtlı adı koru: {ad}', 'Keep the saved name: {ad}', { ad: taken })}</button>
          <button type="button" onClick={() => void save('UPDATE')}>{tr('Adı değiştir: {ad}', 'Change the name: {ad}', { ad: draft.name.trim() })}</button>
        </div>
      </div>}
      <div className="row"><button className="go" disabled={saving} onClick={dropRepeat}>{tr('Kaydet', 'Save')}</button><button type="button" onClick={() => setEditing(false)}>{tr('Vazgeç', 'Cancel')}</button></div>
    </form>}
    <div className="list stack address-book__results">
      {list.map(c => <article key={c.id} className="card stack address-book__customer">
        <div className="row spread"><h3>{c.name} · {kindLabel(c.kind, tr)}</h3><span>{c.phone}</span></div>
        <div className="row">
          {onPick && <button onClick={() => onPick(c)}>{tr('Gel-al seç', 'Choose takeaway')}</button>}
          <button onClick={() => edit(c)}>{tr('Adres ekle', 'Add address')}</button>
          {c.last && <><small>{tr('Son sipariş', 'Last order')}{c.last.ticket.total != null && <> · {fmtMoney(c.last.ticket.total)}</>}</small>{onRepeat && <button onClick={() => onRepeat(c)}>{tr('Aynısını tekrarla', 'Repeat the same')}</button>}</>}
        </div>
        {onRepeat && <PastOrders api={api} c={c} onRepeat={onRepeat} />}
        {c.addresses.map(a => <div key={a.id} className="rule stack address-book__address">
          <p><strong>{a.label}</strong> {a.contact} {a.neighborhood && <>{a.neighborhood} · </>}{a.address} · {a.location} {a.note}</p>
          <div className="row">{onPick && <button onClick={() => onPick(c, a)}>{tr('Bu adrese gönder', 'Deliver to this address')}</button>}
            <button onClick={() => edit(c, a)}>{tr('Düzenle', 'Edit')}</button>
            <button onClick={() => { if (confirm(tr('Adres silinsin mi?', 'Delete this address?'))) void run(() => api.post('/address/' + a.id + '/remove', {})); }}>{tr('Sil', 'Delete')}</button>
          </div>
        </div>)}
      </article>)}
    </div>
  </section>;
}
