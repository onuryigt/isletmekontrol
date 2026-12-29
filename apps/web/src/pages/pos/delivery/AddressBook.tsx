import { RegisterInput } from '../RegisterInput';
import { NoteKeyboard } from '../NoteKeyboard';
import './order-entry.css';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { importAddressFile } from './addressFile';
import type { Client, Customer, Address } from './types';

const empty = { name: '', kind: 'Bireysel', phone: '', address: '', location: '', note: '', label: '', contact: '' };
const labels: Record<keyof typeof empty, string> = {
  name: 'Ad', kind: 'Müşteri tipi', phone: 'Telefon', address: 'Adres',
  location: 'Konum', note: 'Teslim notu', label: 'Adres adı', contact: 'İrtibat telefonu',
};
export function AddressBook({ api, zonesActive, phone = '', onPick, onRepeat, download }: { api: Client; zonesActive?: boolean; phone?: string; onPick?: (c: Customer, a?: Address) => void; onRepeat?: (c: Customer) => void; download?: () => void }) {
  const [query, setQuery] = useState(phone);
  const [list, setList] = useState<Customer[]>([]);
  const [draft, setDraft] = useState<typeof empty & { addressId?: string }>({ ...empty, phone });
  const [neighborhood, setNeighborhood] = useState('');
  const [neighborhoods, setNeighborhoods] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const seq = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [searched, setSearched] = useState(false);
  async function search(q: string) {
    clearTimeout(debounce.current);
    const n = ++seq.current;
    try {
      const rows = await api.post<Customer[]>('/customers', { query: q });
      if (seq.current === n) { setList(rows); setSearched(true); setError(''); }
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
    setEditing(true);
  }
  async function run(fn: () => Promise<unknown>, q = query) {
    try { await fn(); setEditing(false); setMessage('Adres defteri güncellendi.'); if (q === query) await search(q); else setQuery(q); }
    catch (e) { setError(errorText(e)); }
  }
  return <section className="stack address-book">
    <div className="row address-book__search">
      <RegisterInput label="Müşteri ara" type="search" value={query} aria-label="Müşteri ara" placeholder="Telefon, ad veya tip"
        autoComplete="off" enterKeyHint="search" onValue={setQuery}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
          void search(query);
        }} />
      <button onClick={() => search(query)}>Ara</button><button onClick={() => edit()}>Yeni müşteri</button>
      {download && <><button onClick={download}>XLSX indir</button><label>XLSX yükle
        <input type="file" accept=".xlsx" onChange={e => {
          const file = e.target.files?.[0];
          if (file) void run(() => importAddressFile(api, file), '');
        }} />
      </label></>}
    </div>
    {message && <small role="status">{message}</small>}
    {error && <p role="alert">{error}</p>}
    {!editing && !error && searched && query.trim() && !list.length && <small role="status">Eşleşen müşteri bulunamadı.</small>}
    {editing && <form className="card stack" autoComplete="off" onSubmit={e => {
      e.preventDefault();
      const row = { ...draft, address: draft.address || undefined,
        ...(zonesActive && draft.address.trim() ? { neighborhood } : {}) };
      void run(() => download ? api.post('/import', { rows: [row] }) : api.post('/customer', row), draft.phone);
    }}>
      <div className="grid">{(Object.keys(empty) as (keyof typeof empty)[]).map(k => {
        const phoneField = k === 'phone' || k === 'contact';
        const update = (value: string) => setDraft(d => ({ ...d, [k]: value }));
        return k === 'note' ? (
          <NoteKeyboard key={k} value={draft.note} onChange={update} label={labels.note}>
            <label>{labels.note}<input value={draft.note} onChange={e => update(e.target.value)} /></label>
          </NoteKeyboard>
        ) : (
          <label key={k}>{labels[k]}
            <RegisterInput label={labels[k]} type={phoneField ? 'tel' : 'text'} numeric={phoneField}
              required={k === 'name' || k === 'kind' || k === 'phone' || (!!draft.addressId && k === 'address')}
              value={draft[k]} onValue={update} />
          </label>
        );
      })}</div>
      {zonesActive && !!draft.address.trim() && !!(neighborhoods.length || neighborhood) && <label>Mahalle<select value={neighborhood} onChange={e => setNeighborhood(e.target.value)}>
        <option value="">Adresten belirle</option>
        {neighborhood && !neighborhoods.includes(neighborhood) && <option value={neighborhood}>{neighborhood}</option>}
        {neighborhoods.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>}
      <small>Aynı cep telefonu bir karta bağlanır. Aynı adres yeniden yüklenirse not ve konum güncellenir.</small>
      <div className="row"><button className="go">Kaydet</button><button type="button" onClick={() => setEditing(false)}>Vazgeç</button></div>
    </form>}
    <div className="list stack address-book__results">
      {list.map(c => <article key={c.id} className="card stack address-book__customer">
        <div className="row spread"><h3>{c.name} · {c.kind}</h3><span>{c.phone}</span></div>
        <div className="row">
          {onPick && <button onClick={() => onPick(c)}>Gel-al seç</button>}
          <button onClick={() => edit(c)}>Adres ekle</button>
          {c.last && <><small>Son sipariş{c.last.ticket.total != null && <> · {fmtMoney(c.last.ticket.total)}</>}</small>{onRepeat && <button onClick={() => onRepeat(c)}>Aynısını tekrarla</button>}</>}
        </div>
        {c.addresses.map(a => <div key={a.id} className="rule stack address-book__address">
          <p><strong>{a.label}</strong> {a.contact} {a.neighborhood && <>{a.neighborhood} · </>}{a.address} · {a.location} {a.note}</p>
          <div className="row">{onPick && <button onClick={() => onPick(c, a)}>Bu adrese gönder</button>}
            <button onClick={() => edit(c, a)}>Düzenle</button>
            <button onClick={() => { if (confirm('Adres silinsin mi?')) void run(() => api.post('/address/' + a.id + '/remove', {})); }}>Sil</button>
          </div>
        </div>)}
      </article>)}
    </div>
  </section>;
}
