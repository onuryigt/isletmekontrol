/**
 * Panel adres defteri (Paket ve QR › Adres defteri).
 *
 * Satış ekranındaki `AddressBook` kasiyer içindir; panelde yönetici her adresi
 * ayrı satırda görür (müşteri, adres adı, açık adres, irtibat telefonu, saklama
 * süresi), yeni müşteriyi birden çok adresle tek seferde kaydeder, tek adresi
 * düzenler ve silmeyi onay penceresiyle yapar. Kayıt `/import` ucundan geçer:
 * aynı cep telefonu tek karta bağlanır, her satır bir adres ekler ya da günceller.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ApiError } from '../../../api/client';
import { CustomerCardDialog } from '../../panel/pos/customers/CustomerCardDialog';
import { CustomerTypesDialog } from '../../panel/pos/customers/CustomerTypesDialog';
import type { CardLinks, CustomerTypes } from '../../panel/pos/customers/cards';
import { importAddressFile, type NameChoice } from './addressFile';
import type { Address, Client, Customer } from './types';
import { dateFormat, t as translate, tx } from '../../../i18n';

const KINDS = [tx('Bireysel'), tx('Kurumsal')];
const kindText = (kind: string) => kind === KINDS[0] ? translate('Bireysel|müşteri') : translate(kind);
const LIMIT = 30;
const touch = { minHeight: 44 };

type AddressDraft = { key: number; id?: string; label: string; address: string; note: string; location: string; contact: string; neighborhood?: string; hadNeighborhood?: boolean };
type CustomerDraft = { name: string; kind: string; phone: string; addresses: AddressDraft[] };
type Listed = Customer & CardLinks;
type Conflicts = { row: number; customerId: string; name: string }[];
/** Telefon başka adla kayıtlıysa sunucu hiçbir satırı yazmaz, kayıtlı adları döner. */
const conflictsOf = (e: unknown) => (e instanceof ApiError && e.code === 'CUSTOMER_NAME_DIFFERENT' ? ((e.details as { conflicts?: Conflicts } | undefined)?.conflicts ?? []) : null);
type Row = { customer: Listed; address: Address | null };

let seq = 0;
const blankAddress = (a?: Address): AddressDraft => ({
  key: ++seq,
  id: a?.id,
  label: a?.label ?? '',
  address: a?.address ?? '',
  note: a?.note ?? '',
  location: a?.location ?? '',
  contact: a?.contact ?? '',
  neighborhood: a?.neighborhood ?? '',
  hadNeighborhood: !!a?.neighborhood,
});

/** Sunucunun kabul ettiği cep biçimi: 05XX…, 5XX… ya da 905XX… (boşluk, tire, parantez serbest). */
export function validMobile(raw: string): boolean {
  if (!/^[\d\s+()-]+$/.test(raw.trim())) return false;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `90${d.slice(1)}`;
  else if (d.length === 10 && d.startsWith('5')) d = `90${d}`;
  return /^905\d{9}$/.test(d);
}

/** Taslağın hatalarını alan anahtarıyla döndürür; boş nesne geçerli demektir. */
export function draftErrors(d: CustomerDraft): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.name.trim()) e.name = translate('Ad gerekli.');
  if (!d.kind.trim()) e.kind = translate('Müşteri tipi gerekli.');
  if (!validMobile(d.phone)) e.phone = translate('Geçerli bir cep telefonu girin (05XX XXX XX XX).');
  d.addresses.forEach((a, i) => {
    const touched = [a.label, a.note, a.location, a.contact, a.neighborhood ?? ''].some((v) => v.trim());
    if ((touched || a.id) && !a.address.trim()) e[`address.${i}`] = translate('Açık adres gerekli.');
    if (a.contact.trim() && !validMobile(a.contact)) e[`contact.${i}`] = translate('Geçerli bir cep telefonu girin.');
  });
  return e;
}

