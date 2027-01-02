/**
 * Şube ciro hedefleri: haftanın her günü için hedef, son günlerin sonucu,
 * hedefin altında kalınca bildirim ve gün içi uyarılar (hedefin gerisinde,
 * satış yok). Görmek için
 * SALES_VIEW, değiştirmek için SALES_MANAGE gerekir (sunucu da denetler).
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  Divider,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';

import type { BranchSalesTarget, SalesAlertKind, SalesTargetStatus } from '../../api/types';
import { fmtDateTime, fmtNumber, fmtPct } from '../../lib/format';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDate, fmtMoney } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { parseTl } from './WageDialog';
import { SalesTargetsTransfer } from './SalesTargetsTransfer';
import { writeMoney } from '../../lib/numberInput';
import { moneyUnit } from '../../lib/printRender/money-unit';
import { t as translate, tx } from '../../i18n';

export const WEEKDAYS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];

const STATUS: Record<SalesTargetStatus, { label: string; color: 'success' | 'error' | 'default' }> = {
  MET: { label: tx('Tuttu'), color: 'success' },
  MISSED: { label: tx('Altında'), color: 'error' },
  NO_DATA: { label: tx('Satış yok'), color: 'default' },
};

/** "0" ya da boş o gün hedef yok demektir; geçersiz girişte null. */
export function parseDailyAmounts(values: string[]): number[] | null {
  const out: number[] = [];
  for (const v of values) {
    if (!v.trim() || v.trim() === '0') {
      out.push(0);
      continue;
    }
    const n = parseTl(v);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

/** Hedef özeti: hepsi aynıysa "Her gün 10.000 TL", değilse hafta toplamı. */
export function targetSummary(amounts: number[], currency?: string): string {
  const set = new Set(amounts);
  if (set.size === 1) return amounts[0] ? translate('Her gün {tutar}', { tutar: fmtMoney(amounts[0], currency) }) : translate('Hedef yok');
  return translate('Haftalık {fmtMoney}', { fmtMoney: fmtMoney(amounts.reduce((a, b) => a + b, 0), currency) });
}

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
export const NO_SALES_OPTIONS = [0, 30, 45, 60, 90, 120, 180, 240];
const noSalesLabel = (m: number) => (m === 0 ? translate('Kapalı|anahtar') : m < 120 ? translate('{n} dakika', { n: m }) : translate('{n} saat', { n: fmtNumber(m / 60) }));

/** Kapanış açılıştan önceyse şube gece yarısını geçer (ör. 18:00 – 02:00). */
export const crossesMidnight = (h: { openHour: number; closeHour: number }) => h.closeHour < h.openHour;

/** Takvim saati (0-23) çalışma saatleri içinde mi; gece yarısını geçen şubeler dahil. */
export function hourInOpenHours(hour: number, h: { openHour: number; closeHour: number }): boolean {
  return crossesMidnight(h) ? hour >= h.openHour || hour < h.closeHour : hour >= h.openHour && hour < h.closeHour;
}

/** Gün içi ayarların tutarlılığı; hata metni ya da null. */
export function intradayError(v: { openHour: number; closeHour: number; intradayEnabled: boolean; intradayFromHour: number; intradayThresholdPct: number }): string | null {
  if (v.closeHour === v.openHour) return translate('Açılış ve kapanış saati aynı olamaz.');
  if (v.intradayEnabled) {
    if (!hourInOpenHours(v.intradayFromHour, v)) return translate('Gün içi kontrol saati açılış ile kapanış arasında olmalı.');
    if (!Number.isInteger(v.intradayThresholdPct) || v.intradayThresholdPct < 1 || v.intradayThresholdPct > 100) return translate('Gün içi eşik 1 ile 100 arasında olmalı.');
  }
  return null;
}

const ALERT_LABEL: Record<SalesAlertKind, string> = { BEHIND_TARGET: tx('Hedefin gerisinde'), NO_SALES: tx('Satış yok') };


function TargetDialog({ row, onClose }: { row: BranchSalesTarget; onClose(): void }) {
  const t = row.target;
  const birim = moneyUnit(row.currency);
  const [amounts, setAmounts] = useState<string[]>(() => (t ? t.dailyAmounts.map((v) => writeMoney(v)) : Array(7).fill('')));
  const [alertEnabled, setAlertEnabled] = useState(t?.alertEnabled ?? true);
  const [threshold, setThreshold] = useState(String(t?.alertThresholdPct ?? 100));
  const [checkHour, setCheckHour] = useState(String(t?.checkHour ?? 9));
  const [openHour, setOpenHour] = useState(String(t?.openHour ?? 9));
  const [closeHour, setCloseHour] = useState(String(t?.closeHour ?? 23));
  const [intradayEnabled, setIntradayEnabled] = useState(t?.intradayEnabled ?? false);
  const [intradayThreshold, setIntradayThreshold] = useState(String(t?.intradayThresholdPct ?? 80));
  const [intradayFrom, setIntradayFrom] = useState(String(t?.intradayFromHour ?? 13));
  const [noSales, setNoSales] = useState(String(t?.noSalesMinutes ?? 0));
  const [formError, setFormError] = useState<string | null>(null);
  const intraday = {
    openHour: Number(openHour),
    closeHour: Number(closeHour),
    intradayEnabled,
    intradayThresholdPct: Number(intradayThreshold),
    // Gün içi kapalıyken kayıtlı saat yeni açılış-kapanışa uymayabilir: aralığa çekilir.
    intradayFromHour:
      intradayEnabled || hourInOpenHours(Number(intradayFrom), { openHour: Number(openHour), closeHour: Number(closeHour) }) ? Number(intradayFrom) : Number(openHour),
    noSalesMinutes: Number(noSales),
  };
  const save = useAccountMutation<number[]>(
    (api, dailyAmounts) =>
      api.put(`/sales-targets/${row.branchId}`, {
        dailyAmounts,
        alertEnabled,
        alertThresholdPct: Number(threshold),
        checkHour: Number(checkHour),
        ...intraday,
        intradayThresholdPct: intradayEnabled ? intraday.intradayThresholdPct : (t?.intradayThresholdPct ?? 80),
      }),
    ['sales-targets', 'overview-daily'],
  );
  const remove = useAccountMutation<void>((api) => api.delete(`/sales-targets/${row.branchId}`), ['sales-targets', 'overview-daily']);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = parseDailyAmounts(amounts);
    if (!parsed) return setFormError(translate('Tutarları {birim} olarak girin, en fazla iki ondalık hane. Hedef olmayan günü boş bırakın.', { birim }));
    if (parsed.every((v) => v === 0)) return setFormError(translate('En az bir gün için hedef girin.'));
    const pct = Number(threshold);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return setFormError(translate('Bildirim eşiği 1 ile 100 arasında olmalı.'));
    const err = intradayError(intraday);
    if (err) return setFormError(err);
    save.mutate(parsed, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={save.isPending || remove.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{row.branchName}{translate(': ciro hedefi')}</DialogTitle>
      <DialogContent>
        <Box component="form" id="target-form" onSubmit={submit} noValidate>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {translate('Günlük net ciro hedefini KDV dahil girin. Kapalı olduğunuz günü boş bırakın.')}
          </Typography>
          {formError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {formError}
            </Alert>
          )}
          <ErrorAlert error={save.error ?? remove.error} />
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            {WEEKDAYS.map((d, i) => (
              <Grid key={d} size={{ xs: 6, sm: 4 }}>
                <TextField
                  label={translate('{gun} ({birim})', { gun: translate(d), birim })}
                  value={amounts[i]}
                  onChange={(e) => setAmounts((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
                  inputMode="decimal"
                  size="small"
                  fullWidth
                />
              </Grid>
            ))}
            <Grid size={{ xs: 12, sm: 4 }} sx={{ display: 'flex', alignItems: 'center' }}>
              <Button size="small" onClick={() => setAmounts((a) => a.map(() => a[0]))} disabled={!amounts[0]}>
                {translate('Pazartesiyi her güne yaz')}
              </Button>
            </Grid>
          </Grid>
          <FormControlLabel control={<Switch checked={alertEnabled} onChange={(e) => setAlertEnabled(e.target.checked)} />} label={translate('Hedefin altında kalınca bildir')} />
          {alertEnabled && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
              <TextField
                type="number"
                label={translate('Bildirim eşiği (%)')}
                helperText={translate('Ciro hedefin bu yüzdesinin altındaysa')}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                slotProps={{ htmlInput: { min: 1, max: 100 } }}
                size="small"
              />
              <TextField select label={translate('Kontrol saati')} helperText={translate('Ertesi gün, şubenin saatiyle')} value={checkHour} onChange={(e) => setCheckHour(e.target.value)} size="small" sx={{ minWidth: 160 }}>
                {Array.from({ length: 24 }, (_, h) => (
                  <MenuItem key={h} value={String(h)}>
                    {String(h).padStart(2, '0')}:00
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            {translate('Bildirim, bu şubenin satışlarını görebilen herkese uygulamada ve kayıtlı telefonlarına gider. O gün hiç satış gelmediyse kasa bağlantısı kopmuş olabilir; bildirim gönderilmez.')}
          </Typography>
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {translate('Gün içi uyarılar')}
          </Typography>
          {!row.live && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Gün içi uyarılar, satışları kasa bağlantısıyla anlık gelen şubelerde çalışır. Bu şubenin kasa bağlantısı son 7 günde veri göndermedi.')}
            </Alert>
          )}
          <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
            <TextField select label={translate('Açılış')} value={openHour} onChange={(e) => setOpenHour(e.target.value)} size="small" sx={{ minWidth: 120 }}>
              {Array.from({ length: 24 }, (_, h) => (
                <MenuItem key={h} value={String(h)}>
                  {hourLabel(h)}
                </MenuItem>
              ))}
            </TextField>
            <TextField select label={translate('Kapanış')} value={closeHour} onChange={(e) => setCloseHour(e.target.value)} size="small" sx={{ minWidth: 120 }}>
              {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                <MenuItem key={h} value={String(h)}>
                  {h === 24 ? '24:00' : hourLabel(h)}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {crossesMidnight(intraday) && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {translate('Şube gece yarısından sonra kapanıyor. Kapanıştan önceki satışlar açılış gününe sayılır.')}
            </Typography>
          )}
          <FormControlLabel
            control={<Switch checked={intradayEnabled} onChange={(e) => setIntradayEnabled(e.target.checked)} />}
            label={translate('Gün içinde hedefin gerisinde kalınca bildir')}
          />
          {intradayEnabled && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1, mb: 1 }}>
              <TextField
                type="number"
                label={translate('Gün içi eşik (%)')}
                helperText={translate('Bu saate kadar beklenen cironun bu yüzdesinin altındaysa')}
                value={intradayThreshold}
                onChange={(e) => setIntradayThreshold(e.target.value)}
                slotProps={{ htmlInput: { min: 1, max: 100 } }}
                size="small"
              />
              <TextField select label={translate('Kontrol başlangıcı')} helperText={translate('Bu saatten kapanışa kadar')} value={intradayFrom} onChange={(e) => setIntradayFrom(e.target.value)} size="small" sx={{ minWidth: 160 }}>
                {Array.from({ length: 24 }, (_, h) => (
                  <MenuItem key={h} value={String(h)}>
                    {hourLabel(h)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <TextField select label={translate('Satış gelmezse uyar')} helperText={translate('Açık saatte bu kadar süre hiç satış olmazsa')} value={noSales} onChange={(e) => setNoSales(e.target.value)} size="small" sx={{ mt: 1, minWidth: 220 }}>
            {NO_SALES_OPTIONS.map((m) => (
              <MenuItem key={m} value={String(m)}>
                {noSalesLabel(m)}
              </MenuItem>
            ))}
          </TextField>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            {translate('Beklenen ciro, şubenin son haftalarda aynı gün saat saat yaptığı satışa göre hesaplanır; yeterli geçmiş yoksa açık saatlere eşit bölünür. Her uyarı günde bir kez, satış yok uyarısı her sessizlik için bir kez gider.')}
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions>
        {t && (
          <Button color="error" onClick={() => remove.mutate(undefined, { onSuccess: onClose })} disabled={remove.isPending} sx={{ mr: 'auto' }}>
            {translate('Hedefi kaldır')}
          </Button>
        )}
        <Button onClick={onClose} disabled={save.isPending || remove.isPending}>{translate('Vazgeç')}</Button>
        <Button type="submit" form="target-form" variant="contained" disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function SalesTargets() {
  const { api, accountId } = useSession();
  const q = useQuery({
    queryKey: ['sales-targets', accountId],
    queryFn: () => api.get<BranchSalesTarget[]>('/sales-targets'),
    enabled: !!accountId,
  });
  const [editing, setEditing] = useState<BranchSalesTarget | null>(null);
  const rows = q.data ?? [];
  const multiBusiness = new Set(rows.map((r) => r.businessId)).size > 1;
  if (q.isPending) return <Loading label={translate('Ciro hedefleri yükleniyor')} />;
  if (!rows.length) return <ErrorAlert error={q.error} />;

  return (
    <Box component="section" aria-label={translate('Ciro hedefleri')} sx={{ mt: 3 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        <Typography variant="h6">{translate('Ciro hedefleri')}</Typography>
        <SalesTargetsTransfer canManage={rows.some((r) => r.canManage)} targets={rows} />
      </Stack>
      <ErrorAlert error={q.error} />
      <TableContainer component={Card}>
        <Table size="small" aria-label={translate('Ciro hedefleri')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Şube')}</TableCell>
              <TableCell>{translate('Hedef')}</TableCell>
              <TableCell>{translate('Son günler')}</TableCell>
              <TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.branchId}>
                <TableCell>{multiBusiness ? `${r.businessName} · ${r.branchName}` : r.branchName}</TableCell>
                <TableCell>
                  {r.target ? targetSummary(r.target.dailyAmounts, r.currency) : '–'}
                  {r.target && !r.target.alertEnabled && (
                    <Typography variant="caption" color="text.secondary" component="div">
                      {translate('Bildirim kapalı')}
                    </Typography>
                  )}
                  {r.target && (r.target.intradayEnabled || r.target.noSalesMinutes > 0) && (
                    <Typography variant="caption" color={r.live ? 'text.secondary' : 'warning.main'} component="div">
                      {r.live ? translate('Gün içi uyarı açık') : translate('Gün içi uyarı açık, kasa bağlantısı yok')}
                    </Typography>
                  )}
                  {r.alerts.slice(0, 2).map((a) => (
                    <Typography key={`${a.kind}-${a.at}`} variant="caption" color="error" component="div">
                      {translate(ALERT_LABEL[a.kind])} · {fmtDateTime(a.at)}
                    </Typography>
                  ))}
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {r.recent.map((x) => (
                      <Tooltip key={x.day} title={`${fmtDate(x.day)}: ${fmtMoney(x.net, r.currency)} / ${fmtMoney(x.target, r.currency)}`}>
                        <Chip size="small" variant="outlined" color={STATUS[x.status].color} label={x.status === 'NO_DATA' ? translate(STATUS.NO_DATA.label) : fmtPct(x.achievement, 2)} />
                      </Tooltip>
                    ))}
                    {!r.recent.length && '–'}
                  </Stack>
                </TableCell>
                <TableCell align="right">
                  {r.canManage && (
                    <Button size="small" onClick={() => setEditing(r)}>
                      {r.target ? translate('Düzenle') : translate('Hedef koy')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {editing && <TargetDialog row={editing} onClose={() => setEditing(null)} />}
    </Box>
  );
}
