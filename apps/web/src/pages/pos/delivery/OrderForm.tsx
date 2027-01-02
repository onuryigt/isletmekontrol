import { ApiError } from '../../../api/client';
import { RegisterInput } from '../RegisterInput';
import { noteChoice, NoteLimitHint } from '../NoteEditor';
import { NoteKeyboard } from '../NoteKeyboard';
import { notesForMenuItem } from '../../../lib/noteScope';
import { lineTotal } from '../../../lib/pos';
import { kgText } from '../../../lib/posCatalog';
import { weighedTotal, needsDialog, itemGroups, itemUnitPrice, optionSelectionFromPicks, setSelectionFromPicks, setUnitPrice } from '../../../lib/posOptions';
import { ALL, demoImagePosition, filterItems, imageSrc } from '../CatalogPane';
import './order-entry.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ticketPrices } from '../ticketPrices';
import { useLanguage, useSharedText } from '../terminalLanguage';
import { errorText } from '../../../components/common';
import { useDeliveryQuote } from './useDeliveryQuote';
import { fmtMoney } from '../../../lib/format';
import type { SaleItem, SalePackage } from '../../../lib/pos';
import { OptionDialog, type OptionDialogResult } from '../OptionDialog';
import { SetMenuDialog, type SetMenuDialogResult } from '../SetMenuDialog';
import { newOpId, type PosApi } from '../posApi';
import { AddressBook, PastOrders } from './AddressBook';
import { droppedNotesText, type DroppedNote } from '../droppedNotes';
import { carriers, payments, type Board, type Customer, type Line } from './types';

const DELIVERY_NOTE_MAX = 300;
const deliveryPresets = ['Kapı no', 'Zili çalma', 'Çatal-kaşık istemiyor', 'Kapıya as'];

/** Hazır notlar siparişe ve mutfak fişine Türkçe yazılır; düğmede terminalin dilinde görünür. */
export const PRESET_ENGLISH: Record<string, string> = { 'Kapı no': 'Door no.', 'Zili çalma': 'Do not ring the bell', 'Çatal-kaşık istemiyor': 'No cutlery', 'Kapıya as': 'Hang on the door' };

