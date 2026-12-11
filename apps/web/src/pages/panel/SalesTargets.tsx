/**
 * Şube ciro hedefleri: haftanın her günü için hedef, son günlerin sonucu ve
 * hedefin altında kalınca uygulama içi bildirim ayarı. Görmek için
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

import type { BranchSalesTarget, SalesTargetStatus } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { fmtDate, fmtMoney } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { parseTl } from './WageDialog';

export const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

const STATUS: Record<SalesTargetStatus, { label: string; color: 'success' | 'error' | 'default' }> = {
  MET: { label: 'Tuttu', color: 'success' },
  MISSED: { label: 'Altında', color: 'error' },
  NO_DATA: { label: 'Satış yok', color: 'default' },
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
export function targetSummary(amounts: number[]): string {
  const set = new Set(amounts);
  if (set.size === 1) return amounts[0] ? `Her gün ${fmtMoney(amounts[0])}` : 'Hedef yok';
  return `Haftalık ${fmtMoney(amounts.reduce((a, b) => a + b, 0))}`;
}

const toInput = (kurus: number) => (kurus ? (kurus / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : '');

function TargetDialog({ row, onClose }: { row: BranchSalesTarget; onClose(): void }) {
  const t = row.target;
  const [amounts, setAmounts] = useState<string[]>(() => (t ? t.dailyAmounts.map(toInput) : Array(7).fill('')));
  const [alertEnabled, setAlertEnabled] = useState(t?.alertEnabled ?? true);
  const [threshold, setThreshold] = useState(String(t?.alertThresholdPct ?? 100));
  const [checkHour, setCheckHour] = useState(String(t?.checkHour ?? 9));
  const [formError, setFormError] = useState<string | null>(null);
  const save = useAccountMutation<number[]>(
    (api, dailyAmounts) =>
      api.put(`/sales-targets/${row.branchId}`, { dailyAmounts, alertEnabled, alertThresholdPct: Number(threshold), checkHour: Number(checkHour) }),
    ['sales-targets', 'overview-daily'],
  );
  const remove = useAccountMutation<void>((api) => api.delete(`/sales-targets/${row.branchId}`), ['sales-targets', 'overview-daily']);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = parseDailyAmounts(amounts);
    if (!parsed) return setFormError('Tutarları TL olarak girin, en fazla iki kuruş hanesi. Hedef olmayan günü boş bırakın.');
    if (parsed.every((v) => v === 0)) return setFormError('En az bir gün için hedef girin.');
    const pct = Number(threshold);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return setFormError('Bildirim eşiği 1 ile 100 arasında olmalı.');
    save.mutate(parsed, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{row.branchName}: ciro hedefi</DialogTitle>
      <DialogContent>
        <Box component="form" id="target-form" onSubmit={submit} noValidate>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Günlük net ciro hedefini KDV dahil girin. Kapalı olduğunuz günü boş bırakın.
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
                  label={`${d} (TL)`}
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
                Pazartesiyi her güne yaz
              </Button>
            </Grid>
          </Grid>
          <FormControlLabel control={<Switch checked={alertEnabled} onChange={(e) => setAlertEnabled(e.target.checked)} />} label="Hedefin altında kalınca bildir" />
          {alertEnabled && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
              <TextField
                type="number"
                label="Bildirim eşiği (%)"
                helperText="Ciro hedefin bu yüzdesinin altındaysa"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                slotProps={{ htmlInput: { min: 1, max: 100 } }}
                size="small"
              />
              <TextField select label="Kontrol saati" helperText="Ertesi gün, şubenin saatiyle" value={checkHour} onChange={(e) => setCheckHour(e.target.value)} size="small" sx={{ minWidth: 160 }}>
                {Array.from({ length: 24 }, (_, h) => (
                  <MenuItem key={h} value={String(h)}>
                    {String(h).padStart(2, '0')}:00
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            Bildirim, bu şubenin satışlarını görebilen herkese uygulama içinde gider. O gün hiç satış gelmediyse kasa bağlantısı kopmuş olabilir; bildirim gönderilmez.
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions>
        {t && (
          <Button color="error" onClick={() => remove.mutate(undefined, { onSuccess: onClose })} disabled={remove.isPending} sx={{ mr: 'auto' }}>
            Hedefi kaldır
          </Button>
        )}
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" form="target-form" variant="contained" disabled={save.isPending}>
          Kaydet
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
  if (q.isPending) return <Loading label="Ciro hedefleri yükleniyor" />;
  if (!rows.length) return <ErrorAlert error={q.error} />;

  return (
    <Box component="section" aria-label="Ciro hedefleri" sx={{ mt: 3 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        Ciro hedefleri
      </Typography>
      <ErrorAlert error={q.error} />
      <TableContainer component={Card}>
        <Table size="small" aria-label="Ciro hedefleri">
          <TableHead>
            <TableRow>
              <TableCell>Şube</TableCell>
              <TableCell>Hedef</TableCell>
              <TableCell>Son günler</TableCell>
              <TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.branchId}>
                <TableCell>{multiBusiness ? `${r.businessName} · ${r.branchName}` : r.branchName}</TableCell>
                <TableCell>
                  {r.target ? targetSummary(r.target.dailyAmounts) : '–'}
                  {r.target && !r.target.alertEnabled && (
                    <Typography variant="caption" color="text.secondary" component="div">
                      Bildirim kapalı
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {r.recent.map((x) => (
                      <Tooltip key={x.day} title={`${fmtDate(x.day)}: ${fmtMoney(x.net)} / ${fmtMoney(x.target)}`}>
                        <Chip size="small" variant="outlined" color={STATUS[x.status].color} label={x.status === 'NO_DATA' ? STATUS.NO_DATA.label : `%${x.achievement.toLocaleString('tr-TR')}`} />
                      </Tooltip>
                    ))}
                    {!r.recent.length && '–'}
                  </Stack>
                </TableCell>
                <TableCell align="right">
                  {r.canManage && (
                    <Button size="small" onClick={() => setEditing(r)}>
                      {r.target ? 'Düzenle' : 'Hedef koy'}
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
