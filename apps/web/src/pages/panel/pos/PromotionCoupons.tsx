/**
 * Tek kullanımlık kupon kodları: üretim, durum ve süzgeçler, CSV / Excel,
 * kullanılmamış kodun iptali (docs/pos-4b.md "Tek kullanımlık kupon").
 */
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Pagination, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useRef, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { currentLocale, t as translate } from '../../../i18n';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { COUPON_PREFIX, COUPON_SORTS, COUPON_STATUS, type CouponFilter, couponPath, couponPrefix, type CouponRow, type CouponStatus, POS_PROMOS_INVALIDATE, type Promotion, useCouponResult, useCoupons, ymdOf } from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { newOpId } from '../../pos/posApi';
import { useNarrow } from './common';
import { DateField } from './PromotionEditor';

const BADGE = { AVAILABLE: 'ahead', RESERVED: 'info', USED: 'locked', CANCELLED: 'behind' } as const;
const MAX = 10_000;
/** Durumun tarihi; oluşturulma ayrıca yazılır. */
const datesOf = (r: CouponRow) => [
  r.createdAt && translate('Oluşturuldu: {tarih}', { tarih: fmtDateTime(r.createdAt) }),
  r.status === 'USED' ? translate('Kullanıldı: {tarih}', { tarih: fmtDateTime(r.usedAt ?? r.at) })
    : r.status === 'RESERVED' ? translate('Adisyona girildi: {tarih}', { tarih: fmtDateTime(r.at) })
      : r.status === 'CANCELLED' ? translate('İptal edildi: {tarih}', { tarih: fmtDateTime(r.at) })
        : !r.createdAt && fmtDateTime(r.at),
];
const num = (n: number) => n.toLocaleString(currentLocale());

/** Kodların sonucu; seçilen partinin ya da hepsinin. Hiç kod kullanılmadıysa satır yoktur. */
function CouponOutcome({ promotionId, batchId, enabled }: { promotionId: string; batchId: string; enabled: boolean }) {
  const ds = useDs();
  const r = useCouponResult(promotionId, batchId, enabled).data;
  if (!r?.used) return null;
  const share = (r.used * 100) / r.made;
  return (
    <Box role="region" aria-label={translate('Kodların sonucu')} sx={{ border: `1px solid ${ds.line}`, borderRadius: 2, p: 1.5, display: 'grid', gap: 0.5 }}>
      <Typography fontWeight={700}>{translate('{made} kodun {used} tanesi kullanıldı (%{pct}).', { made: num(r.made), used: num(r.used), pct: share.toLocaleString(currentLocale(), { maximumFractionDigits: share < 1 ? 2 : 0 }) })}</Typography>
      <Typography variant="body2">{translate('Bu hesapların tutarı {tutar}, verilen indirim {indirim}.', { tutar: fmtMoney(r.sales, r.currency), indirim: fmtMoney(r.discount, r.currency) })}</Typography>
      {r.members > 0 && <Typography variant="body2">{translate('Kodu kullanan {n} üyenin {first} tanesi üye olarak ilk kez geldi; {back} tanesi sonraki bir gün yeniden geldi. Üye olmadan önceki gelişler bilinmez.', { n: num(r.members), first: num(r.first), back: num(r.back) })}</Typography>}
      {r.members < r.used && <Typography sx={{ fontSize: 12.5, color: ds.ink2 }}>{translate('Üyesi bilinmeyen hesaplarda kimin geldiği sayılamaz.')}</Typography>}
    </Box>
  );
}

