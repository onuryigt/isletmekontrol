/**
 * Müşteri kartı: harcama özeti, sipariş geçmişi, tür, fatura bilgisi, bağlı cari ve üye.
 * Fatura bilgisini görme yetkisi yoksa sunucu yalnız var olduğunu söyler (`hasTax`); ekran "yok" yazmaz.
 */
import { Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Pagination, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';

import { ErrorAlert, Loading } from '../../../../components/common';
import { ResponsiveTable, useNarrowScreen } from '../../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../../components/ui';
import { currentLocale, t, tx } from '../../../../i18n';
import { fmtDate, fmtMoney, timeOf } from '../../../../lib/format';
import { LEDGER_READERS } from '../../../../lib/ledger';
import { LOYALTY_ALL, useLoyaltyMembers } from '../../../../lib/loyalty';
import { canAny } from '../../../../lib/permissions';
import { ORDER_TYPE_TEXT } from '../../../../lib/posOps';
import { CHANNEL_LABEL } from '../../../../lib/posPriceVersions';
import { useAccountMutation } from '../../../../lib/queries';
import { useAccess, useSession } from '../../../../lib/session';
import { validateTaxId } from '../../../../lib/taxId';
import { PartySelect } from '../../finance/ledgerCommon';
import { type CardCustomer, cardChanges, cardDraft, type CardDraft, type CardOrder, type CustomerCard, type CustomerCost, type CustomerType, detailErrors, type Extra, GENDER_TEXT, type Gender, makeMain, MAX_EXTRA, MAX_TAXES, taxDraft, taxEmpty, type TaxEntryDraft, taxErrors, taxesErrors, type TaxDraft, TAX_LABEL, TAX_MAX } from './cards';

const KEY = 'pos-customer-card';
const PAGE = 20;
const touch = { minHeight: 44 };
const STATUS = { OPEN: ['info', tx('Açık')], PAID: ['ahead', tx('Ödendi')], CANCELLED: ['locked', tx('İptal|durum')] } as const;
const when = (iso: string) => `${fmtDate(iso)} ${timeOf(iso)}`;
const qty = (n: number) => n.toLocaleString(currentLocale(), { maximumFractionDigits: 3 });
/** Eski kayıtların hazır iki tipi çevrilir; elle yazılan ad olduğu gibi görünür. */
export const kindName = (kind: string) => (kind === 'Bireysel' ? t('Bireysel|müşteri') : t(kind));

function OrderStatus({ o }: { o: CardOrder }) {
  const [status, label] = STATUS[o.status as keyof typeof STATUS] ?? ['info', o.status];
  if (o.status === 'PAID' && o.refunded > 0) return <StatusBadge status="behind" label={o.refunded >= o.total ? t('Tamamı iade') : t('Kısmi iade')} />;
  return <StatusBadge status={status} label={t(label)} />;
}
const channelOf = (o: CardOrder) => [t(ORDER_TYPE_TEXT[o.orderType] ?? o.orderType), o.channel && o.channel !== o.orderType && CHANNEL_LABEL[o.channel] ? t(CHANNEL_LABEL[o.channel]) : ''].filter(Boolean).join(' · ');
const itemsOf = (o: CardOrder) => o.items.map((i) => `${qty(i.quantity)} × ${i.name}`).join(', ') || '–';
const amountOf = (o: CardOrder) => fmtMoney(o.status === 'PAID' ? o.net : o.total);

export function CustomerCardDialog({ id, branchId, businessId, types, onClose, onSaved }: { id: string; branchId: string; businessId?: string; types: CustomerType[]; onClose(): void; onSaved(): void }) {
  const narrow = useNarrowScreen();
  const { api, accountId } = useSession();
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(false);
  const url = `/pos/delivery/${branchId}/customers/${id}`;
  const q = useQuery({ queryKey: [KEY, accountId, url, page], queryFn: () => api.get<CustomerCard>(`${url}?page=${page}&pageSize=${PAGE}`), enabled: !!accountId, placeholderData: keepPreviousData });
  const costs = useQuery({ queryKey: [KEY, accountId, url, 'cost'], queryFn: () => api.get<CustomerCost>(`${url}/cost`), enabled: !!accountId }).data;
  const c = q.data?.customer, s = q.data?.stats, h = q.data?.history;
  const notes = s ? [s.open && t('Açık sipariş: {n}', { n: s.open }), s.cancelled && t('İptal edilen sipariş: {n}', { n: s.cancelled }), s.refundedOrders && t('Tamamı iade edilen sipariş: {n}', { n: s.refundedOrders }), s.refunded && t('İade edilen tutar: {tutar}', { tutar: fmtMoney(s.refunded) })].filter(Boolean) : [];
  const pages = h ? Math.ceil(h.count / h.pageSize) : 0;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="customer-card-title">
      <DialogTitle id="customer-card-title" sx={{ overflowWrap: 'anywhere' }}>{c?.name ?? t('Müşteri kartı')}</DialogTitle>
      <DialogContent dividers>
        {!q.data ? (q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Loading label={t('Müşteri kartı yükleniyor')} />) : editing ? (
          <EditForm c={c!} url={url} businessId={businessId} types={types} onDone={(saved) => { setEditing(false); if (saved) { setPage(0); onSaved(); } }} />
        ) : (
          <Stack spacing={2.5}>
            {q.isError && <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />}
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
              <StatTile label={t('Ödenen sipariş')} value={s!.orders.toLocaleString(currentLocale())} />
              <StatTile label={t('Toplam harcama')} value={fmtMoney(s!.total)} note={s!.refunded ? t('İadeler düşüldü') : undefined} />
              <StatTile label={t('Ortalama sipariş')} value={s!.average === null ? '–' : fmtMoney(s!.average)} />
              <StatTile label={t('Son sipariş')} value={s!.lastAt ? fmtDate(s!.lastAt) : '–'} />
              {costs?.state === 'OK' && <>
                <StatTile label={t('Tahmini maliyet')} value={costs.cost === null ? '–' : fmtMoney(costs.cost)} note={costs.covered < costs.lines ? t('Reçetesi ya da fiyatı eksik ürün var') : undefined} />
                <StatTile label={t('Tahmini brüt kâr')} value={costs.grossProfit === null ? '–' : fmtMoney(costs.grossProfit)} note={t('KDV hariç')} />
              </>}
            </Box>
            {costs?.state === 'OK' && <Typography variant="body2" color="text.secondary">{costs.text}</Typography>}
            {notes.length > 0 && <Typography variant="body2" color="text.secondary">{notes.join(' · ')}</Typography>}
            <Info c={c!} onEdit={() => setEditing(true)} />
            <Box>
              <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>{t('Sipariş geçmişi')}</Typography>
              <ResponsiveTable
                label={t('Sipariş geçmişi')}
                rows={h!.orders}
                rowKey={(o) => o.ticketId}
                empty={t('Bu müşterinin siparişi yok.')}
                card={(o) => ({
                  label: t('Adisyon {no}', { no: o.number }),
                  title: when(o.at),
                  subtitle: `${t('Adisyon {no}', { no: o.number })} · ${channelOf(o)}`,
                  amount: amountOf(o),
                  badge: <OrderStatus o={o} />,
                  fields: [{ label: t('Ürünler'), value: itemsOf(o) }, o.refunded > 0 && { label: t('İade'), value: fmtMoney(o.refunded) }],
                })}
              >
                <Table size="small" aria-label={t('Sipariş geçmişi')}>
                  <TableHead><TableRow><TableCell>{t('Tarih')}</TableCell><TableCell>{t('Sipariş türü')}</TableCell><TableCell>{t('Ürünler')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell align="right">{t('Tutar')}</TableCell></TableRow></TableHead>
                  <TableBody>
                    {h!.orders.map((o) => (
                      <TableRow key={o.ticketId} sx={{ '& td': { verticalAlign: 'top' } }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{when(o.at)}<Typography variant="body2" color="text.secondary">{t('Adisyon {no}', { no: o.number })}</Typography></TableCell>
                        <TableCell>{channelOf(o)}</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{itemsOf(o)}</TableCell>
                        <TableCell><OrderStatus o={o} /></TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{amountOf(o)}{o.refunded > 0 && <Typography variant="body2" color="text.secondary">{t('İade {tutar}', { tutar: fmtMoney(o.refunded) })}</Typography>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ResponsiveTable>
              {pages > 1 && <Pagination page={page + 1} count={pages} disabled={q.isFetching} onChange={(_, p) => setPage(p - 1)} sx={{ mt: 2, '& ul': { justifyContent: 'center' }, '& .MuiPaginationItem-root': { minWidth: 44, height: 44 } }} />}
            </Box>
          </Stack>
        )}
      </DialogContent>
      {!editing && <DialogActions><Button sx={touch} onClick={onClose}>{t('Kapat')}</Button></DialogActions>}
    </Dialog>
  );
}

function Info({ c, onEdit }: { c: CardCustomer; onEdit(): void }) {
  const b = c.billing;
  const rows: [string, string][] = [
    [t('Telefon'), c.phone],
    [t('Müşteri türü'), kindName(c.kind)],
    ...(c.code ? [[t('Müşteri kodu'), c.code]] as [string, string][] : []),
    ...(c.email ? [[t('E-posta'), c.email]] as [string, string][] : []),
    ...(c.gender ? [[t('Cinsiyet'), t(GENDER_TEXT[c.gender])]] as [string, string][] : []),
    [t('Fatura bilgisi'), b ? [b.title ?? [b.firstName, b.lastName].filter(Boolean).join(' '), b.taxId, b.taxOffice, b.source === 'PARTY' && t('bağlı cariden')].filter(Boolean).join(' · ') : c.hasTax ? t('Kayıtlı; görme yetkiniz yok') : t('Yok')],
    ...(c.taxCount ? [[t('Ek fatura kayıtları'), c.taxes ? c.taxes.map((x) => `${x.label} · ${x.taxId}`).join(', ') : t('Kayıtlı; görme yetkiniz yok')]] as [string, string][] : []),
    ...(c.promotions?.length ? [[t('Müşteriye özel indirimler'), c.promotions.map((p) => p.name).join(', ')]] as [string, string][] : []),
    [t('Cari hesap'), c.party?.name ?? t('Bağlı değil')],
    ...(c.extra ?? []).map((x): [string, string] => [x.label, x.value]),
    [t('Sadakat üyesi'), c.member ? `${c.member.name}${c.memberLinked ? '' : ` · ${t('aynı telefondan bulundu')}`}` : t('Bağlı değil')],
  ];
  return (
    <Box component="section" aria-label={t('Müşteri bilgileri')} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Müşteri bilgileri')}</Typography>
        <Button sx={touch} onClick={onEdit}>{t('Düzenle')}</Button>
      </Stack>
      <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        {rows.map(([label, value], i) => (
          <Box key={i} sx={{ minWidth: 0 }}>
            <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
            <Typography component="dd" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function EditForm({ c, url, businessId, types, onDone }: { c: CardCustomer; url: string; businessId?: string; types: CustomerType[]; onDone(saved: boolean): void }) {
  const { data: access } = useAccess();
  const qc = useQueryClient();
  // Form açıldığı andaki değerlerle karşılaştırılır; arkadaki yenileme yazılanı değiştirmez.
  const [before] = useState(() => cardDraft(c));
  const [d, setD] = useState<CardDraft>(before);
  const [tried, setTried] = useState(false);
  const hidden = !!c.hasTax && !c.tax;
  const set = (patch: Partial<CardDraft>) => setD((x) => ({ ...x, ...patch }));
  const setEntry = (i: number, patch: (x: TaxEntryDraft) => TaxEntryDraft) => setD((x) => ({ ...x, taxes: x.taxes.map((r, j) => (j === i ? patch(r) : r)) }));
  const save = useAccountMutation((api, body: object) => api.put<CustomerCard>(url, body), []);
  const errors = taxErrors(d.tax);
  const wrong = detailErrors(d);
  const entryErrors = taxesErrors(d.taxes);
  const setExtra = (i: number, patch: Partial<Extra>) => setD((x) => ({ ...x, extra: x.extra.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const body = cardChanges(before, d);
  const bad = !d.name.trim() || d.phone.replace(/\D/g, '').length < 10 || Object.keys(errors).length > 0 || Object.keys(wrong).length > 0 || entryErrors.some((e) => Object.keys(e).length > 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (bad || save.isPending) return;
    if (!Object.keys(body).length) return onDone(false);
    save.mutate(body, { onSuccess: async () => { await qc.invalidateQueries({ queryKey: [KEY] }); onDone(true); } });
  };
  // Tanımlı tür varsa liste odur; eski metni olan müşteride o metin de seçili kalır.
  const options = [...types.map((x) => ({ value: 't:' + x.id, label: x.name })), ...[...new Set([...(types.length ? [] : ['Bireysel', 'Kurumsal']), ...(c.typeId ? [] : [c.kind])])].map((k) => ({ value: 'k:' + k, label: kindName(k) }))];
  if (!options.some((o) => o.value === before.type)) options.push({ value: before.type, label: kindName(c.kind) });
  const two = { display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } };
  return (
    <Stack component="form" spacing={2.5} noValidate onSubmit={submit} sx={{ pt: 1 }}>
      <ErrorAlert error={save.error} />
      <Box sx={two}>
        <TextField fullWidth required label={t('Ad soyad')} value={d.name} onChange={(e) => set({ name: e.target.value })} error={tried && !d.name.trim()} helperText={tried && !d.name.trim() ? t('Bu alan gerekli.') : undefined} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField fullWidth required type="tel" label={t('Cep telefonu')} value={d.phone} onChange={(e) => set({ phone: e.target.value })} error={tried && d.phone.replace(/\D/g, '').length < 10} helperText={d.phone !== before.phone ? t('Telefon değişince eski telefonla açılmış kasa adisyonları bu kartta görünmez.') : undefined} slotProps={{ htmlInput: { inputMode: 'tel', maxLength: 24 } }} />
        <TextField select fullWidth label={t('Müşteri türü')} value={d.type} onChange={(e) => set({ type: e.target.value })}>
          {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
      </Box>
      <Box component="section" aria-label={t('Fatura bilgisi')}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Fatura bilgisi')}</Typography>
          {!hidden && !taxEmpty(d.tax) && <Button color="error" sx={touch} onClick={() => set({ tax: taxDraft(null) })}>{t('Bilgiyi temizle')}</Button>}
        </Stack>
        {hidden ? <Alert severity="info">{t('Bu müşterinin fatura bilgisi kayıtlı; görme yetkiniz yok.')}</Alert> : (
          <Box sx={two}>
            <TaxFields tax={d.tax} errors={tried ? errors : {}} onChange={(k, v) => setD((x) => ({ ...x, tax: { ...x.tax, [k]: v } }))} />
          </Box>
        )}
      </Box>
      {c.taxes && (
        <Box component="section" aria-label={t('Ek fatura kayıtları')}>
          <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Ek fatura kayıtları')}</Typography>
          <Typography variant="body2" color="text.secondary">{t('Müşteri başka bir şirket ya da kişi adına fatura isterse kasada buradan seçilir.')}</Typography>
          {d.taxes.map((x, i) => (
            <Box key={i} role="group" aria-label={t('Fatura kaydı {n}', { n: i + 1 })} sx={{ mt: 2, p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
              <Box sx={two}>
                <TextField fullWidth required label={t('Kaydın adı')} placeholder={t('Yazlık şube')} value={x.label} onChange={(e) => setEntry(i, (r) => ({ ...r, label: e.target.value }))} error={tried && !!entryErrors[i].label} helperText={tried && entryErrors[i].label ? t(entryErrors[i].label!) : undefined} slotProps={{ htmlInput: { maxLength: 40 } }} sx={{ gridColumn: { sm: '1 / -1' } }} />
                <TaxFields tax={x.tax} errors={tried ? entryErrors[i] : {}} onChange={(k, v) => setEntry(i, (r) => ({ ...r, tax: { ...r.tax, [k]: v } }))} />
              </Box>
              <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                <Button sx={touch} disabled={taxEmpty(x.tax)} aria-label={t('Fatura kaydı {n}: ana kayıt yap', { n: i + 1 })} onClick={() => setD((y) => ({ ...y, ...makeMain(y, i) }))}>{t('Ana kayıt yap')}</Button>
                <Button color="error" sx={touch} aria-label={t('Fatura kaydı {n}: kaldır', { n: i + 1 })} onClick={() => set({ taxes: d.taxes.filter((_, j) => j !== i) })}>{t('Kaldır')}</Button>
              </Stack>
            </Box>
          ))}
          <Button sx={{ ...touch, mt: 1 }} disabled={d.taxes.length >= MAX_TAXES} onClick={() => set({ taxes: [...d.taxes, { label: '', tax: taxDraft(null) }] })}>{t('Fatura kaydı ekle')}</Button>
        </Box>
      )}
      {c.code !== undefined && (
        <Box component="section" aria-label={t('Ek bilgiler')}>
          <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>{t('Ek bilgiler')}</Typography>
          <Box sx={two}>
            <TextField fullWidth label={t('Müşteri kodu')} value={d.code} onChange={(e) => set({ code: e.target.value })} error={tried && !!wrong.code} helperText={tried && wrong.code ? t(wrong.code) : t('Adres defterinde bu kodla aranır.')} slotProps={{ htmlInput: { maxLength: 30, autoCapitalize: 'characters' } }} />
            <TextField select fullWidth label={t('Cinsiyet')} value={d.gender} onChange={(e) => set({ gender: e.target.value as Gender | '' })} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">{t('Belirtilmedi')}</MenuItem>
              {(Object.keys(GENDER_TEXT) as Gender[]).map((g) => <MenuItem key={g} value={g}>{t(GENDER_TEXT[g])}</MenuItem>)}
            </TextField>
            <TextField fullWidth type="email" label={t('Müşterinin e-postası')} value={d.email} onChange={(e) => set({ email: e.target.value })} error={tried && !!wrong.email} helperText={tried && wrong.email ? t(wrong.email) : undefined} sx={{ gridColumn: { sm: '1 / -1' } }} slotProps={{ htmlInput: { maxLength: 254 } }} />
          </Box>
          {d.extra.map((r, i) => {
            const error = tried ? wrong[`extra.${i}`] : undefined;
            return (
              <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} role="group" aria-label={t('Ek alan {n}', { n: i + 1 })} sx={{ mt: 2, alignItems: { sm: 'flex-start' } }}>
                <TextField fullWidth label={t('Alanın adı')} placeholder={t('Araç plakası')} value={r.label} onChange={(e) => setExtra(i, { label: e.target.value })} error={!!error} helperText={error ? t(error) : undefined} slotProps={{ htmlInput: { maxLength: 40 } }} />
                <TextField fullWidth label={t('Değeri')} value={r.value} onChange={(e) => setExtra(i, { value: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
                <Button color="error" sx={{ ...touch, flexShrink: 0 }} aria-label={t('Ek alan {n}: kaldır', { n: i + 1 })} onClick={() => set({ extra: d.extra.filter((_, j) => j !== i) })}>{t('Kaldır')}</Button>
              </Stack>
            );
          })}
          <Button sx={{ ...touch, mt: 1 }} disabled={d.extra.length >= MAX_EXTRA} onClick={() => set({ extra: [...d.extra, { label: '', value: '' }] })}>{t('Ek alan ekle')}</Button>
        </Box>
      )}
      <Box component="section" aria-label={t('Bağlı hesaplar')}>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Bağlı hesaplar')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('Yeni siparişte veresiye bağlı cariye, puan bağlı üyeye yazılır.')}</Typography>
        <Box sx={two}>
          {canAny(access, LEDGER_READERS) ? (
            <PartySelect businessId={businessId} role="CUSTOMER" label={t('Cari hesap')} value={d.partyId} fallbackName={c.party?.name} onChange={(p) => set({ partyId: p?.id ?? null })} />
          ) : <TextField fullWidth disabled size="small" label={t('Cari hesap')} value={c.party?.name ?? t('Bağlı değil')} />}
          {canAny(access, LOYALTY_ALL) ? (
            <MemberSelect businessId={businessId} value={d.memberId} current={c.member ?? null} auto={!c.memberLinked && !!c.member} onChange={(memberId) => set({ memberId })} />
          ) : <TextField fullWidth disabled size="small" label={t('Sadakat üyesi')} value={c.member?.name ?? t('Bağlı değil')} />}
        </Box>
      </Box>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button sx={touch} disabled={save.isPending} onClick={() => onDone(false)}>{t('Vazgeç')}</Button>
        <Button type="submit" variant="contained" sx={touch} disabled={save.isPending}>{save.isPending ? t('Kaydediliyor…') : t('Kaydet')}</Button>
      </Stack>
    </Stack>
  );
}

/** Fatura bilgisinin alanları; numaraya göre şirket unvanı ya da ad soyad sorulur. */
function TaxFields({ tax, errors, onChange }: { tax: TaxDraft; errors: Partial<Record<keyof TaxDraft, string>>; onChange(k: keyof TaxDraft, v: string): void }) {
  const id = validateTaxId(tax.taxId);
  const person = id.ok ? id.kind === 'TCKN' : tax.taxId.replace(/\D/g, '').length === 11;
  const field = (k: keyof TaxDraft, extra: object = {}) => (
    <TextField fullWidth label={t(TAX_LABEL[k])} value={tax[k]} onChange={(e) => onChange(k, e.target.value)} error={!!errors[k]} helperText={errors[k] ? t(errors[k]!) : undefined} slotProps={{ htmlInput: { maxLength: TAX_MAX[k], ...(k === 'taxId' ? { inputMode: 'numeric' } : {}) } }} {...extra} />
  );
  return (
    <>
      {field('taxId')}
      {person ? <>{field('firstName')}{field('lastName')}</> : field('title')}
      {field('taxOffice')}{field('city')}{field('district')}{field('email', { type: 'email' })}
      {field('address', { multiline: true, minRows: 2, sx: { gridColumn: { sm: '1 / -1' } } })}
    </>
  );
}

type Member = { id: string; name: string; code: string; hasPhone?: boolean };
/** Telefonu olmayan üye siparişe yazılamaz; sunucu bağı kabul etmez. */
function MemberSelect({ businessId, value, current, auto, onChange }: { businessId?: string; value: string | null; current: Member | null; auto: boolean; onChange(id: string | null): void }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<Member | null>(value ? current : null);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useLoyaltyMembers({ businessId, q: search, limit: 20 }, search.length > 2);
  const waiting = text.trim() !== search || list.isFetching;
  return (
    <Autocomplete
      size="small"
      fullWidth
      options={search.length > 2 ? (list.data?.items ?? []) as Member[] : []}
      value={chosen}
      filterOptions={(x) => x}
      getOptionLabel={(m) => `${m.name} · ${m.code}${m.hasPhone === false ? ` · ${t('telefonu yok')}` : ''}`}
      getOptionDisabled={(m) => m.hasPhone === false}
      getOptionKey={(m) => m.id}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, m) => { setChosen(m); onChange(m?.id ?? null); }}
      onInputChange={(_, v, why) => setText(why === 'input' ? v : '')}
      noOptionsText={text.trim().length < 3 ? t('En az üç harf yazın') : waiting ? t('Aranıyor…') : list.isError ? t('Üyeler okunamadı') : t('Üye bulunamadı')}
      renderInput={(params) => <TextField {...params} label={t('Sadakat üyesi')} helperText={auto && !chosen && current ? t('{ad} aynı telefondan bulundu. Başka üye için arayıp seçin.', { ad: current.name }) : undefined} />}
    />
  );
}
