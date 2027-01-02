import LockIcon from '@mui/icons-material/Lock';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import {
  ACCOUNTING_INVALIDATE,
  type CostFigures,
  type CostSnapshot,
  costRows,
  MONTH_STATUS,
  type PeriodDetail,
  type PeriodMonth,
  type PeriodPreview,
  usePeriod,
  usePeriodPreview,
  usePeriods,
} from '../../../lib/accounting';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { DownloadButton, TrialTable } from './shared';
import { currentLocale, t } from '../../../i18n';

function CostTable({ f, label }: { f: CostFigures; label: string }) {
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={label}>
        <TableBody>
          {costRows(f).map((r) => (
            <TableRow key={r.label}>
              <TableCell sx={{ width: 28, color: 'text.secondary', pr: 0 }}>{r.sign}</TableCell>
              <TableCell sx={{ fontWeight: r.strong ? 700 : undefined }}>{r.label}</TableCell>
              <TableCell align="right" sx={{ fontWeight: r.strong ? 700 : undefined, whiteSpace: 'nowrap' }}>
                {fmtMoney(r.value)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function SnapshotView({ s, f }: { s: CostSnapshot; f: CostFigures }) {
  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Dönem sonu stok')} value={fmtMoney(f.closing)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Satılan malın maliyeti')} value={fmtMoney(f.cogs)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Zayi ve fire')} value={fmtMoney(f.waste)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Alışlar')} value={fmtMoney(f.purchases)} />
        </Grid>
      </Grid>
      <CostTable f={f} label={t('Maliyet kapanışı tablosu')} />
      {s.byBranch.length > 1 && (
        <>
          <Typography variant="subtitle2">{t('Şube kırılımı')}</Typography>
          <ResponsiveTable
            label={t('Şube kırılımı')}
            rows={s.byBranch}
            rowKey={(b) => b.branchId}
            card={(b) => ({
              label: b.branchName,
              title: b.branchName,
              amount: fmtMoney(b.closing),
              amountLabel: t('Dönem sonu'),
              fields: [
                { label: t('Dönem başı'), value: fmtMoney(b.opening) },
                { label: 'SMM', value: fmtMoney(b.cogs) },
                { label: t('Zayi'), value: fmtMoney(b.waste) },
              ],
            })}
          >
          <TableContainer component={Card}>
            <Table size="small" aria-label={t('Şube kırılımı')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Şube')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {t('Dönem başı')}
                  </TableCell>
                  <TableCell align="right">{t('SMM')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {t('Zayi')}
                  </TableCell>
                  <TableCell align="right">{t('Dönem sonu')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.byBranch.map((b) => (
                  <TableRow key={b.branchId}>
                    <TableCell>{b.branchName}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {fmtMoney(b.opening)}
                    </TableCell>
                    <TableCell align="right">{fmtMoney(b.cogs)}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {fmtMoney(b.waste)}
                    </TableCell>
                    <TableCell align="right">{fmtMoney(b.closing)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </ResponsiveTable>
        </>
      )}
      {s.topProducts.length > 0 && (
        <>
          <Typography variant="subtitle2">{t('Stok değerinin en büyük kalemleri')}</Typography>
          <ResponsiveTable
            label={t('Stok değerinin en büyük kalemleri')}
            rows={s.topProducts}
            rowKey={(p) => p.productId}
            card={(p) => ({
              label: p.name,
              title: p.name,
              subtitle: `${p.code} · ${p.quantity.toLocaleString(currentLocale())} ${p.unit}`,
              amount: fmtMoney(p.value),
            })}
          >
          <TableContainer component={Card}>
            <Table size="small" aria-label={t('Stok değerinin en büyük kalemleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Ürün')}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {t('Miktar')}
                  </TableCell>
                  <TableCell align="right">{t('Değer')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.topProducts.map((p) => (
                  <TableRow key={p.productId}>
                    <TableCell>
                      {p.name}
                      <Typography variant="caption" color="text.secondary" display="block">
                        {p.code}
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                      {p.quantity.toLocaleString(currentLocale())} {p.unit}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {fmtMoney(p.value)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </ResponsiveTable>
        </>
      )}
      <Typography variant="subtitle2">{t('Dönemin yevmiye özeti ({n} fiş)', { n: s.journal.entries })}</Typography>
      {s.journal.warnings.map((w) => (
        <Alert key={w} severity="info">
          {w}
        </Alert>
      ))}
      <TrialTable rows={s.journal.trial} label={t('Dönemin yevmiye özeti')} />
    </Stack>
  );
}

function CloseDialog({ preview, businessId, onClose, onDone }: { preview: PeriodPreview; businessId: string; onClose(): void; onDone(id: string): void }) {
  const [note, setNote] = useState('');
  const [accept, setAccept] = useState(false);
  const pending = preview.snapshot.pendingInvoices;
  const close = useAccountMutation((api, body: object) => api.post<PeriodDetail>('/accounting/periods/close', body), ACCOUNTING_INVALIDATE);
  return (
    <Dialog open onClose={close.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('{donem} dönemini kapat', { donem: preview.label })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2">
            {t('Stok değeri, satılan malın maliyeti ve zayi bu tablodaki değerlerle dondurulur. Kapanınca bu aya tarihli fatura, gider ve stok hareketi girilemez, düzeltilemez ya da onaylanamaz. Satış ekranından geç gelen otomatik stok düşümü alınır ama tabloyu değiştirmez.')}
          </Typography>
          {pending > 0 && (
            <>
              <Alert severity="warning">{t('Bu dönemde onay bekleyen {n} belge var. Kapattıktan sonra onaylanamazlar.', { n: pending })}</Alert>
              <FormControlLabel control={<Checkbox checked={accept} onChange={(e) => setAccept(e.target.checked)} />} label={t('Onay bekleyen belgeler varken bilerek kapat')} />
            </>
          )}
          <TextField label={t('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 500 }} />
          <ErrorAlert error={close.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={close.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          startIcon={<LockIcon />}
          disabled={close.isPending || (pending > 0 && !accept)}
          onClick={() => close.mutate({ businessId, period: preview.period, note: note.trim() || null, acceptPending: accept }, { onSuccess: (d) => onDone(d.id) })}
        >
          {t('Dönemi kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ReopenDialog({ detail, onClose }: { detail: PeriodDetail; onClose(): void }) {
  const [reason, setReason] = useState('');
  const reopen = useAccountMutation((api, body: object) => api.post(`/accounting/periods/${detail.id}/reopen`, body), ACCOUNTING_INVALIDATE);
  const short = reason.trim().length < 10;
  return (
    <Dialog open onClose={reopen.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('{donem} dönemini geri aç', { donem: detail.label })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Alert severity="warning">{t('Geri açılan döneme yeniden kayıt girilebilir. Donmuş tablo geçmişte kalır; yeniden kapatınca yeni tablo hesaplanır. Bu işlem gerekçesiyle işlem kaydına yazılır.')}</Alert>
          <TextField
            label={t('Gerekçe')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={2}
            required
            inputProps={{ maxLength: 500 }}
            helperText={short ? t('En az 10 karakter yazın.') : ' '}
          />
          <ErrorAlert error={reopen.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={reopen.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" color="warning" startIcon={<LockOpenIcon />} disabled={short || reopen.isPending} onClick={() => reopen.mutate({ reason: reason.trim() }, { onSuccess: onClose })}>
          {t('Geri aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PreviewPanel({ businessId, month, onClosed }: { businessId: string; month: PeriodMonth; onClosed(id: string): void }) {
  const preview = usePeriodPreview(businessId, month.period);
  const [closing, setClosing] = useState(false);
  const p = preview.data?.period === month.period ? preview.data : undefined;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1}>
        <Typography variant="h6">{month.label} · {t('önizleme')}</Typography>
        {p?.closable && p.canClose && (
          <Button variant="contained" startIcon={<LockIcon />} onClick={() => setClosing(true)}>
            {t('Dönemi kapat')}
          </Button>
        )}
      </Stack>
      {month.status === 'RUNNING' && <Alert severity="info">{t('Ay bitmedi: tablo bugüne kadarki hareketlerle hesaplandı. Ay bitince kapatılabilir.')}</Alert>}
      {p && !p.canClose && p.closable && <Alert severity="info">{t('Dönemi kapatmak işletmenin tamamını kapsayan onay yetkisi ister.')}</Alert>}
      {preview.isPending && <Loading label={t('Tablo hesaplanıyor')} />}
      <ErrorAlert error={preview.error} />
      {p && (
        <>
          {p.snapshot.pendingInvoices > 0 && <Alert severity="warning">{t('Bu dönemde onay bekleyen {n} belge var. Kapatmadan önce onaylamanız önerilir.', { n: p.snapshot.pendingInvoices })}</Alert>}
          {p.snapshot.missingCost > 0 && <Alert severity="warning">{t('{n} ürün-depo bakiyesinin birim maliyeti yok; değeri sıfır sayıldı. Stok girişinde ya da birim maliyetlerde fiyat verin.', { n: p.snapshot.missingCost })}</Alert>}
          {!p.snapshot.previousClosed && <Alert severity="info">{t('Önceki ay kapalı değil: dönem başı değeri hareketlerden hesaplandı. Ayları sırayla kapatmak zinciri sağlamlaştırır.')}</Alert>}
          <SnapshotView s={p.snapshot} f={p} />
        </>
      )}
      {closing && p && <CloseDialog preview={p} businessId={businessId} onClose={() => setClosing(false)} onDone={(id) => { setClosing(false); onClosed(id); }} />}
    </Stack>
  );
}

function DetailPanel({ id }: { id: string }) {
  const q = usePeriod(id);
  const [reopening, setReopening] = useState(false);
  const d = q.data?.id === id ? q.data : undefined;
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!d) return null;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1}>
        <Box>
          <Typography variant="h6">
            {d.label} · {d.status === 'CLOSED' ? t('kapalı') : t('geri açıldı')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('{kisi} kapattı, {zaman}', { kisi: d.closedByName, zaman: fmtDateTime(d.closedAt) })}
            {d.note ? ` · ${d.note}` : ''}
          </Typography>
        </Box>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <DownloadButton path={`/accounting/periods/${d.id}/export`} name={`maliyet-kapanisi-${d.period}.xlsx`} label={t('Excel')} />
          {d.status === 'CLOSED' && d.canClose && (
            <Button variant="outlined" color="warning" startIcon={<LockOpenIcon />} onClick={() => setReopening(true)}>
              {t('Geri aç')}
            </Button>
          )}
        </Stack>
      </Stack>
      {d.status === 'REOPENED' && (
        <Alert severity="warning">
          {t('{kisi} {zaman} tarihinde geri açtı. Gerekçe: {gerekce}', { kisi: d.reopenedByName ?? '', zaman: d.reopenedAt ? fmtDateTime(d.reopenedAt) : '', gerekce: d.reopenReason ?? '' })}
        </Alert>
      )}
      {d.lateMovements > 0 && <Alert severity="info">{t('Kapanıştan sonra bu aya {n} stok hareketi düştü (satış ekranından geç gelen düşüm). Donmuş tablo değişmedi; farkı görmek için dönemi geri açıp yeniden kapatın.', { n: d.lateMovements })}</Alert>}
      <SnapshotView s={d.snapshot} f={d} />
      {reopening && <ReopenDialog detail={d} onClose={() => setReopening(false)} />}
    </Stack>
  );
}

export function PeriodsTab({ businessId }: { businessId: string }) {
  const list = usePeriods(businessId);
  const [params, setParams] = useSearchParams();
  const selected = params.get('donem');
  const select = (period: string | null) => {
    const next = new URLSearchParams(params);
    if (period) next.set('donem', period);
    else next.delete('donem');
    setParams(next, { replace: true });
  };
  const data = list.data;
  const month = data?.months.find((m) => m.period === selected) ?? null;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t('Ay bitince dönemi kapatın: stok değeri, satılan malın maliyeti ve zayi dondurulur, o aya geriye dönük kayıt girilemez. Yanlışlık olursa işletme onay yetkisiyle ve gerekçe yazarak geri açılır.')}
      </Typography>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <Grid container spacing={1.5} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Aylar')}>
          {data.months.map((m) => (
            <Grid key={m.period} size={{ xs: 6, sm: 4, md: 3, lg: 2 }} component="li">
              <Card variant="outlined" sx={{ height: '100%', borderColor: selected === m.period ? 'primary.main' : undefined, borderWidth: selected === m.period ? 2 : 1 }}>
                <CardActionArea onClick={() => select(m.period)} sx={{ p: 1.5, height: '100%' }} aria-pressed={selected === m.period} aria-label={`${m.label}, ${t(MONTH_STATUS[m.status].label)}`}>
                  <Typography variant="subtitle2">{m.label}</Typography>
                  <Chip size="small" label={t(MONTH_STATUS[m.status].label)} color={MONTH_STATUS[m.status].color} sx={{ my: 0.5 }} />
                  <Typography variant="caption" color="text.secondary" display="block">
                    {m.closingValue !== null ? t('Stok {tutar}', { tutar: fmtMoney(m.closingValue) }) : m.status === 'OPEN' ? t('Kapatılmayı bekliyor') : t('Ay sürüyor')}
                  </Typography>
                </CardActionArea>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {data && !month && <EmptyState title={t('Bir ay seçin')} text={t('Açık aylarda tablo önizlenir ve kapatılabilir; kapalı aylarda donmuş tablo, Excel dökümü ve geri açma görünür.')} />}
      {data && month && (month.closeId ? <DetailPanel key={month.closeId} id={month.closeId} /> : <PreviewPanel key={month.period} businessId={businessId} month={month} onClosed={() => list.refetch()} />)}
      {data && data.history.length > 0 && (
        <>
          <Typography variant="subtitle2" sx={{ pt: 1 }}>
            {t('Kapanış geçmişi')}
          </Typography>
          <ResponsiveTable
            label={t('Kapanış geçmişi')}
            rows={data.history}
            rowKey={(h) => h.id}
            card={(h) => ({
              label: h.label,
              title: h.label,
              amount: fmtMoney(h.closing),
              amountLabel: t('Dönem sonu'),
              badge: <Chip size="small" label={h.status === 'CLOSED' ? t('Kapalı') : t('Geri açıldı')} color={h.status === 'CLOSED' ? 'success' : 'warning'} />,
              fields: [
                { label: t('Kapatan'), value: `${h.closedByName} · ${fmtDate(h.closedAt.slice(0, 10))}` },
                h.reopenedByName ? { label: t('Geri açma'), value: `${h.reopenedByName}: ${h.reopenReason}` } : null,
              ],
            })}
          >
          <TableContainer component={Card}>
            <Table size="small" aria-label={t('Kapanış geçmişi')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Dönem')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Kapatan')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Geri açma')}</TableCell>
                  <TableCell align="right">{t('Dönem sonu')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.history.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell>{h.label}</TableCell>
                    <TableCell>
                      <Chip size="small" label={h.status === 'CLOSED' ? t('Kapalı') : t('Geri açıldı')} color={h.status === 'CLOSED' ? 'success' : 'warning'} />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {h.closedByName} · {fmtDate(h.closedAt.slice(0, 10))}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{h.reopenedByName ? `${h.reopenedByName}: ${h.reopenReason}` : '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {fmtMoney(h.closing)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </ResponsiveTable>
        </>
      )}
    </Stack>
  );
}