export function CouponsDialog({ promotion, timezone, onClose }: { promotion: Promotion; timezone: string; onClose(): void }) {
  const ds = useDs();
  const narrow = useNarrow();
  const { api } = useSession();
  const [count, setCount] = useState('100');
  const [prefix, setPrefix] = useState('');
  const [code, setCode] = useState('');
  const [sort, setSort] = useState<(typeof COUPON_SORTS)[number]['key']>('');
  const [status, setStatus] = useState<CouponStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ticket, setTicket] = useState('');
  const [cashier, setCashier] = useState('');
  const [batchId, setBatchId] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState<{ ids: string[] } | { batchId: string } | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const filter: CouponFilter = {
    status: status || undefined, from: ymdOf(from) ?? undefined, to: ymdOf(to) ?? undefined, ticket: ticket || undefined, cashier: cashier.trim() || undefined, batchId: batchId || undefined, q: code.trim() || undefined,
    ...(sort ? { sort: sort.split(':')[0] as CouponFilter['sort'], dir: sort.split(':')[1] as CouponFilter['dir'] } : {}),
  };
  const q = useCoupons(promotion.id, filter, page);
  // Yanıtı kaybolan üretim yeniden gönderilince sunucu aynı partiyi döner; istek kimliği sonuç gelene dek değişmez.
  const request = useRef<{ id: string; count: number; prefix: string } | null>(null);
  const generate = useAccountMutation((a, n: number) => {
    if (request.current?.count !== n || request.current.prefix !== prefix) request.current = { id: newOpId(), count: n, prefix };
    return a.post(`/pos/ops/promotions/${promotion.id}/coupons`, { requestId: request.current.id, count: n, ...(prefix ? { prefix } : {}) });
  }, POS_PROMOS_INVALIDATE);
  const cancel = useAccountMutation((a, body: object) => a.post(`/pos/ops/promotions/${promotion.id}/coupons/cancel`, body), POS_PROMOS_INVALIDATE);

  /** Süzgeç değişince ilk sayfaya dönülür, seçim boşalır. */
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
    setPicked([]);
  };
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX;
  const prefixOk = COUPON_PREFIX.test(prefix);
  const data = q.data;
  const batch = data?.batches.find((b) => b.id === batchId);
  const free = data?.counts.AVAILABLE ?? 0;
  const download = async (format: 'csv' | 'xlsx') => {
    setExportError(null);
    try {
      const f = await api.download(couponPath(promotion.id, '/export', { ...filter, format }), `kuponlar.${format}`);
      saveBlob(f.blob, f.filename);
    } catch (e) {
      setExportError(e);
    }
  };

  return (
    <Dialog open onClose={(generate.isPending || cancel.isPending) ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-coupons-title">
      <DialogTitle id="pos-coupons-title">{translate('{ad}: kodlar', { ad: promotion.name })}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {!promotion.archived && (
            <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}
              onSubmit={(e) => { e.preventDefault(); if (valid && prefixOk && !generate.isPending) generate.mutate(n, { onSuccess: () => { request.current = null; } }); }}>
              <TextField
                label={translate('Kaç kod')}
                value={count}
                onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 5))}
                error={!valid}
                helperText={translate('1 ile 10.000 arası. Her kod bir kez kullanılır.')}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
                sx={{ width: { xs: '100%', sm: 220 } }}
              />
              <TextField
                label={translate('Ön ek (isteğe bağlı)')}
                value={prefix}
                onChange={(e) => setPrefix(couponPrefix(e.target.value))}
                disabled={generate.isPending}
                error={!prefixOk}
                helperText={prefixOk ? translate('Kod şöyle görünür: {kod}', { kod: [prefix, 'ABCDE-23456'].filter(Boolean).join('-') }) : translate('En çok 8 harf ya da rakam; Türkçe harf ve işaret kullanılmaz.')}
                slotProps={{ htmlInput: { autoCapitalize: 'characters', autoComplete: 'off', spellCheck: false } }}
                sx={{ width: { xs: '100%', sm: 300 } }}
              />
              <Button type="submit" variant="contained" disabled={!valid || !prefixOk || generate.isPending} sx={{ minHeight: 48 }}>
                {generate.isPending ? translate('Üretiliyor') : translate('Kod üret')}
              </Button>
            </Stack>
          )}
          <ErrorAlert error={generate.error ?? exportError} />
          <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v: CouponStatus | '' | null) => v !== null && change(setStatus)(v)} aria-label={translate('Kod durumu')} sx={{ flexWrap: 'wrap' }}>
            <ToggleButton value="" sx={{ minHeight: 44 }}>{translate('Tümü')}</ToggleButton>
            {(Object.keys(COUPON_STATUS) as CouponStatus[]).map((s) => (
              <ToggleButton key={s} value={s} sx={{ minHeight: 44 }}>{translate(COUPON_STATUS[s])}{data ? ` ${num(data.counts[s])}` : ''}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <TextField label={translate('Kod ara')} value={code} onChange={(e) => change(setCode)(e.target.value.slice(0, 32))} slotProps={{ htmlInput: { autoComplete: 'off', spellCheck: false } }} sx={{ width: 190 }} />
            <DateField label={translate('Başlangıç')} value={from} onChange={change(setFrom)} />
            <DateField label={translate('Bitiş')} value={to} onChange={change(setTo)} />
            <TextField label={translate('Adisyon no')} value={ticket} onChange={(e) => change(setTicket)(e.target.value.replace(/\D/g, '').slice(0, 9))} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 130 }} />
            <TextField label={translate('Kasiyer')} value={cashier} onChange={(e) => change(setCashier)(e.target.value.slice(0, 80))} sx={{ width: 170 }} />
            {!!data && data.batches.length > 1 && (
              <TextField select label={translate('Parti')} value={batchId} onChange={(e) => change(setBatchId)(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} sx={{ width: 230 }}>
                <MenuItem value="">{translate('Tümü')}</MenuItem>
                {data.batches.map((b) => <MenuItem key={b.id} value={b.id}>{translate('{tarih} · {n} kod', { tarih: fmtDateTime(b.createdAt), n: num(b.count) })}</MenuItem>)}
              </TextField>
            )}
            <TextField select label={translate('Sırala')} value={sort} onChange={(e) => change(setSort)(e.target.value as typeof sort)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} sx={{ width: 260 }}>
              {COUPON_SORTS.map((o) => <MenuItem key={o.key} value={o.key}>{translate(o.label)}</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" disabled={!data?.total} onClick={() => void download('csv')} sx={{ minHeight: 44 }}>{translate('CSV indir')}</Button>
            <Button variant="outlined" disabled={!data?.total} onClick={() => void download('xlsx')} sx={{ minHeight: 44 }}>{translate('Excel indir')}</Button>
            {picked.length > 0 && <Button color="error" onClick={() => setCancelling({ ids: picked })} sx={{ minHeight: 44 }}>{translate('Seçilen {n} kodu iptal et', { n: picked.length })}</Button>}
            {!picked.length && batch && free > 0 && <Button color="error" onClick={() => setCancelling({ batchId: batch.id })} sx={{ minHeight: 44 }}>{translate('Partinin kullanılmamış kodlarını iptal et')}</Button>}
          </Stack>
          <CouponOutcome promotionId={promotion.id} batchId={batchId} enabled={!!data?.results && data.batches.length > 0} />
          {q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !data ? <Loading label={translate('Kodlar yükleniyor')} /> : !data.rows.length ? (
            <EmptyState title={data.batches.length ? translate('Bu süzgeçte kod yok') : translate('Henüz kod üretilmedi')} />
          ) : (
            <Stack component="ul" aria-label={translate('Kodlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {data.rows.map((r) => (
                <Stack key={r.id} component="li" direction="row" spacing={1} alignItems="center" sx={{ minHeight: 48, borderBottom: `1px solid ${ds.line}` }}>
                  <Checkbox
                    disabled={r.status !== 'AVAILABLE'}
                    checked={picked.includes(r.id)}
                    onChange={(e) => setPicked((x) => (e.target.checked ? [...x, r.id] : x.filter((id) => id !== r.id)))}
                    slotProps={{ input: { 'aria-label': translate('{kod} kodunu seç', { kod: r.code }) } }}
                    sx={{ width: 44, height: 44 }}
                  />
                  <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1.5 }}>
                    <Typography component="span" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.code}</Typography>
                    <StatusBadge status={BADGE[r.status]} label={translate(COUPON_STATUS[r.status])} />
                    <Typography component="span" sx={{ fontSize: 13, color: ds.ink2 }}>
                      {[...datesOf(r), r.ticketNumber === null ? null : translate('Adisyon {no}', { no: r.ticketNumber }), r.cashier, r.claimedAt ? translate('Uygulamaya eklendi: {tarih}', { tarih: fmtDateTime(r.claimedAt) }) : null].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          )}
          {!!data && data.total > data.pageSize && (
            <Pagination page={page} count={Math.ceil(data.total / data.pageSize)} onChange={(_, p) => { setPage(p); setPicked([]); }} size={narrow ? 'medium' : 'large'} sx={{ alignSelf: 'center', '& .MuiPaginationItem-root': { minWidth: 44, height: 44 } }} />
          )}
          <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('Adisyona girilen kod 4 saat ayrılı kalır; adisyon iptal olursa hemen serbest kalır. Tarihler {timezone} saatine göre süzülür.', { timezone })}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={generate.isPending || cancel.isPending} sx={{ minHeight: 44 }}>{translate('Kapat')}</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!cancelling}
        title={translate('Kodları iptal et')}
        text={translate('İptal edilen kod bir daha kullanılamaz. Kullanılmış ve adisyondaki kodlar değişmez.')}
        confirmLabel={translate('İptal et')}
        danger
        busy={cancel.isPending}
        error={cancel.error}
        onClose={() => { cancel.reset(); setCancelling(null); }}
        onConfirm={() => cancelling && cancel.mutate(cancelling, { onSuccess: () => { setCancelling(null); setPicked([]); } })}
      />
    </Dialog>
  );
}
