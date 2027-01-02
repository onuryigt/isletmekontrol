/**
 * Müşteri uygulaması değerlendirmeleri: yıldız dağılımı, tarih, şube ve yıldız süzgeci, sayfalı liste,
 * fişe geçiş ve üyeye yanıt. Yanıtta `paged` yoksa sunucu eskidir: süzgeç gönderilmez, düşük yıldız
 * gelen kayıtların içinden seçilir.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, LinearProgress, Link, MenuItem, Rating, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { t as translate } from '../../../i18n';
import { type DayRange, presetRange } from '../../../lib/dateRange';
import { FEEDBACK_TOPIC_LABEL, type FeedbackTopic, type FeedbackTopicCounts } from '../../../lib/feedbackTopics';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { RatingCauses } from './RatingCauses';

interface RatingRow {
  id: string; kind: 'VISIT' | 'ORDER'; stars: number; comment: string | null; reply: string | null; memberName: string; branchName: string | null; createdAt: string;
  /** Ayrı puanlar ve alınan ürünler (eski sunucuda yok). */
  productStars?: number | null; serviceStars?: number | null; products?: string[];
  /** Fişin bahşişi (bahşişsizde ve fişe yetki yoksa boş; eski sunucuda yok). */
  tip?: { amount: number; currency: string | null } | null;
  receipt?: { receiptNo: string | null; ticketNumber: number | null; link: string | null } | null;
}
export interface RatingList { paged?: boolean; /** Düşük puanların nedeni sorulabilir. */ causes?: boolean; average: number | null; count: number; distribution?: Record<string, number>; parts?: Record<'product' | 'service', { average: number | null; count: number }>; /** Memnun kalmayanların yorumlarında tekrar eden konular (eski sunucuda yok). */ topics?: FeedbackTopicCounts | null; total?: number; items: RatingRow[] }
const PAGE = 25;
const partsOf = (r: RatingRow) => [r.productStars && translate('Ürün {puan}', { puan: r.productStars }), r.serviceStars && translate('Servis {puan}', { puan: r.serviceStars })].filter(Boolean).join(' · ');

function Receipt({ r }: { r: RatingRow }) {
  if (!r.receipt) return null;
  const { receiptNo, ticketNumber, link } = r.receipt;
  const text = receiptNo ? translate('Fiş {no}', { no: receiptNo }) : ticketNumber !== null ? translate('Adisyon {no}', { no: ticketNumber }) : translate('Fişi aç');
  // Bağlantı yoksa sipariş ödenmemiştir ya da kişinin fişe yetkisi yoktur: yalnız numara yazılır.
  if (!link?.startsWith('/panel/')) return receiptNo || ticketNumber !== null ? <span>{text}</span> : null;
  return <Link component={RouterLink} to={link} underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, md: 'auto' } }}>{text}</Link>;
}