/** Taslağı `/import` satırlarına çevirir: her dolu adres bir satır; adres yoksa yalnız müşteri kartı. */
export function draftRows(d: CustomerDraft, onNameConflict?: NameChoice) {
  const base = { name: d.name.trim(), kind: d.kind.trim(), phone: d.phone.trim(), ...(onNameConflict ? { onNameConflict } : {}) };
  const filled = d.addresses.filter((a) => a.address.trim());
  if (!filled.length) return [base];
  return filled.map((a) => ({
    ...base,
    ...(a.id ? { addressId: a.id } : {}),
    address: a.address.trim(),
    note: a.note.trim(),
    location: a.location.trim(),
    label: a.label.trim(),
    contact: a.contact.trim(),
    // Kayıtlı mahalle silinebilir; hiç yazılmamışsa sunucu adresten okur.
    ...(a.neighborhood?.trim() || a.hadNeighborhood ? { neighborhood: a.neighborhood?.trim() ?? '' } : {}),
  }));
}

const retention = (iso: string) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }).format(t);
};

/** `branchId`: verilirse ve sunucu destekliyorsa müşteri kartı ve müşteri türleri açılır. */
export function PanelAddressBook({ api, download, branchId, businessId, manageTypes }: { api: Client; download?: () => void; branchId?: string; businessId?: string; manageTypes?: boolean }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [query, setQuery] = useState('');
  const [list, setList] = useState<Listed[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState<CustomerDraft | null>(null);
  const [mode, setMode] = useState<'new' | 'add' | 'edit'>('new');
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [removeError, setRemoveError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [conflict, setConflict] = useState<Conflicts | null>(null);
  const [fileConflict, setFileConflict] = useState<{ file: File; names: Conflicts } | null>(null);
  const [types, setTypes] = useState<CustomerTypes | null>(null);
  const [typesOpen, setTypesOpen] = useState(false);
  const [cardId, setCardId] = useState<string | null>(null);
  const n = useRef(0);

  async function loadTypes() {
    try {
      const r = await api.get<CustomerTypes | undefined>('/customer-types');
      setTypes(r?.types ? r : null);
    } catch (e) {
      // Uç yoksa sunucu eskidir: kart ve türler çıkmaz, defter eskisi gibi çalışır.
      if (!(e instanceof ApiError && e.status === 404)) setError(e);
    }
  }
  useEffect(() => {
    if (branchId) void loadTypes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, api]);
  const cards = !!branchId && !!types;
  const kinds = types?.types.length ? types.types.map((x) => x.name) : KINDS;

  async function load(q: string) {
    const mine = ++n.current;
    try {
      const rows = await api.post<Listed[]>('/customers', { query: q });
      if (mine === n.current) { setList(rows); setError(null); }
    } catch (e) {
      if (mine === n.current) setError(e);
    }
  }
  useEffect(() => {
    const t = setTimeout(() => void load(query), query ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, api]);

  const rows = useMemo<Row[]>(
    () => (list ?? []).flatMap((c): Row[] => (c.addresses.length ? c.addresses.map((a) => ({ customer: c, address: a })) : [{ customer: c, address: null }])),
    [list],
  );

  const open = (m: typeof mode, d: CustomerDraft) => { setMode(m); setDraft(d); setShowErrors(false); setSaveError(null); setConflict(null); };
  const openNew = () => open('new', { name: '', kind: kinds[0], phone: /^[\d\s+()-]{10,}$/.test(query.trim()) ? query.trim() : '', addresses: [blankAddress()] });
  const openAdd = (c: Customer) => open('add', { name: c.name, kind: c.kind, phone: c.phone, addresses: [blankAddress()] });
  const openEdit = (c: Customer, a: Address) => open('edit', { name: c.name, kind: c.kind, phone: c.phone, addresses: [blankAddress(a)] });

  const errors = draft ? draftErrors(draft) : {};
  const shown = (k: string) => (showErrors ? errors[k] : undefined);

  async function save(choice?: NameChoice) {
    if (!draft) return;
    if (Object.keys(errors).length) { setShowErrors(true); return; }
    setSaving(true);
    setSaveError(null);
    setConflict(null);
    try {
      const body = draftRows(draft, choice);
      await api.post('/import', { rows: body });
      setDraft(null);
      setMessage(mode === 'edit' ? translate('Adres güncellendi.') : body.length > 1 ? translate('{n} adres kaydedildi.', { n: body.length }) : translate('Müşteri kaydedildi.'));
      await load(query);
    } catch (e) {
      const names = conflictsOf(e);
      if (names?.length) setConflict(names);
      else setSaveError(e);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!removing?.address) return;
    setBusy(true);
    setRemoveError(null);
    try {
      await api.post(`/address/${removing.address.id}/remove`, {});
      setRemoving(null);
      setMessage(translate('Adres silindi.'));
      await load(query);
    } catch (e) {
      setRemoveError(e);
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File, choice?: NameChoice) {
    setUploading(true);
    setMessage('');
    setUploadError(null);
    setFileConflict(null);
    try {
      const count = await importAddressFile(api, file, choice);
      setMessage(translate('{n} satır içe aktarıldı.', { n: count }));
    } catch (e) {
      const names = conflictsOf(e);
      if (names?.length) setFileConflict({ file, names });
      else setUploadError(e);
    } finally {
      await load(query); // yarıda kalan yüklemede kaydedilen satırlar da görünsün
      setUploading(false);
    }
  }

  const setAddr = (i: number, patch: Partial<AddressDraft>) =>
    setDraft((d) => (d ? { ...d, addresses: d.addresses.map((a, j) => (j === i ? { ...a, ...patch } : a)) } : d));

  const linkText = (c: Listed) => [c.code && translate('Kod: {kod}', { kod: c.code }), c.party && translate('Cari: {ad}', { ad: c.party.name }), c.member && translate('Üye: {ad}', { ad: c.member.name }), c.hasTax && translate('Fatura bilgisi var')].filter(Boolean).join(' · ');
  const nameChoice = (pick: (c: NameChoice) => void, many: boolean) => (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
      <Button size="small" variant="outlined" sx={touch} disabled={saving || uploading} onClick={() => pick('KEEP')}>{many ? translate('Kayıtlı adları koru') : translate('Kayıtlı adı koru')}</Button>
      <Button size="small" variant="outlined" sx={touch} disabled={saving || uploading} onClick={() => pick('UPDATE')}>{many ? translate('Dosyadaki adları yaz') : translate('Adı değiştir')}</Button>
    </Stack>
  );

  const actions = (r: Row) => (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {cards && (
        <Button size="small" sx={touch} onClick={() => setCardId(r.customer.id)} aria-label={translate('{ad} müşteri kartını aç', { ad: r.customer.name })}>
          {translate('Kart|müşteri')}
        </Button>
      )}
      {r.address && (
        <Button size="small" sx={touch} onClick={() => openEdit(r.customer, r.address!)} aria-label={translate('{ad} {adres} düzenle', { ad: r.customer.name, adres: r.address.label || translate('adresini') })}>
          {translate('Düzenle')}
        </Button>
      )}
      <Button size="small" sx={touch} onClick={() => openAdd(r.customer)} aria-label={translate('{ad} için adres ekle', { ad: r.customer.name })}>
        {translate('Adres ekle')}
      </Button>
      {r.address && (
        <Button size="small" color="error" sx={touch} onClick={() => { setRemoveError(null); setRemoving(r); }} aria-label={translate('{ad} {adres} sil', { ad: r.customer.name, adres: r.address.label || translate('adresini') })}>
          {translate('Sil')}
        </Button>
      )}
    </Stack>
  );

  return (
    <Stack spacing={2} component="section" aria-labelledby="address-book-title">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Box>
          <Typography id="address-book-title" component="h2" variant="h6">{translate('Adres defteri')}</Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('Paket servis müşterileri ve adresleri. Aynı cep telefonu tek müşteri kartıdır; adresler saklama süresi dolunca silinir.')}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" sx={touch} onClick={openNew}>{translate('Yeni müşteri')}</Button>
          {cards && businessId && manageTypes && <Button variant="outlined" sx={touch} onClick={() => setTypesOpen(true)}>{translate('Müşteri türleri')}</Button>}
          {download && (
            <>
              <Button variant="outlined" sx={touch} onClick={download}>{translate('XLSX indir')}</Button>
              <Button variant="outlined" sx={touch} component="label" disabled={uploading}>
                {translate('XLSX yükle')}
                <input hidden type="file" accept=".xlsx" disabled={uploading} aria-label={translate('XLSX dosyası seç')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
              </Button>
            </>
          )}
        </Stack>
      </Stack>

      <TextField
        label={translate('Müşteri ara')}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={translate('Telefon, ad, müşteri kodu ya da tipi')}
        inputProps={{ 'aria-label': translate('Müşteri ara'), enterKeyHint: 'search' }}
        size="small"
        fullWidth
      />

      {message && <Typography role="status" variant="body2" color="success.main">{message}</Typography>}
      <ErrorAlert error={uploadError} />
      {fileConflict && (
        <Alert severity="warning" onClose={() => setFileConflict(null)}>
          {translate('Dosyadaki bazı telefonlar başka adla kayıtlı: {satirlar}. Hangi ad kalsın?', { satirlar: fileConflict.names.slice(0, 5).map((x) => translate('{n}. satır, kayıtlı ad {ad}', { n: x.row, ad: x.name })).join('; ') + (fileConflict.names.length > 5 ? ' …' : '') })}
          {nameChoice((c) => void upload(fileConflict.file, c), true)}
        </Alert>
      )}
      <ErrorAlert error={error} onRetry={() => void load(query)} />

      {list === null && !error ? (
        <Loading label={translate('Adresler yükleniyor')} />
      ) : list && !rows.length ? (
        <EmptyState
          title={query.trim() ? translate('Eşleşen müşteri yok') : translate('Henüz paket müşterisi yok')}
          text={query.trim() ? translate('Aramayı değiştirin ya da bu numarayla yeni müşteri ekleyin.') : translate('İlk müşteriyi ekleyin ya da adres şablonunu XLSX olarak yükleyin.')}
          action={<Button variant="contained" sx={touch} onClick={openNew}>{translate('Yeni müşteri')}</Button>}
        />
      ) : (
        <>
          {narrow ? (
            <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Adresler')}>
              {rows.map((r) => (
                <Box component="li" key={r.address?.id ?? r.customer.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                  <Typography fontWeight={600}>{r.customer.name} <Typography component="span" variant="body2" color="text.secondary">· {kindText(r.customer.kind)}</Typography></Typography>
                  <Typography variant="body2">{r.customer.phone}</Typography>
                  {linkText(r.customer) && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{linkText(r.customer)}</Typography>}
                  {r.address ? (
                    <>
                      <Typography variant="body2" sx={{ mt: 0.5 }}><strong>{r.address.label || translate('Adres')}</strong> · {r.address.address}</Typography>
                      {r.address.note && <Typography variant="body2" color="text.secondary">{r.address.note}</Typography>}
                      {r.address.contact && <Typography variant="body2">{translate('İrtibat')}: {r.address.contact}</Typography>}
                    </>
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{translate('Kayıtlı adres yok (gel-al müşterisi).')}</Typography>
                  )}
                  {actions(r)}
                </Box>
              ))}
            </Stack>
          ) : (
            <Box sx={{ overflowX: 'auto' }}>
              <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& th, & td': { textAlign: 'left', verticalAlign: 'top', p: 1, borderBottom: 1, borderColor: 'divider' }, '& th': { fontWeight: 600, fontSize: 13, color: 'text.secondary' } }}>
                <caption style={{ position: 'absolute', left: -9999 }}>{translate('Paket servis adresleri')}</caption>
                <thead>
                  <tr><th scope="col">{translate('Müşteri')}</th><th scope="col">{translate('Adres adı')}</th><th scope="col">{translate('Adres')}</th><th scope="col">{translate('İrtibat telefonu')}</th><th scope="col">{translate('Saklama')}</th><th scope="col">{translate('İşlemler|eylem')}</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.address?.id ?? r.customer.id}>
                      <td>
                        <Typography fontWeight={600} fontSize={14}>{r.customer.name}</Typography>
                        <Typography variant="body2" color="text.secondary">{r.customer.phone} · {kindText(r.customer.kind)}</Typography>
                        {linkText(r.customer) && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{linkText(r.customer)}</Typography>}
                      </td>
                      <td>{r.address ? r.address.label || '—' : '—'}</td>
                      <td>
                        {r.address ? (
                          <>
                            <Typography fontSize={14}>{r.address.address}</Typography>
                            {(r.address.neighborhood || r.address.note || r.address.location) && <Typography variant="body2" color="text.secondary">{[r.address.neighborhood, r.address.note, r.address.location].filter(Boolean).join(' · ')}</Typography>}
                          </>
                        ) : (
                          <Typography variant="body2" color="text.secondary">{translate('Kayıtlı adres yok')}</Typography>
                        )}
                      </td>
                      <td>{r.address?.contact || '—'}</td>
                      <td>{r.address ? retention(r.address.expiresAt) : '—'}</td>
                      <td style={{ minWidth: 200 }}>{actions(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </Box>
            </Box>
          )}
          {(list?.length ?? 0) >= LIMIT && (
            <Typography variant="body2" color="text.secondary" role="note">
              {translate('İlk {n} müşteri gösteriliyor. Daraltmak için ad ya da telefonla arayın; tüm liste için XLSX indirin.', { n: LIMIT })}
            </Typography>
          )}
        </>
      )}

      <Dialog open={!!draft} onClose={() => !saving && setDraft(null)} fullWidth maxWidth="sm" fullScreen={narrow} aria-labelledby="address-dialog-title">
        <DialogTitle id="address-dialog-title">{mode === 'new' ? translate('Yeni müşteri') : mode === 'add' ? translate('Adres ekle') : translate('Adresi düzenle')}</DialogTitle>
        {draft && (
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }} component="form" id="address-form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <ErrorAlert error={saveError} />
              {conflict && (
                <Alert severity="warning">
                  {translate('Bu telefon "{ad}" adına kayıtlı. Hangi ad kalsın?', { ad: conflict[0].name })}
                  {nameChoice((c) => void save(c), false)}
                </Alert>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField label={translate('Ad soyad')} required value={draft.name} disabled={mode !== 'new'} onChange={(e) => setDraft({ ...draft, name: e.target.value })} error={!!shown('name')} helperText={shown('name')} inputProps={{ maxLength: 80 }} fullWidth />
                <TextField select label={translate('Müşteri tipi')} required value={draft.kind} disabled={mode !== 'new'} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} sx={{ minWidth: 160 }}>
                  {[...new Set([...kinds, draft.kind])].map((k) => <MenuItem key={k} value={k}>{kindText(k)}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField label={translate('Cep telefonu')} required type="tel" value={draft.phone} disabled={mode !== 'new'} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} error={!!shown('phone')} helperText={shown('phone') ?? (mode === 'new' ? translate('Bu numara daha önce kayıtlıysa adresler o müşteriye eklenir.') : undefined)} inputProps={{ inputMode: 'tel', maxLength: 24 }} />

              {draft.addresses.map((a, i) => (
                <Box key={a.key} component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5, m: 0 }}>
                  <Stack direction="row" alignItems="center" justifyContent="space-between">
                    <Typography component="legend" fontWeight={600} fontSize={14}>{draft.addresses.length > 1 ? translate('Adres {n}', { n: i + 1 }) : translate('Adres')}</Typography>
                    {mode === 'new' && draft.addresses.length > 1 && (
                      <IconButton size="small" aria-label={translate('Adres {n} satırını kaldır', { n: i + 1 })} onClick={() => setDraft({ ...draft, addresses: draft.addresses.filter((_, j) => j !== i) })} sx={touch}>
                        <span aria-hidden>×</span>
                      </IconButton>
                    )}
                  </Stack>
                  <Stack spacing={1.5} sx={{ mt: 1 }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                      <TextField label={translate('Adres adı')} placeholder={translate('Ev, iş…')} value={a.label} onChange={(e) => setAddr(i, { label: e.target.value })} inputProps={{ maxLength: 60 }} fullWidth />
                      <TextField label={translate('İrtibat telefonu')} type="tel" value={a.contact} onChange={(e) => setAddr(i, { contact: e.target.value })} error={!!shown(`contact.${i}`)} helperText={shown(`contact.${i}`) ?? translate('Bu adrese özel; boşsa müşterinin numarası aranır.')} inputProps={{ inputMode: 'tel', maxLength: 24 }} fullWidth />
                    </Stack>
                    <TextField label={translate('Açık adres')} required={mode !== 'new' || i > 0} multiline minRows={2} value={a.address} onChange={(e) => setAddr(i, { address: e.target.value })} error={!!shown(`address.${i}`)} helperText={shown(`address.${i}`)} inputProps={{ maxLength: 300 }} />
                    <TextField label={translate('Mahalle')} value={a.neighborhood ?? ''} onChange={(e) => setAddr(i, { neighborhood: e.target.value })} helperText={translate('Teslimat bölgesi bu mahalleye göre bulunur.')} inputProps={{ maxLength: 80 }} />
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                      <TextField label={translate('Teslim notu')} placeholder={translate('Kat, daire, tarif')} value={a.note} onChange={(e) => setAddr(i, { note: e.target.value })} inputProps={{ maxLength: 140 }} fullWidth />
                      <TextField label={translate('Konum')} placeholder={translate('Semt ya da harita bağlantısı')} value={a.location} onChange={(e) => setAddr(i, { location: e.target.value })} inputProps={{ maxLength: 120 }} fullWidth />
                    </Stack>
                  </Stack>
                </Box>
              ))}
              {mode === 'new' && draft.addresses.length < 10 && (
                <Button sx={{ ...touch, alignSelf: 'flex-start' }} onClick={() => setDraft({ ...draft, addresses: [...draft.addresses, blankAddress()] })}>
                  {translate('Başka adres ekle')}
                </Button>
              )}
              {mode === 'new' && <Typography variant="body2" color="text.secondary">{translate('Adres yazmadan kaydederseniz müşteri gel-al için kaydedilir.')}</Typography>}
            </Stack>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setDraft(null)} disabled={saving} sx={touch}>{translate('Vazgeç')}</Button>
          <Button type="submit" form="address-form" variant="contained" disabled={saving} sx={touch}>{saving ? translate('Kaydediliyor…') : translate('Kaydet')}</Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        open={!!removing}
        title={translate('Adres silinsin mi?')}
        text={removing?.address ? translate('{ad} müşterisinin "{adres}" adresi silinecek. Açık siparişte kullanılan adres silinemez.', { ad: removing.customer.name, adres: removing.address.label || removing.address.address }) : ''}
        confirmLabel={translate('Sil')}
        danger
        busy={busy}
        error={removeError}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
      {cardId && branchId && <CustomerCardDialog id={cardId} branchId={branchId} businessId={businessId} types={types?.types ?? []} onClose={() => setCardId(null)} onSaved={() => void load(query)} />}
      {typesOpen && businessId && <CustomerTypesDialog businessId={businessId} onClose={() => { setTypesOpen(false); void loadTypes(); void load(query); }} />}
    </Stack>
  );
}