export function OrderForm({ api, b, phone, remote, done, orderTypes = [] }: { orderTypes?: string[]; remote: boolean; api: PosApi['delivery']; b: Board; phone: string; done: (id?: string, notice?: string) => void }) {
  const [query, setQuery] = useState('');
  const [op] = useState(newOpId);
  const [customer, setCustomer] = useState<{ id: string; name: string; addressId?: string; address?: string; card: Customer }>();
  /** Arayanın adresi bir kez kendiliğinden seçilir; değiştirmek isteyen kasiyere yeniden seçilmez. */
  const [autoPick, setAutoPick] = useState(!!phone);
  const [lookup, setLookup] = useState(phone);
  const [type, setType] = useState('DELIVERY');
  const [platform, setPlatform] = useState(b.bridgeMode || (!remote && b.branch.phone) ? '' : b.platforms.find(p => p.state === 'OPEN' && !carriers[p.platform])?.platform ?? '');
  const [courier, setCourier] = useState(platform ? 'PLATFORM' : 'OWN');
  const [pay, setPay] = useState('CASH');
  const [cart, setCart] = useState<Line[]>([]);
  const [confirmedOnline, setConfirmedOnline] = useState(false);
  const t = useSharedText();
  const { t: tr } = useLanguage();
  const [baseMenu, setPkg] = useState<SalePackage>();
  const [typeName, setTypeName] = useState('');
  const types = !platform && b.acceptsTypeName ? orderTypes : [];
  const invalidType = !!typeName && !types.includes(typeName);
  const pkg = useMemo(() => baseMenu && ticketPrices(baseMenu, undefined, typeName), [baseMenu, typeName]);
  const [editor, setEditor] = useState<{ item: SaleItem; index?: number }>();
  const [note, setNote] = useState('');
  const noteChoices = deliveryPresets.map(text => ({ text, ...noteChoice(note, text, DELIVERY_NOTE_MAX) }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<{ id?: string; conflict: boolean }>();
  /** k5-kapanis (9): sunucunun ayıkladığı kapsam dışı hazır not (kısa bilgi). */
  const [dropped, setDropped] = useState<string | null>(null);
  const channel = platform || type;
  useEffect(() => {
    let current = true;
    setPkg(undefined); setEditor(undefined);
    api.menu(channel).then(data => { if (current) setPkg(data); }, e => { if (current) setError(errorText(e)); });
    return () => { current = false; };
  }, [api, channel]);
  const visibleProducts = filterItems(pkg?.items ?? [], ALL, query).filter(item => !item.openPrice);
  const groups = new Map(pkg?.optionGroups.map(g => [g.id, g]));
  const prices = cart.map(line => {
    const product = pkg?.items.find(i => i.id === line.menuItemId);
    if (!product || product.openPrice || product.soldOut) return null;
    const options = itemGroups(product, groups);
    if (product.saleUnit === 'KG') return weighedTotal(product, options, optionSelectionFromPicks(options, line.options), line.quantity);
    const unit = product.kind === 'SET'
      ? setUnitPrice(product, setSelectionFromPicks(product, line.components, groups), groups)
      : itemUnitPrice(product, options, optionSelectionFromPicks(options, line.options));
    return lineTotal(unit, line.quantity);
  });
  const unavailable = prices.includes(null);
  const subtotal = prices.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const manualOnline = !platform && pay === 'ONLINE';
  const zoned = !!(b.acceptsZones && b.zonesActive && !platform && type === 'DELIVERY');
  const { quote, quoteError, retryQuote } = useDeliveryQuote(api, zoned ? customer?.addressId : undefined);
  const waiting = zoned && !quote;
  const missing = Math.max(0, (quote?.minimum ?? 0) - subtotal);
  const total = subtotal + (quote?.fee ?? 0);
  // An earlier payment cannot be carried to another customer or basket, even at the same total.
  useEffect(() => { setConfirmedOnline(false); }, [cart, subtotal, channel, customer, pay, typeName, invalidType, quote, zoned]);
  /** Tekrarla gelen teslim notu ve ait olduğu müşteri ile adres. */
  const carried = useRef<{ note: string; to: string }>(undefined);
  const placeOf = (c: Customer, addressId?: string) => c.id + ':' + (addressId ?? '');
  /** Eski siparişin ürünleri ve ödeme türü; notu yalnız aynı adrese gidiyorsa. */
  function repeatCart(c: Customer, addressId?: string) {
    const last = c.last!;
    setCart(last.items);
    setPay(last.paymentChannel === 'ONLINE' ? '' : last.paymentChannel);
    const same = (last.addressId ?? '') === (addressId ?? '');
    setNote(same ? last.note ?? '' : '');
    carried.current = same && last.note ? { note: last.note, to: placeOf(c, addressId) } : undefined;
  }
  function add(product: SaleItem) {
    if (product.saleUnit === 'KG' || needsDialog(product)) {
      setEditor({ item: product });
      return;
    }
    // Separate lines let the kitchen receive a different note for each serving.
    setCart(lines => [...lines, { menuItemId: product.id, quantity: 1 }]);
  }
  const editing = editor?.index === undefined ? undefined : cart[editor.index];
  const select = editor && pkg ? {
    item: editor.item, groups, mode: editing ? 'edit' as const : 'add' as const,
    // k4-sadakat 4: satış ekranıyla aynı kapsam (yalnız bu ürünün ya da kategorisinin notları).
    notePresets: notesForMenuItem(pkg.notePresets, pkg.items, pkg.categories, editor.item.id), onClose: () => setEditor(undefined),
    onSubmit: (r: OptionDialogResult | SetMenuDialogResult) => {
      const menuItemId = editor.item.id;
      const lines = 'units' in r && r.units ? r.units.map(u => ({ ...u, menuItemId, quantity: 1 })) : [{ ...r, menuItemId }];
      const index = editor.index;
      setCart(prev => index === undefined ? [...prev, ...lines] : [...prev.slice(0, index), ...lines, ...prev.slice(index + 1)]);
      setEditor(undefined);
    }
  } : null;
  const counts = new Map<string, number>();
  for (const line of cart) counts.set(line.menuItemId, (counts.get(line.menuItemId) ?? 0) + line.quantity);
  const active = b.platforms.filter(p => p.state === 'OPEN').map(p => p.platform);
  const sources = b.bridgeMode ? [] : active.filter(p => !carriers[p]);
  const choices = ['OWN', ...(platform ? ['PLATFORM'] : []), ...active.filter(p => carriers[p])];
  const sourceAvailable = platform ? sources.includes(platform) : b.branch.phone;
  const courierAvailable = type !== 'DELIVERY' || choices.includes(courier);
  const needsAddress = type === 'DELIVERY' && courier !== 'PLATFORM' && !customer?.addressId;
  const canSubmit = !waiting && !missing && !invalidType && !needsAddress && sourceAvailable && courierAvailable && !!cart.length && !busy && !!pkg &&
    !unavailable && !!pay && (!manualOnline || confirmedOnline);
  if (existing) return <section className="stack card order-entry">
    <h2>{tr('Sipariş daha önce kaydedildi', 'The order was already saved')}</h2>
    <p role="alert">{existing.conflict && tr('Değişiklikler uygulanmadı.', 'The changes were not applied.') + ' '}{tr('İkinci bir sipariş oluşturulmadı. Tahsilat yapmadan önce kayıtlı siparişi kontrol edin.', 'No second order was created. Check the saved order before taking payment.')}</p>
    {dropped && <p role="status">{dropped}</p>}
    <button type="button" className="go" onClick={() => done(existing.id)}>{existing.id ? tr('Kayıtlı siparişi aç', 'Open saved order') : tr('Siparişlere dön', 'Back to orders')}</button>
  </section>;
  return <section className="stack card order-entry" aria-busy={busy}>
    <div className="row spread"><h2>{tr('Yeni sipariş', 'New order')}</h2><button disabled={busy} onClick={() => done()}>{tr('Vazgeç', 'Cancel')}</button></div>
    <div className="dispatch-grid" inert={busy}>
    <section className="dispatch-menu stack">
      <RegisterInput label={tr('Ürün ara', 'Find item')} type="search" aria-label={tr('Ürün ara', 'Find item')} placeholder={tr('Ürün adı, kodu ya da barkod', 'Item name, code or barcode')} value={query}
        autoComplete="off" enterKeyHint="search" onValue={setQuery}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
        }} />
      <div className="dispatch-products">
        {visibleProducts.map(i => {
          const pos = !i.imageUrl && demoImagePosition(i.name);
          return <button key={i.id} type="button" disabled={busy || i.soldOut} onClick={() => add(i)}>
            {counts.has(i.id) && <span className="dispatch-count" aria-label={i.saleUnit === 'KG' ? tr('Sepette {n} kg', '{n} kg in basket', { n: kgText(counts.get(i.id)!) }) : tr('Sepette {n} adet', '{n} in basket', { n: counts.get(i.id)! })}>{i.saleUnit === 'KG' ? kgText(counts.get(i.id)!) : counts.get(i.id)}</span>}
            {i.imageUrl ? <img loading="lazy" alt="" src={imageSrc(i.imageUrl)} /> : pos ? <span className="dispatch-shot" style={{ backgroundPosition: pos }} /> : null}
            <span className="dispatch-name">{i.name}</span>
            <strong>{i.soldOut ? tr('Tükendi', 'Sold out') : fmtMoney(i.price) + (i.saleUnit === 'KG' ? ' / kg' : '')}</strong>
          </button>;
        })}
      </div>
      {!pkg && !error && <p>{tr('Fiyatlar yükleniyor…', 'Loading prices…')}</p>}
      {pkg && !visibleProducts.length && <p role="status">{tr('Uygun ürün bulunamadı.', 'No matching item found.')}</p>}
    </section>
    <div className="dispatch-side stack">
    <div className="order-entry__section stack"><div className="grid">
      {(sources.length > 0 || platform) && <label>{tr('Kaynak', 'Source')}<select value={platform} onChange={e => { setTypeName(''); setPlatform(e.target.value); setCourier(e.target.value ? 'PLATFORM' : 'OWN'); }}>
        {!sourceAvailable && <option value={platform} disabled>{tr('Kanal kapandı', 'Channel closed')}</option>}
        {b.branch.phone && <option value="">{tr('Telefon', 'Phone')}</option>}
        {sources.map(p => <option key={p} value={p}>{t(b.labels[p] ?? p)} · {tr('deneme', 'test')}</option>)}
      </select></label>}
      {(types.length > 0 || invalidType) && <label>{t('Sipariş türü', 'Order type')}
        <select value={typeName} aria-invalid={invalidType} disabled={!!editor}
          onChange={e => setTypeName(e.target.value)}>
          <option value="">{t('Standart', 'Standard')}</option>
          {invalidType && <option value={typeName} disabled>{typeName} · {t('Geçersiz', 'Invalid')}</option>}
          {types.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      <div role="group" aria-label={tr('Teslim şekli', 'Delivery method')} className="dispatch-type">
        <button type="button" aria-pressed={type === 'DELIVERY'} onClick={() => {
          if (type !== 'DELIVERY' && !customer?.addressId) setCustomer(undefined);
          setAutoPick(false);
          setType('DELIVERY');
        }}>{tr('Paket', 'Delivery')}</button>
        <button type="button" aria-pressed={type === 'TAKEAWAY'} onClick={() => { setAutoPick(false); setType('TAKEAWAY'); }}>{tr('Gel-al', 'Takeaway')}</button>
      </div>
      {type === 'DELIVERY' && (choices.length > 1 || !courierAvailable) && <label>{tr('Teslimatı yapan', 'Delivered by')}<select value={courier} onChange={e => setCourier(e.target.value)}>
        {!courierAvailable && <option value={courier} disabled>{tr('Bağlantı kapandı', 'Connection closed')}</option>}
        {choices.map(p => <option value={p} key={p}>{p === 'OWN' && !b.branch.assign ? tr('Atamasız teslimat', 'Unassigned delivery') : t(carriers[p])}</option>)}
      </select></label>}
    </div></div>
    <div className="order-entry__section stack"><h3>{tr('Müşteri ve teslimat', 'Customer and delivery')}</h3>
    {customer ? <div className="order-entry__customer row spread"><div><strong>{customer.name}</strong><p>{type === 'DELIVERY' ? customer.address || tr('Adres seçilmedi', 'No address chosen') : tr('Gel-al', 'Takeaway')}</p></div><button onClick={() => { setAutoPick(false); setLookup(phone); setCustomer(undefined); }}>{tr('Müşteri değiştir', 'Change customer')}</button></div> :
      <AddressBook zonesActive={zoned} key={lookup} api={api} phone={lookup} autoPick={autoPick} onPick={(c, a) => { setAutoPick(false); if (carried.current && carried.current.to !== placeOf(c, a?.id)) { if (note === carried.current.note) setNote(''); carried.current = undefined; } setLookup(c.phone); setCustomer({ card: c, id: c.id, name: c.name, addressId: a?.id, address: a?.address }); setType(a ? 'DELIVERY' : 'TAKEAWAY'); }}
        onRepeat={c => {
          const last = c.last!;
          const address = c.addresses.find(a => a.id === last.addressId);
          setLookup(c.phone);
          setCustomer(last.ticket.orderType === 'DELIVERY' && !address && courier !== 'PLATFORM' ? undefined
            : { card: c, id: c.id, name: c.name, addressId: address?.id, address: address?.address });
          setType(last.ticket.orderType);
          setAutoPick(false);
          repeatCart(c, address?.id);
        }} />}
    {customer && !cart.length && <>
      {customer.card.last && <div className="row spread order-entry__last"><small>{tr('Son sipariş', 'Last order')}{customer.card.last.ticket.orderType === 'TAKEAWAY' && <> · {tr('Gel-al', 'Takeaway')}</>}{customer.card.last.ticket.total != null && <> · {fmtMoney(customer.card.last.ticket.total)}</>}<br />
        {customer.card.last.items.map(l => {
          const item = pkg?.items.find(i => i.id === l.menuItemId);
          return `${item?.saleUnit === 'KG' ? kgText(l.quantity) + ' kg' : l.quantity} × ${item?.name ?? (pkg ? tr('Ürün bulunamadı', 'Item not found') : '…')}`;
        }).join(', ')}</small>
        <button type="button" onClick={() => repeatCart(customer.card, customer.addressId)}>{tr('Aynısını tekrarla', 'Repeat the same')}</button></div>}
      <PastOrders api={api} c={customer.card} onRepeat={c => repeatCart(c, customer.addressId)} />
    </>}</div>
    <form className="stack" autoComplete="off" onSubmit={async e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      if (!canSubmit) return;
      setError('');
      setBusy(true);
      try {
        const result = await api.post<{ id: string; duplicate: boolean; total?: number; droppedNotes?: DroppedNote[] }>(platform ? '/pull' : '/orders', {
          clientOpId: op, orderType: type, items: cart, paymentChannel: pay, customerId: customer?.id,
          ...(typeName && !platform ? { typeName } : {}),
          ...(manualOnline ? { confirmedOnlineKurus: total } : {}),
          addressId: type === 'DELIVERY' ? customer?.addressId : undefined, courier: type === 'DELIVERY' ? courier : undefined,
          note, promisedLocal: f.get('time') || undefined, ...(platform ? { platform, externalId: f.get('external'), productCode: f.get('code') || undefined } : {}),
        });
        const notice = droppedNotesText(result.droppedNotes, t) ?? undefined;
        if (result.duplicate) {
          setDropped(notice ?? null);
          setExisting({ id: result.id, conflict: false });
        } else {
          const changed = !platform && type === 'DELIVERY' && result.total !== undefined && result.total !== total
            ? tr('Sipariş kaydedildi. Tutar değişti, tahsilattan önce kontrol edin: {amount}', 'Order saved. The amount changed, check it before taking payment: {amount}', { amount: fmtMoney(result.total) }) : '';
          done(result.id, [changed, notice].filter(Boolean).join(' ') || undefined);
        }
      } catch (e) {
        setConfirmedOnline(false);
        setBusy(false);
        if (zoned && e instanceof ApiError && ['DELIVERY_ONLINE_CONFIRMATION', 'DELIVERY_ZONE_MINIMUM',
          'DELIVERY_OUT_OF_ZONE', 'DELIVERY_ZONE_UNKNOWN'].includes(e.code ?? '')) retryQuote();
        if (e instanceof ApiError && e.code === 'DELIVERY_ORDER_CONFLICT') {
          const id = (e.details as { deliveryId?: unknown } | undefined)?.deliveryId;
          setExisting({ id: typeof id === 'string' ? id : undefined, conflict: true });
        } else if (!(e instanceof ApiError) || e.status >= 500 || e.status === 408) {
          setError(tr('Siparişin kaydedildiği doğrulanamadı. Bu ekrandan tekrar deneyin veya yeni sipariş açmadan önce panoyu kontrol edin.', 'Could not verify that the order was saved. Try again from this screen, or check the board before opening a new order.'));
        } else setError(errorText(e));
      }
    }}>
      {platform && <div className="grid"><label>{tr('Dış sipariş no', 'External order no.')}<RegisterInput label={tr('Dış sipariş no', 'External order no.')} name="external" required /></label><label>{tr('İlk ürünün platform kodu', 'Platform code of the first item')}<RegisterInput label={tr('İlk ürünün platform kodu', 'Platform code of the first item')} name="code" /></label></div>}
      <div className="order-entry__section stack order-entry__basket"><h3>{tr('Sepet', 'Basket')}</h3>
      {cart.length === 0 && <p className="order-entry__empty">{tr('Henüz ürün eklenmedi.', 'No items yet.')}</p>}
      {cart.map((line, i) => {
        const product = pkg?.items.find(it => it.id === line.menuItemId);
        return <div key={i} className="order-entry__line">
          <button type="button" className="order-entry__edit" aria-haspopup="dialog" title={tr('Not ve adet düzenle', 'Edit note and quantity')}
            disabled={busy || !product || prices[i] === null} onClick={() => product && setEditor({ item: product, index: i })}>
            <span>{product?.saleUnit === 'KG' ? kgText(line.quantity) + ' kg' : line.quantity} × {product?.name ?? tr('Ürün bulunamadı', 'Item not found')}{line.note && <small>{line.note}</small>}</span>
            <strong>{prices[i] === null ? (pkg ? tr('Mevcut değil', 'Not available') : '…') : fmtMoney(prices[i]!)}</strong>
          </button>
          <button type="button" disabled={busy} onClick={() => setCart(prev => prev.filter((_, n) => n !== i))}>{tr('Çıkar', 'Remove')}</button>
        </div>;
      })}
      </div>
      <div className="order-entry__section stack"><h3>{tr('Ödeme ve teslimat', 'Payment and delivery')}</h3><div className="grid dispatch-payment"><label>{tr('Ödeme', 'Payment')}<select disabled={busy} required value={pay} onChange={e => setPay(e.target.value)}>
          {!pay && <option disabled value="">{tr('Ödeme yöntemi seçin', 'Choose a payment method')}</option>}
          {Object.entries(payments).map(([v, name]) => <option key={v} value={v}>{t(name)}</option>)}</select></label>
        {platform ? <label key={platform}>{tr('Teslim saati', 'Delivery time')}<input name="time" type="datetime-local" /></label>
          : b.branch.scheduledOrders !== false && <OptionalDeliveryTime busy={busy} />}
      </div>
      {!pay && <small role="status">{tr('Önceki ödeme aktarılmadı. Yeni sipariş için ödeme yöntemini seçin.', 'The previous payment was not carried over. Choose a payment method for the new order.')}</small>}
      {zoned && customer?.addressId && <div className="stack">
        {quoteError ? <div role="alert">{quoteError} <button type="button" onClick={retryQuote}>{tr('Yeniden hesapla', 'Recalculate')}</button></div>
          : !quote ? <small role="status">{tr('Teslimat ücreti hesaplanıyor…', 'Calculating delivery fee…')}</small>
          : <><div className="row spread"><span>{tr('Teslimat ücreti', 'Delivery fee')}{quote.zone && <> · <bdi>{quote.zone.name}</bdi></>}</span>
            <strong>{fmtMoney(quote.fee)}</strong></div>
            {!!missing && <small role="status">{tr('En az {minimum} tutarında ürün gerekli. Sepete {missing} daha ekleyin.', 'The minimum order is {minimum}. Add {missing} more to the basket.', { minimum: fmtMoney(quote.minimum), missing: fmtMoney(missing) })}</small>}</>}
      </div>}
      {manualOnline && !waiting && !missing && !!cart.length && pkg && !unavailable &&
        <label><input type="checkbox" disabled={busy} checked={confirmedOnline}
          onChange={e => setConfirmedOnline(e.target.checked)} />
          {tr('Bu sipariş için {amount} tahsil edildiğini kontrol ettim.', 'I checked that {amount} was collected for this order.', { amount: fmtMoney(total) })}
        </label>}
      <div className="row">{noteChoices.map(({ text, on, blocked, next }) =>
        <button type="button" key={text} aria-pressed={on} disabled={blocked || busy} onClick={() => setNote(next)}>{tr(text, PRESET_ENGLISH[text])}</button>
      )}</div>
      {noteChoices.some(p => p.blocked) && <NoteLimitHint />}
      <NoteKeyboard value={note} onChange={setNote} label={tr('Teslim notu', 'Delivery note')} maxLength={DELIVERY_NOTE_MAX}><label>{tr('Teslim notu', 'Delivery note')}<input maxLength={DELIVERY_NOTE_MAX} value={note} enterKeyHint="done" onChange={e => setNote(e.target.value)}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
        }} /></label></NoteKeyboard>
      </div>
      {!!cart.length && needsAddress && <small role="status">{tr('Paket için müşteri adresi seçin veya Gel-al seçeneğine geçin.', 'Choose a customer address for delivery, or switch to takeaway.')}</small>}
      {!sourceAvailable && <p role="alert">{tr('Bu kanal kapatıldı. Açık bir sipariş kaynağı seçin.', 'This channel was closed. Choose an open order source.')}</p>}
      {!courierAvailable && <p role="alert">{tr('Teslimat bağlantısı kapatıldı. Başka bir teslimat yöntemi seçin.', 'The delivery connection was closed. Choose another delivery method.')}</p>}
      {pkg && unavailable && <p role="alert">{tr('Bu kanalda bulunmayan ürünleri sepetten çıkarın.', 'Remove items that are not available in this channel.')}</p>}
      {error && <p role="alert">{error}</p>}
      <button className="go order-entry__submit" disabled={!canSubmit}>{platform ? tr('Deneme siparişini al', 'Take test order') : tr('Siparişi aç', 'Open order')}{!!cart.length && !unavailable && !waiting && ' · ' + fmtMoney(total)}</button>
    </form>
    </div></div>
    {select && (select.item.kind === 'SET'
      ? <SetMenuDialog {...select} initial={editing && { quantity: editing.quantity, note: editing.note,
          selection: setSelectionFromPicks(select.item, editing.components, groups) }} />
      : <OptionDialog {...select} deliveryWeight={select.item.saleUnit === 'KG'} initial={editing && { quantity: editing.quantity, note: editing.note,
          selection: optionSelectionFromPicks(itemGroups(select.item, groups), editing.options) }} />)}
  </section>;
}

function OptionalDeliveryTime({ busy }: { busy: boolean }) {
  const { t: tr } = useLanguage();
  const [open, setOpen] = useState(false);
  return <div className="stack">
    {open && <label>{tr('Teslim saati', 'Delivery time')}<input name="time" type="datetime-local" /></label>}
    <button type="button" disabled={busy} aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? tr('Teslim saatini kaldır', 'Remove delivery time') : tr('Teslim saati ekle', 'Add delivery time')}
    </button>
  </div>;
}