export function RatingsTab({ businessId, branches = [], editItems = false }: { businessId: string; branches?: { id: string; name: string }[]; /** Ürün sayfasını açabilir. */ editItems?: boolean }) {
  const { api, accountId } = useSession();
  const [range, setRange] = useState<DayRange | null>(null);
  const [branchId, setBranchId] = useState('');
  const [low, setLow] = useState(false);
  const [picked, setPicked] = useState<{ key: FeedbackTopic | null; scope: string } | null>(null);
  const [page, setPage] = useState(0);
  const [reply, setReply] = useState<RatingRow | null>(null);
  const [text, setText] = useState('');
  const send = useAccountMutation((a, v: { id: string; reply: string }) => a.post<{ notified: boolean }>(`/mobile-admin/ratings/${v.id}/reply`, { businessId, reply: v.reply }), ['mobile-ratings']);

  const read = (extra: Record<string, string>) => {
    const qs = new URLSearchParams({ businessId, ...extra }).toString();
    return { queryKey: ['mobile-ratings', accountId, qs], queryFn: () => api.get<RatingList>(`/mobile-admin/ratings?${qs}`), enabled: !!businessId };
  };
  const base = useQuery(read({}));
  const paged = base.data?.paged === true;
  // İşletme değişince eski şubenin süzgeci gönderilmez.
  const branch = branches.some((b) => b.id === branchId) ? branchId : '';
  const scope = { ...(range ? { from: range.from, to: range.to } : {}), ...(branch ? { branchId: branch } : {}) };
  const scopeKey = JSON.stringify([businessId, scope]);
  // Başka dönemde, şubede ya da işletmede konu listede olmayabilir; seçim yalnız yapıldığı yerde geçerlidir.
  const topic = picked?.scope === scopeKey ? picked.key : null;
  const asked = read({ ...scope, ...(low ? { maxStars: '2' } : {}), ...(topic ? { topic } : {}), page: String(page + 1), pageSize: String(PAGE) });
  const view = useQuery({
    ...asked, queryKey: [...asked.queryKey, scopeKey], enabled: paged,
    // Yalnız konu, yıldız ya da sayfa değişince ekran boşalmaz; basılan düğme yerinde kalır.
    placeholderData: (prev: RatingList | undefined, from) => (from?.queryKey.at(-1) === scopeKey ? prev : undefined),
  });
  const q = paged ? view : base;
  const filter = (fn: () => void) => { fn(); setPage(0); };

  if (!base.data) return base.isPending ? <Loading /> : <ErrorAlert error={base.error} />;
  const rows = (q.data?.items ?? []).filter((r) => paged || !low || r.stars <= 2);
  const open = (r: RatingRow) => { send.reset(); setReply(r); setText(r.reply ?? ''); };
  const kindOf = (r: RatingRow) => (r.kind === 'ORDER' ? translate('Uygulama siparişi') : translate('Ziyaret'));
  const filtered = !!range || !!branch || low || !!topic;
  return (
    <Stack spacing={2} data-tour="k-mobil-degerlendirme">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', md: 'center' }}>
        {paged && (
          <TextField select label={translate('Dönem')} value={range ? 'range' : 'all'} onChange={(e) => filter(() => setRange(e.target.value === 'all' ? null : presetRange('last30')))} sx={{ minWidth: 180 }}>
            <MenuItem value="all">{translate('Bütün zaman')}</MenuItem>
            <MenuItem value="range">{translate('Tarih aralığı')}</MenuItem>
          </TextField>
        )}
        {paged && range && <DateRangeField value={range} maxDays={366} onChange={(r) => filter(() => setRange(r))} size="medium" />}
        {paged && branches.length > 1 && (
          <TextField select label={translate('Şube')} value={branch} onChange={(e) => filter(() => setBranchId(e.target.value))} sx={{ minWidth: 180 }} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>
        )}
        <FormControlLabel control={<Checkbox checked={low} onChange={(e) => filter(() => { setLow(e.target.checked); setPicked(null); })} />} label={translate('Yalnız 1-2 yıldız')} />
      </Stack>
      {send.data && <Alert severity="success">{send.data.notified ? translate('Yanıt kaydedildi ve üyenin telefonuna bildirim gitti.') : translate('Yanıt kaydedildi; üyenin bildirimi kapalı, uygulamada görecek.')}</Alert>}
      {q.isPending ? <Loading /> : <ErrorAlert error={q.error} />}
      {q.data && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={translate('Ortalama')} value={q.data.average === null ? '–' : fmtNumber(q.data.average, 1)} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={translate('Değerlendirme')} value={fmtNumber(q.data.count)} /></Grid>
            {q.data.parts && ([[translate('Ürünlere verilen puan'), q.data.parts.product], [translate('Servise verilen puan'), q.data.parts.service]] as const).filter(([, p]) => p.count > 0).map(([label, p]) => (
              <Grid key={label} size={{ xs: 6, md: 3 }}><StatTile label={label} value={fmtNumber(p.average ?? 0, 1)} note={translate('{n} değerlendirme', { n: fmtNumber(p.count) })} /></Grid>
            ))}
            {q.data.distribution && q.data.count > 0 && <Grid size={{ xs: 12, md: 6 }}><Stars distribution={q.data.distribution} count={q.data.count} /></Grid>}
          </Grid>
          {base.data.causes && (q.data.distribution?.['1'] ?? 0) + (q.data.distribution?.['2'] ?? 0) >= 3 && (
            <RatingCauses businessId={businessId} editItems={editItems} query={new URLSearchParams({ businessId, ...(range ? { from: range.from, to: range.to } : {}), ...(branch ? { branchId: branch } : {}) }).toString()} />
          )}
          {q.data.topics && <Topics data={q.data.topics} value={topic} onPick={(k) => filter(() => { setPicked({ key: k, scope: scopeKey }); setLow(false); })} />}
          {view.isPlaceholderData && <LinearProgress aria-label={translate('Yükleniyor')} />}
          <Box sx={{ opacity: view.isPlaceholderData ? 0.5 : 1 }} aria-busy={view.isPlaceholderData}>
          {rows.length === 0 ? (
            filtered && q.data.count > 0
              ? <EmptyState title={translate('Bu süzgeçte değerlendirme yok')} text={translate('Yıldız, şube ya da tarih seçimini değiştirin.')} />
              : <EmptyState title={translate('Değerlendirme yok')} text={translate('Üyeler ziyaretlerini ve uygulama siparişlerini uygulamada yıldızla değerlendirir.')} />
          ) : (
            <ResponsiveTable label={translate('Değerlendirmeler')} rows={rows} rowKey={(r) => r.id} card={(r) => ({
              title: r.memberName,
              subtitle: `${fmtDateTime(r.createdAt)} · ${kindOf(r)}${r.branchName ? ` · ${r.branchName}` : ''}`,
              badge: <StatusBadge status={r.stars <= 2 ? 'critical' : r.stars >= 4 ? 'ahead' : 'info'} label={translate('{stars} yıldız', { stars: r.stars })} />,
              fields: [!!partsOf(r) && { label: translate('Ayrı puanlar'), value: partsOf(r) }, !!r.products?.length && { label: translate('Ürünler'), value: r.products.join(', ') }, !!r.comment && { label: translate('Yorum'), value: r.comment }, !!r.reply && { label: translate('Yanıt'), value: r.reply }, !!r.receipt && { label: translate('Fiş'), value: <Receipt r={r} /> }, !!r.tip && { label: translate('Bahşiş'), value: fmtMoney(r.tip.amount, r.tip.currency) }],
              actions: <Button size="small" onClick={() => open(r)}>{r.reply ? translate('Yanıtı değiştir') : translate('Yanıtla')}</Button>,
            })}>
              <Table size="small" aria-label={translate('Değerlendirmeler')}>
                <TableHead><TableRow>
                  <TableCell>{translate('Zaman')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell>{translate('Puan')}</TableCell><TableCell>{translate('Yorum')}</TableCell>
                  {paged && <TableCell>{translate('Fiş')}</TableCell>}
                  <TableCell align="right">{translate('İşlem')}</TableCell>
                </TableRow></TableHead>
                <TableBody>{rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell><Box component="span" sx={{ whiteSpace: { md: 'nowrap' } }}>{fmtDateTime(r.createdAt)}</Box><Typography variant="caption" color="text.secondary" component="div">{kindOf(r)}{r.branchName ? ` · ${r.branchName}` : ''}</Typography></TableCell>
                    <TableCell>{r.memberName}</TableCell>
                    <TableCell><Rating value={r.stars} readOnly size="small" />{partsOf(r) && <Typography variant="caption" color="text.secondary" component="div">{partsOf(r)}</Typography>}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>
                      {r.comment ?? ''}
                      {!!r.products?.length && <Typography variant="caption" color="text.secondary" component="div">{r.products.join(', ')}</Typography>}
                      {r.reply && <Typography variant="body2" color="text.secondary" sx={{ mt: r.comment ? 0.5 : 0 }}>{translate('Yanıt: {metin}', { metin: r.reply })}</Typography>}
                    </TableCell>
                    {paged && <TableCell><Receipt r={r} />{r.tip && <Typography variant="caption" color="text.secondary" component="div">{translate('Bahşiş {tutar}', { tutar: fmtMoney(r.tip.amount, r.tip.currency) })}</Typography>}</TableCell>}
                    <TableCell align="right"><Button size="small" onClick={() => open(r)}>{r.reply ? translate('Yanıtı değiştir') : translate('Yanıtla')}</Button></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </ResponsiveTable>
          )}
          </Box>
          {paged && (q.data.total ?? 0) > PAGE && (
            <TablePagination component="div" count={q.data.total ?? 0} page={page} rowsPerPage={PAGE} rowsPerPageOptions={[PAGE]} onPageChange={(_, n) => setPage(n)}
              labelDisplayedRows={({ from, to, count }) => translate('{from}–{to} / {count}', { from: fmtNumber(from), to: fmtNumber(to), count: fmtNumber(count) })} />
          )}
        </>
      )}
      {reply && (
        <Dialog open onClose={() => setReply(null)} fullWidth maxWidth="sm">
          <DialogTitle>{translate('Yanıt · {uye}', { uye: reply.memberName })}</DialogTitle>
          <DialogContent>
            <TextField fullWidth multiline minRows={3} sx={{ mt: 1 }} label={translate('Yanıt (üyenin telefonuna bildirim olarak gider)')} value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
            <ErrorAlert error={send.error} />
          </DialogContent>
          <DialogActions><Button onClick={() => setReply(null)}>{translate('Vazgeç')}</Button><Button variant="contained" disabled={!text.trim() || send.isPending} onClick={() => send.mutate({ id: reply.id, reply: text }, { onSuccess: () => setReply(null) })}>{translate('Gönder')}</Button></DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

/** Dokununca yalnız o konunun geçtiği yorumlar listelenir. */
function Topics({ data, value, onPick }: { data: FeedbackTopicCounts; value: FeedbackTopic | null; onPick(key: FeedbackTopic | null): void }) {
  return (
    <SectionCard title={translate('Memnun kalmayanlar en çok hangi konuyu yazdı')} subtitle={translate('3 yıldız ve altı ya da olumsuz {n} yoruma bakıldı. Sayı, konunun geçtiği yorumlardır; içinde övgü de olabilir. Okumak için konuya dokunun.', { n: fmtNumber(data.comments) })}>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
        {data.topics.map((x) => (
          <Button key={x.key} size="small" variant={value === x.key ? 'contained' : 'outlined'} aria-pressed={value === x.key} onClick={() => onPick(value === x.key ? null : x.key)} sx={{ minHeight: { xs: 44, md: 'auto' } }}>
            {translate(FEEDBACK_TOPIC_LABEL[x.key])} ({fmtNumber(x.count)})
          </Button>
        ))}
      </Stack>
    </SectionCard>
  );
}

/** Dönemin ve şubenin bütün kayıtlarından yıldız dağılımı; yıldız süzgeci bunu değiştirmez. */
function Stars({ distribution, count }: { distribution: Record<string, number>; count: number }) {
  return (
    <SectionCard title={translate('Yıldız dağılımı')}>
      {[5, 4, 3, 2, 1].map((n) => {
        const v = distribution[String(n)] ?? 0;
        return (
          <Stack key={n} direction="row" spacing={1.5} alignItems="center" sx={{ py: 0.25 }}>
            <Typography variant="body2" sx={{ minWidth: 64 }}>{translate('{stars} yıldız', { stars: n })}</Typography>
            <Box aria-hidden sx={{ flex: 1, height: 8, borderRadius: 1, bgcolor: 'action.hover' }}><Box sx={{ height: 1, borderRadius: 1, width: `${(v / count) * 100}%`, bgcolor: n <= 2 ? 'error.main' : 'primary.main' }} /></Box>
            <Typography variant="body2" sx={{ minWidth: 40, textAlign: 'end', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(v)}</Typography>
          </Stack>
        );
      })}
    </SectionCard>
  );
}
