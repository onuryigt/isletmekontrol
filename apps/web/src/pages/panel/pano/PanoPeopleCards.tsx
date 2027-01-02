/**
 * Anasayfa kartları: stok nabzının tüketim kırılımı, izinler, doğum
 * günleri, son muhasebe kayıtları ve "Canlı · ss:dd" tazelik rozeti.
 * Her kart kendi ucundan dolar; izni olmayan kart hiç görünmez (sunucu
 * 403 verir ya da bölümü boş döner).
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Skeleton, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert, errorText } from '../../../components/common';
import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { useSession } from '../../../lib/session';
import { connectLive } from '../../pos/liveStream';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtMoneyWhole } from '../../../lib/format';
import { isMissing, type PanoFilter } from '../../../lib/pano';
import { useAccountMutation } from '../../../lib/queries';
import { birthdayText, clockOf, coverageText, type HomeLeave, PANO_QUERY_NAMES, pulseHref, type RecentEntry, useHomePeople, useRecentEntries, useStockPulse } from '../../../lib/panoHome';
import { currentLocale, t as translate, tx, withSign } from '../../../i18n';

const num = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;
const REFRESH_MS = 5 * 60_000;

function Loading({ label }: { label: string }) {
  return (
    <Box role="status" aria-label={label}>
      <Skeleton height={22} />
      <Skeleton height={22} />
      <Skeleton height={22} width="60%" />
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Stok nabzı: tüketim kırılımı
// ---------------------------------------------------------------------------

/** Stok nabzı kartının dönem satırları: satış, zayi, ikram, personel tüketimi. */
export function StockPulseRows({ filter, range }: { filter: PanoFilter; range: { from: string; to: string } | null }) {
  const q = useStockPulse(filter);
  if (q.error && isMissing(q.error)) return null;
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  if (!d) return <Loading label={translate('Stok tüketimi yükleniyor')} />;
  if ((d.currencies?.length ?? 0) > 1) return <MixedCurrencyNotice currencies={d.currencies} compact />;
  const r = { from: d.period.from, to: d.period.to, branchId: filter.branchId };
  const unknownCount = d.coverage ? d.coverage.items - d.coverage.known : 0;
  const empty = d.lines.every((l) => l.quantity === 0 && !l.value);
  return (
    <Box sx={{ mb: 1.5 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
        {d.period.label}
        {range && range.from !== range.to ? ` (${fmtDate(range.from)} – ${fmtDate(range.to)})` : ''} · {translate('stok tüketimi')}
      </Typography>
      {empty ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bu dönemde satış, zayi, ikram ya da personel tüketimi yok.')}
        </Typography>
      ) : (
        <TableContainer>
          <Table size="small" aria-label={translate('Dönemin stok tüketimi')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Tür')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Adet')}
                </TableCell>
                <TableCell align="right">{translate('Satış değeri')}</TableCell>
                {d.costAvailable && <TableCell align="right">{translate('Maliyet')}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {d.lines.map((l) => {
                const partial = d.costAvailable && l.items > l.knownItems;
                return (
                  <TableRow key={l.kind}>
                    <TableCell sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={pulseHref(l.kind, r)} underline="hover" color="text.primary" aria-label={translate('{label}: raporu gör', { label: l.label })}>
                        {l.label}
                      </Link>
                    </TableCell>
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                      {l.kind === 'waste' ? translate('{toLocaleString} kayıt', { toLocaleString: l.quantity.toLocaleString(currentLocale()) }) : l.quantity.toLocaleString(currentLocale())}
                    </TableCell>
                    <TableCell align="right" sx={num}>
                      {l.value === null ? (
                        <Tooltip title={translate('Stok kartlarında liste fiyatı girilmemiş; satış değeri hesaplanamadı.')}>
                          <span>–</span>
                        </Tooltip>
                      ) : (
                        fmtMoneyWhole(l.value, d.currency)
                      )}
                    </TableCell>
                    {d.costAvailable && (
                      <TableCell align="right" sx={num}>
                        {l.items === 0 ? '–' : partial ? translate('en az {tutar}', { tutar: fmtMoneyWhole(l.cost ?? 0, d.currency) }) : fmtMoneyWhole(l.cost ?? 0, d.currency)}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {d.lines.find((l) => l.kind === 'sale' && l.revenue !== null && l.value !== null && l.value !== l.revenue) && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {translate('Satış değeri liste fiyatıyladır; indirimler düşülmüş ciro {tutar}.', { tutar: fmtMoneyWhole(d.lines.find((l) => l.kind === 'sale')!.revenue ?? 0, d.currency) })}
        </Typography>
      )}
      {!d.salesAllowed && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {translate('Satış, ikram ve personel tüketimi satırları satışları görme yetkisi ister.')}
        </Typography>
      )}
      {!d.costAvailable ? (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {translate('Maliyet, stok modülü açıkken reçetelerden hesaplanır.')}
        </Typography>
      ) : (
        d.coverage &&
        d.coverage.items > 0 && (
          <Stack direction="row" spacing={1} sx={{ mt: 1 }} useFlexGap flexWrap="wrap" alignItems="center">
            <StatusBadge status={unknownCount ? 'behind' : 'ahead'} label={coverageText(d.coverage)} />
            {unknownCount > 0 && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ minWidth: 0 }}>
                {translate('{n} kalemin maliyeti bilinmiyor (reçete ya da alış fiyatı eksik), toplama katılmadı', { n: unknownCount })}
                {(() => {
                  const names = [...new Set(d.lines.flatMap((l) => l.unknown))].slice(0, 3);
                  return names.length ? `: ${names.join(', ')}${unknownCount > names.length ? ` ${translate('ve diğerleri')}` : ''}` : '';
                })()}
                .{' '}
                <Link component={RouterLink} to="/panel/stok/receteler" underline="hover">
                  {translate('Reçetelere git')}
                </Link>
              </Typography>
            )}
          </Stack>
        )
      )}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// İzinler ve doğum günleri
// ---------------------------------------------------------------------------

function leaveSpan(l: HomeLeave) {
  const days = l.startDate === l.endDate ? fmtDate(l.startDate) : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}`;
  return l.startTime ? `${days}, ${l.startTime}–${l.endTime}` : days;
}

/** Karttan izin kararı sonrası tazelenen listeler (izin sayfası ve pano). */
const LEAVE_INVALIDATE = ['pano-people', 'leaves', 'approvals-inbox'];

function LeaveRow({ l }: { l: HomeLeave }) {
  return (
    <Box component="li" sx={{ py: 0.5, fontSize: 14, listStyle: 'none' }}>
      <Box component="span" sx={{ fontWeight: 500 }}>
        {l.personName}
      </Box>
      <Box component="span" sx={{ color: 'text.secondary' }}>
        {' '}
        · {l.typeLabel} · {leaveSpan(l)}
      </Box>
    </Box>
  );
}

/**
 * u-pano: bekleyen izin talebine karttan karar. Onay tek dokunuş; ret
 * isteğe bağlı notla onay penceresinden. Kural (kapsam, kendi talebi,
 * sonuçlanmış talep) izin ucunda zorlanır; düğme yalnız `canDecide` ise çıkar.
 */
export function PendingLeaveRow({ l }: { l: HomeLeave }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useAccountMutation((api, v: { decision: 'APPROVED' | 'REJECTED'; note?: string }) => api.post(`/leaves/${l.id}/decide`, v), LEAVE_INVALIDATE);
  // Kart ayarı bilmez; sunucu neden isterse alan zorunlu olur.
  const needsReason = decide.error instanceof ApiError && decide.error.code === 'LEAVE_REJECT_REASON_REQUIRED';
  const who = `${l.personName}, ${l.typeLabel}, ${leaveSpan(l)}`;
  return (
    <Box component="li" sx={{ py: 0.5, fontSize: 14, listStyle: 'none' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 1 }} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          <Box component="span" sx={{ fontWeight: 500 }}>
            {l.personName}
          </Box>
          <Box component="span" sx={{ color: 'text.secondary' }}>
            {' '}
            · {l.typeLabel} · {leaveSpan(l)}
          </Box>
        </Box>
        {l.canDecide && (
          <Stack direction="row" spacing={0.5} sx={{ flex: 'none' }}>
            <Button size="small" variant="outlined" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'APPROVED' })} aria-label={translate('Onayla: {who}', { who })}>
              {translate('Onayla')}
            </Button>
            <Button size="small" color="error" disabled={decide.isPending} onClick={() => setRejecting(true)} aria-label={translate('Reddet: {who}', { who })}>
              {translate('Reddet')}
            </Button>
          </Stack>
        )}
      </Stack>
      {decide.error && !rejecting && (
        <Alert severity="error" sx={{ mt: 0.5 }}>
          {errorText(decide.error)}
        </Alert>
      )}
      <Dialog open={rejecting} onClose={decide.isPending ? undefined : () => setRejecting(false)} fullWidth maxWidth="xs">
        <DialogTitle>{translate('İzin talebi reddedilsin mi?')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5 }}>
            {who}
          </Typography>
          <TextField label={needsReason ? translate('Neden') : translate('Neden (isteğe bağlı)')} required={needsReason} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} inputProps={{ maxLength: 500 }} helperText={translate('Not kişiye bildirimle gider.')} />
          {decide.error && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {errorText(decide.error)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejecting(false)} disabled={decide.isPending}>{translate('Vazgeç')}</Button>
          <Button
            color="error"
            variant="contained"
            disabled={decide.isPending || (needsReason && !note.trim())}
            onClick={() =>
              decide.mutate(
                { decision: 'REJECTED', ...(note.trim() ? { note: note.trim() } : {}) },
                { onSuccess: () => setRejecting(false) },
              )
            }
          >
            {translate('Reddet')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export function LeavesCard({ branchId }: { branchId?: string }) {
  const q = useHomePeople(branchId);
  if (q.error && isMissing(q.error)) return null;
  if (q.error)
    return (
      <SectionCard title={translate('İzinler')} padding={2}>
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      </SectionCard>
    );
  if (!q.data) {
    return (
      <SectionCard title={translate('İzinler')} padding={2}>
        <Loading label={translate('İzinler yükleniyor')} />
      </SectionCard>
    );
  }
  const l = q.data.leaves;
  if (!l) return null;
  return (
    <SectionCard
      title={translate('İzinler')}
      subtitle={translate('Bu hafta ({bas} – {bit}) {n} onaylı izin', { bas: fmtDate(l.weekFrom), bit: fmtDate(l.weekTo), n: l.approvedCount }) + (l.onLeaveToday ? ' · ' + translate('bugün {n} kişi izinli', { n: l.onLeaveToday }) : '')}
      action={
        <Link component={RouterLink} to="/panel/izinler" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('İzinlere git')}
        </Link>
      }
      padding={2}
    >
      {l.pendingCount > 0 && (
        <Box sx={{ mb: 1 }}>
          <Link component={RouterLink} to="/panel/izinler" underline="none" aria-label={translate('{pendingCount} izin talebi onay bekliyor', { pendingCount: l.pendingCount })}>
            <StatusBadge status="behind" label={translate('{pendingCount} talep onay bekliyor', { pendingCount: l.pendingCount })} />
          </Link>
          <Box component="ul" aria-label={translate('Bekleyen izin talepleri')} sx={{ m: 0, mt: 0.5, p: 0 }}>
            {l.pending.map((x) => (
              <PendingLeaveRow key={x.id} l={x} />
            ))}
          </Box>
          {l.pendingCount > l.pending.length && (
            <Typography variant="caption" color="text.secondary">
              {translate('ve {n} talep daha', { n: l.pendingCount - l.pending.length })}
            </Typography>
          )}
        </Box>
      )}
      {l.approved.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bu hafta onaylı izin yok.')}
        </Typography>
      ) : (
        <>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            {translate('Bu haftanın onaylı izinleri')}
          </Typography>
          <Box component="ul" aria-label={translate('Bu haftanın onaylı izinleri')} sx={{ m: 0, p: 0 }}>
            {l.approved.map((x) => (
              <LeaveRow key={x.id} l={x} />
            ))}
          </Box>
          {l.approvedCount > l.approved.length && (
            <Typography variant="caption" color="text.secondary">
              {translate('ve {n} izin daha', { n: l.approvedCount - l.approved.length })}
            </Typography>
          )}
        </>
      )}
    </SectionCard>
  );
}

/**
 * u-pano: doğum günü bugün olan kişiye kutlama bildirimi. Kısa not
 * isteğe bağlı; aynı kişiye günde bir kez (sunucu zorlar). Kişi
 * duyuruları kapattıysa bildirim gitmez ve bu söylenir.
 */
export function CelebrateButton({ membershipId, personName, celebrated }: { membershipId: string; personName: string; celebrated: boolean }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const send = useAccountMutation(
    (api, v: { message?: string }) => api.post<{ delivered: boolean }>(`/overview/birthdays/${membershipId}/celebrate`, v),
    ['pano-people'],
  );
  if (celebrated)
    return (
      <Typography component="span" variant="caption" color="text.secondary">
        {result ?? translate('Kutlandı')}
      </Typography>
    );
  return (
    <>
      <Button size="small" variant="outlined" onClick={() => setOpen(true)} aria-label={translate('{personName} için kutlama gönder', { personName })}>
        {translate('Kutla')}
      </Button>
      <Dialog open={open} onClose={send.isPending ? undefined : () => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{translate('{kisi} için kutlama', { kisi: personName })}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {translate('Kişiye uygulamada ve telefonunda bildirim gider; adınız mesajın sonunda görünür.')}
          </Typography>
          <TextField label={translate('Not (isteğe bağlı)')} placeholder={translate('İyi ki varsın!')} value={message} onChange={(e) => setMessage(e.target.value)} fullWidth inputProps={{ maxLength: 200 }} helperText={`${message.length} / 200`} />
          {send.error && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {errorText(send.error)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={send.isPending}>{translate('Vazgeç')}</Button>
          <Button
            variant="contained"
            disabled={send.isPending}
            onClick={() =>
              send.mutate(message.trim() ? { message: message.trim() } : {}, {
                onSuccess: (r) => {
                  setResult(r.delivered ? translate('Kutlandı') : translate('Kişi duyuruları kapatmış'));
                  setOpen(false);
                },
              })
            }
          >
            {translate('Gönder')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export function BirthdaysCard({ branchId }: { branchId?: string }) {
  const q = useHomePeople(branchId);
  if (q.error) return null; // İzinler kartı hatayı gösterir; aynı uç.
  const b = q.data?.birthdays;
  if (!b) return null;
  return (
    <SectionCard title={translate('Doğum günleri')} subtitle={translate('Bugün ve önümüzdeki 30 gün')} padding={2}>
      {b.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Önümüzdeki 30 günde doğum günü yok.')}
        </Typography>
      ) : (
        <Box component="ul" aria-label={translate('Yaklaşan doğum günleri')} sx={{ m: 0, p: 0 }}>
          {b.items.map((x) => (
            <Stack key={x.membershipId} component="li" direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 0.5, fontSize: 14, listStyle: 'none' }}>
              <Link component={RouterLink} to={`/panel/kisiler/${x.membershipId}`} underline="hover" color="text.primary" noWrap sx={{ minWidth: 0 }}>
                {x.personName}
              </Link>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 'none' }}>
                <Box component="span" sx={{ ...num, color: x.inDays === 0 ? 'success.main' : 'text.secondary', fontWeight: x.inDays === 0 ? 600 : 400 }}>
                  {birthdayText(x)}
                </Box>
                {x.canCelebrate && <CelebrateButton membershipId={x.membershipId} personName={x.personName} celebrated={!!x.celebrated} />}
              </Stack>
            </Stack>
          ))}
        </Box>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Son muhasebe kayıtları
// ---------------------------------------------------------------------------

export const entryHref = (e: RecentEntry) => (e.source === 'EXPENSE' ? '/panel/finans/giderler' : `/panel/finans/faturalar?belge=${e.id}`);

const ENTRY_KIND_LABEL: Record<string, string> = {
  PURCHASE: tx('Gider faturası'), SALES: tx('Gelir faturası'), PAYMENT: tx('Ödeme'), COLLECTION: tx('Tahsilat'), DISPATCH: tx('İrsaliye'), EXPENSE: tx('Gider'),
};

export function RecentEntriesCard({ branchId, multiBranch, summary }: { branchId?: string; multiBranch: boolean; summary?: ReactNode }) {
  const ds = useDs();
  const [kind, setKind] = useState('');
  const q = useRecentEntries(branchId, kind || undefined);
  // Tür değişirken sekmeler yerinde kalır; liste seçilen türün yanıtıyla gelir.
  const [kinds, setKinds] = useState<string[]>([]);
  const known = q.data?.kinds;
  useEffect(() => {
    if (!known) return;
    setKinds(known);
    // Yeni şubede bu türü görme yetkisi yoksa seçim kalkar.
    setKind((k) => (known.includes(k) ? k : ''));
  }, [known]);
  if (q.error && isMissing(q.error)) return null;
  return (
    <SectionCard
      title={translate('Son muhasebe kayıtları')}
      action={
        <Stack direction="row" spacing={1.5}>
          {(q.data?.canInvoices ?? true) && (
            <Link component={RouterLink} to="/panel/finans/faturalar" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
              {translate('Faturalar')}
            </Link>
          )}
          {q.data?.canExpenses && (
            <Link component={RouterLink} to="/panel/finans/giderler" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
              {translate('Giderler')}
            </Link>
          )}
        </Stack>
      }
      padding={2}
    >
      {summary}
      {kinds.length > 1 && (
        <Tabs value={kind} onChange={(_, v: string) => setKind(v)} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Kayıt türü')} sx={{ mb: 1 }}>
          <Tab value="" label={translate('Tümü')} />
          {kinds.filter((k) => ENTRY_KIND_LABEL[k]).map((k) => (
            <Tab key={k} value={k} label={translate(ENTRY_KIND_LABEL[k])} />
          ))}
        </Tabs>
      )}
      {q.error ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Loading label={translate('Muhasebe kayıtları yükleniyor')} />
      ) : q.data.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {kind ? translate('Bu türde kayıt yok.') : translate('Henüz fatura, ödeme, tahsilat ya da gider kaydı yok.')}
        </Typography>
      ) : (
        <Box component="ul" aria-label={translate('Son muhasebe kayıtları')} sx={{ m: 0, p: 0 }}>
          {q.data.items.map((e) => (
            <Stack key={`${e.source}-${e.id}`} component="li" direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5, fontSize: 14, listStyle: 'none' }}>
              <Box sx={{ minWidth: 0 }}>
                <Link component={RouterLink} to={entryHref(e)} underline="hover" color="text.primary" noWrap sx={{ display: 'block' }}>
                  {e.title}
                </Link>
                <Typography variant="caption" color="text.secondary" component="p" noWrap>
                  {e.kindLabel}
                  {e.documentNo ? ` · ${e.documentNo}` : ''} · {fmtDate(e.date)}
                  {e.status && e.status !== 'APPROVED' && e.statusLabel ? ` · ${e.statusLabel}` : ''}
                  {multiBranch ? ` · ${e.branchName}` : ''}
                </Typography>
              </Box>
              <Box component="span" sx={{ ...num, ml: 1, color: e.direction === 'in' ? ds.good : 'text.primary' }} aria-label={`${e.direction === 'in' ? translate('Giriş|mesai') : e.direction === 'out' ? translate('Çıkış|mesai') : translate('Tutar')} ${fmtMoneyWhole(e.amount)}`}>
                {withSign(e.direction === 'in' ? '+' : e.direction === 'out' ? '−' : '', fmtMoneyWhole(e.amount))}
              </Box>
            </Stack>
          ))}
        </Box>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Tazelik rozeti
// ---------------------------------------------------------------------------

/**
 * "Canlı · ss:dd": pano verisinin en son tazelendiği an. Dönem bugünü
 * içeriyorsa 5 dakikada bir kendiliğinden tazelenir; tıklanınca hemen.
 * Kasa kaynaklarından biri gecikiyorsa rozet uyarı rengine döner.
 */
export function LiveBadge({ live, lagging = false }: { live: boolean; lagging?: boolean }) {
  const ds = useDs();
  const client = useQueryClient();
  const names = useMemo(() => new Set(PANO_QUERY_NAMES), []);
  const fetching = useIsFetching({ predicate: (qq) => names.has(String(qq.queryKey[0])) });
  const updatedAt = client
    .getQueryCache()
    .findAll({ predicate: (qq) => names.has(String(qq.queryKey[0])) })
    .reduce((a, qq) => Math.max(a, qq.state.dataUpdatedAt), 0);
  const refresh = () => client.invalidateQueries({ predicate: (qq) => names.has(String(qq.queryKey[0])) });
  useEffect(() => {
    if (!live) return;
    const t = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
  // s-rapor: satış ekranının canlı olay yolundan "değişti" işareti gelince
  // kartlar hemen tazelenir; 5 dakikalık yoklama bağlantı yokken yedektir.
  const { token, accountId, fetchImpl } = useSession();
  useEffect(() => {
    if (!live || !token || !accountId) return;
    return connectLive({
      fetchImpl,
      path: '/overview/pano-stream',
      headers: () => ({ Authorization: 'Bearer ' + token, 'X-Account-Id': accountId }),
      onEvent: (e) => {
        if (e.type === 'changed') void refresh();
      },
      onStatus: () => undefined,
      onFatal: () => undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, token, accountId, fetchImpl]);
  if (!updatedAt) return null;
  const time = clockOf(updatedAt);
  const tone = lagging ? ds.warn : live ? ds.good : ds.line2;
  const text = fetching ? translate('Tazeleniyor…') : `${live ? translate('Canlı') : translate('Güncellendi')} · ${time}`;
  const hint = [translate('Veri {time} itibarıyla', { time }), live ? translate('5 dakikada bir kendiliğinden tazelenir') : '', lagging ? translate('bazı kasa kaynaklarından veri gecikiyor') : ''].filter(Boolean).join('; ') + '. ' + translate('Şimdi tazelemek için tıklayın.');
  return (
    <Tooltip title={hint}>
      <Button
        size="small"
        variant="outlined"
        onClick={refresh}
        aria-label={`${text}. ${hint}`}
        data-testid="pano-live-badge"
        sx={{ borderRadius: '6px', borderColor: ds.line, color: ds.ink2, textTransform: 'none', fontWeight: 500, px: 1.25, minHeight: 32, whiteSpace: 'nowrap' }}
        startIcon={<Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: tone }} />}
      >
        {text}
      </Button>
    </Tooltip>
  );
}
