/**
 * Tahmini maaş (46. aşama): kişi bazında aylık tahmin. Taban ücret,
 * devamsızlık ve ücretsiz izin kesintisi, fazla mesai, tatilde çalışma,
 * ücretli izin ve tatil; gün gün döküm. Resmi bordro değildir.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Divider,
  Drawer,
  Grid,
  IconButton,
  MenuItem,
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
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtDuration, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import {
  type AccrueResult,
  CATEGORY_LABEL,
  type EstimateDay,
  type EstimateQuery,
  estimatePath,
  KIND_LABEL,
  monthLabel,
  monthOf,
  type OvertimeMode,
  OVERTIME_MODE_LABEL,
  PAYMENTS_PATH,
  shiftMonth,
  STAFF_PAYMENT_INVALIDATE,
  SOURCE_LABEL,
  usePayEstimatePerson,
  usePayEstimates,
} from '../../../lib/staffPayments';
import { ExportButtons } from '../finance/common';
import { useUrlFilters, validId } from '../taskPages';
import { PdfButton } from './StaffLedger';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MODES = Object.keys(OVERTIME_MODE_LABEL) as OvertimeMode[];
const hours = (min: number) => (min ? fmtDuration(min) : '–');
const money = (k: number) => (k ? fmtMoney(k) : '–');
const STATUS_LABEL: Record<EstimateDay['status'], string> = { WORK: 'Çalıştı', LEAVE: 'İzinli', ABSENT: 'Devamsız', HOLIDAY: 'Resmi tatil', REST: 'Hafta tatili', NONE: '' };
const WEEKDAY = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const LEAVE_LABEL: Record<string, string> = { ANNUAL: 'yıllık izin', EXCUSE: 'mazeret izni', SICK: 'rapor', UNPAID: 'ücretsiz izin', OTHER: 'diğer izin' };

function personFileName(name: string, month: string) {
  return `maas-dokumu_${name}_${month}`;
}

function PersonDrawer({ membershipId, q, onClose }: { membershipId: string; q: EstimateQuery; onClose(): void }) {
  const detail = usePayEstimatePerson(membershipId, q);
  const d = detail.data;
  const p = d?.person;
  const t = p?.totals;
  const lines: [string, number][] = t
    ? [
        ['Taban', t.base],
        ['Devamsızlık kesintisi', -t.absenceDeduction],
        ['Ücretsiz izin kesintisi', -t.unpaidLeaveDeduction],
        ['Fazla mesai', t.overtimePay],
        ['Hafta tatilinde çalışma', t.restDayWorkPay],
        ['Resmi tatilde çalışma', t.holidayWorkPay],
        ['Ücretli izin', t.paidLeavePay],
        ['Tatil günleri (saatlik)', t.paidHolidayPay],
      ]
    : [];
  return (
    <Drawer anchor="right" open onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', md: 760 } } } }}>
      <Box sx={{ p: 2.5 }} role="region" aria-label="Maaş dökümü">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6">{p ? p.personName : 'Maaş dökümü'}</Typography>
          <IconButton onClick={onClose} aria-label="Kapat">
            <CloseIcon />
          </IconButton>
        </Stack>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} />
        {d && p && t && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {fmtDate(d.from)} – {fmtDate(d.to)} · {d.business.name} ·{' '}
              {p.rate ? `${p.rate.payType === 'MONTHLY' ? 'Aylık' : 'Saatlik'} ${fmtMoney(p.rate.amount)}${p.rate.payType === 'MONTHLY' ? ` (saat ${fmtMoney(p.rate.hourly)})` : ''}` : 'Ücret kaydı yok'}
            </Typography>
            {p.warnings.length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                {p.warnings.join(' · ')}
              </Alert>
            )}
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 12, sm: 7 }}>
                {lines.map(([k, v]) => (
                  <Stack key={k} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                    <Typography variant="body2" color="text.secondary">
                      {k}
                    </Typography>
                    <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {v ? fmtMoney(v) : '–'}
                    </Typography>
                  </Stack>
                ))}
                <Divider sx={{ my: 0.75 }} />
                <Stack direction="row" justifyContent="space-between">
                  <Typography fontWeight={600}>Tahmini toplam</Typography>
                  <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(t.total)}
                  </Typography>
                </Stack>
              </Grid>
              <Grid size={{ xs: 12, sm: 5 }}>
                {(
                  [
                    ['Çalışılan gün', String(t.workedDays)],
                    ['Net çalışma', hours(t.netMinutes)],
                    ['Fazla mesai', hours(t.overtimeMinutes)],
                    ['Onay bekleyen', hours(t.pendingOvertimeMinutes)],
                    ['Devamsız', `${t.absentDays} gün`],
                    ['Ücretsiz izin', `${t.unpaidLeaveDays} gün`],
                    ['Ücretli izin', `${t.paidLeaveDays} gün`],
                    ['Dönemde ödenen', fmtMoney(p.ledger.paidInPeriod)],
                    ['Dönemde avans', fmtMoney(p.ledger.advancesInPeriod)],
                    ['Kalan bakiye', fmtMoney(p.ledger.balance)],
                  ] as const
                ).map(([k, v]) => (
                  <Stack key={k} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                    <Typography variant="body2" color="text.secondary">
                      {k}
                    </Typography>
                    <Typography variant="body2">{v}</Typography>
                  </Stack>
                ))}
              </Grid>
            </Grid>
            <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
              <PdfButton path={`/pay-estimates/${membershipId}${estimatePath(q).slice('/pay-estimates'.length)}`} name={personFileName(p.personName, q.month)} label="Döküm PDF" />
              <Button size="small" component={RouterLink} to={`${PAYMENTS_PATH}?kisi=${membershipId}`}>
                Ödemeleri
              </Button>
            </Stack>

            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Gün gün
            </Typography>
            <TableContainer component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label="Gün gün döküm">
                <TableHead>
                  <TableRow>
                    <TableCell>Gün</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell align="right">Net</TableCell>
                    <TableCell align="right">F. mesai</TableCell>
                    <TableCell align="right">Tutar</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Not</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {p.days.map((day) => (
                    <TableRow key={day.day} sx={day.outside ? { opacity: 0.5 } : undefined}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {day.day.slice(8)} {WEEKDAY[day.weekday]}
                      </TableCell>
                      <TableCell>
                        {day.status === 'LEAVE' && day.leaveType ? (LEAVE_LABEL[day.leaveType] ?? 'İzin') : day.holiday ? day.holiday : STATUS_LABEL[day.status]}
                        {day.open ? ' · çıkış yok' : ''}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {hours(day.netMinutes)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {hours(day.overtimeMinutes)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {day.unpriced ? 'Ücret yok' : money(day.total)}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        <Typography variant="caption" color="text.secondary">
                          {day.note ?? ''}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Dönemdeki hak ediş ve ödemeler
            </Typography>
            {d.entries.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Bu dönemde kayıt yok.
              </Typography>
            ) : (
              d.entries.map((e) => (
                <Stack key={e.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                  <Typography variant="body2">
                    {fmtDate(e.entryDate)} · {KIND_LABEL[e.kind]} · {CATEGORY_LABEL[e.category]}
                    {e.source !== 'MANUAL' ? ` (${SOURCE_LABEL[e.source] ?? e.source})` : ''}
                  </Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(e.amount)}
                  </Typography>
                </Stack>
              ))
            )}
          </>
        )}
      </Box>
    </Drawer>
  );
}

export function PayEstimatePage() {
  const [params, patch] = useUrlFilters();
  const raw = params.get('ay');
  const month = raw && MONTH_RE.test(raw) ? raw : monthOf();
  const businessId = validId(params.get('isletme'));
  const branchId = validId(params.get('sube'));
  const modeRaw = params.get('mesai') as OvertimeMode | null;
  const overtimeMode = modeRaw && MODES.includes(modeRaw) ? modeRaw : undefined;
  const q: EstimateQuery = { month, businessId: businessId || undefined, branchId: branchId || undefined, overtimeMode };
  const list = usePayEstimates(q);
  const data = list.data;
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<AccrueResult | null>(null);
  const accrue = useAccountMutation((api, body: Record<string, unknown>) => api.post<AccrueResult>('/pay-estimates/accrue', body), STAFF_PAYMENT_INVALIDATE);
  const path = estimatePath(q);
  const fileBase = `tahmini-maas_${month}`;
  const notAccrued = data ? data.rows.filter((r) => r.rate && r.totals.total > 0 && !r.ledger.estimateAccrued).length : 0;

  return (
    <>
      <PageHeader
        title="Tahmini maaş"
        subtitle="Ücret kaydı, puantaj ve onaylı fazla mesaiden kişi bazında aylık tahmin."
        action={
          <Button component={RouterLink} to={PAYMENTS_PATH} variant="outlined">
            Personel ödemeleri
          </Button>
        }
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        Tahmindir, resmi bordro değildir. Vergi, SGK primi ve yasal kesintiler hesaplanmaz; tutar, ücret kaydına girilen tutar üzerinden çıkar.
      </Alert>

      <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label="Süzgeçler">
        <Stack direction="row" alignItems="center">
          <IconButton aria-label="Önceki ay" onClick={() => patch({ ay: shiftMonth(month, -1) })}>
            <ChevronLeftIcon />
          </IconButton>
          <TextField size="small" type="month" label="Ay" value={month} onChange={(e) => patch({ ay: MONTH_RE.test(e.target.value) ? e.target.value : null })} slotProps={{ inputLabel: { shrink: true } }} />
          <IconButton aria-label="Sonraki ay" onClick={() => patch({ ay: shiftMonth(month, 1) })}>
            <ChevronRightIcon />
          </IconButton>
        </Stack>
        {data && data.businesses.length > 1 && (
          <TextField select size="small" label="İşletme" value={data.business.id} onChange={(e) => patch({ isletme: e.target.value, sube: null })} sx={{ minWidth: 180 }}>
            {data.businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {data && data.branches.length > 1 && (
          <TextField select size="small" label="Şube" value={data.branches.some((b) => b.id === branchId) ? branchId : ''} onChange={(e) => patch({ sube: e.target.value || null })} sx={{ minWidth: 180 }}>
            <MenuItem value="">Bütün şubeler</MenuItem>
            {data.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField select size="small" label="Fazla mesai" value={overtimeMode ?? 'APPROVED'} onChange={(e) => patch({ mesai: e.target.value === 'APPROVED' ? null : e.target.value })} sx={{ minWidth: 220 }}>
          {MODES.map((m) => (
            <MenuItem key={m} value={m}>
              {OVERTIME_MODE_LABEL[m]}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Stack direction="row" spacing={1}>
          <ExportButtons path={path} name={fileBase} disabled={!data || data.rows.length === 0} />
          <PdfButton path={path} name={fileBase} disabled={!data || data.rows.length === 0} />
        </Stack>
      </Stack>

      <Accordion disableGutters variant="outlined" sx={{ mb: 2 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="body2">Nasıl hesaplanıyor?</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Typography variant="body2" component="div" color="text.secondary">
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>Aylık ücrette her gün için aylık ücretin o ayın gün sayısına bölünmüş payı yazılır. Devamsız gün ve ücretsiz izin (ücretsiz izin, rapor) günü bu pay kadar kesilir; hafta tatili, resmi tatil ve ücretli izin maaşa dahildir.</li>
              <li>Saatlik ücrette olağan çalışma saati ödenir. Ücretli izin günü ile o hafta çalışılmışsa hafta tatili ve resmi tatil, günlük olağan süre kadar ödenir.</li>
              <li>Fazla mesai süre × saat ücreti × fazla mesai katsayısıdır (aylık ücrette saat ücreti = aylık ücret / aylık saat). Varsayılan kaynak, yöneticinin onayladığı fazla mesaidir.</li>
              <li>Hafta tatilinde ve resmi tatilde çalışma, puantaj ayarındaki katsayıyla ayrıca eklenir.</li>
              <li>O gün geçerli ücret kaydı olmayan gün, işe girişten önceki ve ayrılıştan sonraki günler hesaba girmez.</li>
              {data && (
                <li>
                  Bu işletmede günlük olağan süre {fmtDuration(data.conditions.dailyMinutes)}, katsayılar fazla mesai %{data.settings.overtimeRatePct}, hafta tatili %{data.settings.restDayRatePct}, resmi tatil %{data.settings.holidayRatePct}.
                </li>
              )}
            </ul>
          </Typography>
        </AccordionDetails>
      </Accordion>

      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {result && (
        <Alert severity={result.created + result.restored > 0 ? 'success' : 'info'} onClose={() => setResult(null)} sx={{ mb: 2 }}>
          {result.created + result.restored > 0 ? `${result.created + result.restored} hak ediş kaydı eklendi.` : 'Yeni hak ediş eklenmedi.'}
          {result.skipped.length > 0 && ` Atlananlar: ${result.skipped.map((s) => `${s.personName} (${s.reason})`).join(', ')}.`}
        </Alert>
      )}

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 3 }}>
              <StatTile label="Tahmini toplam" value={fmtMoney(data.totals.total)} note={`${monthLabel(month)} · ${data.totals.priced}/${data.totals.people} kişi fiyatlandı`} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Taban" value={fmtMoney(data.totals.base)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Fazla mesai ve ekler" value={fmtMoney(data.totals.overtimePay + data.totals.extraPay)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label="Kesintiler" value={fmtMoney(data.totals.deductions)} note={`Dönemde ödenen ${fmtMoney(data.totals.paidInPeriod)}`} />
            </Grid>
          </Grid>

          {data.canManage && data.rows.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <Button variant="contained" onClick={() => setConfirm(true)} disabled={notAccrued === 0}>
                Hak ediş olarak ekle
              </Button>
              <Typography variant="body2" color="text.secondary">
                {notAccrued === 0 ? 'Bu dönemin tahmini hak ediş olarak eklenmiş.' : `${notAccrued} kişinin tahmini henüz hak ediş olarak eklenmedi.`}
              </Typography>
            </Stack>
          )}

          {data.rows.length === 0 ? (
            <EmptyState title="Bu dönemde kişi yok" text="Seçilen işletmede ya da şubede bu ay çalışan kişi bulunmuyor." />
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label="Tahmini maaş">
                <TableHead>
                  <TableRow>
                    <TableCell>Kişi</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Ücret</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      Çalışma
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      Kesinti
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      F. mesai ve ekler
                    </TableCell>
                    <TableCell align="right">Tahmini</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                      Dönemde ödenen
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.rows.map((r) => {
                    const t = r.totals;
                    return (
                      <TableRow key={r.membershipId} hover>
                        <TableCell>
                          {r.personName}
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: r.warnings.length || r.ledger.estimateAccrued ? 0.5 : 0 }}>
                            {r.ledger.estimateAccrued && <Chip size="small" color="success" variant="outlined" label="Hak ediş eklendi" />}
                            {r.warnings.map((w) => (
                              <Chip key={w} size="small" color="warning" variant="outlined" label={w} />
                            ))}
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>
                          {r.rate ? `${r.rate.payType === 'MONTHLY' ? 'Aylık' : 'Saatlik'} ${fmtMoney(r.rate.amount)}` : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                          {t.workedDays} gün · {hours(t.netMinutes)}
                          {t.overtimeMinutes > 0 && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              F. mesai {hours(t.overtimeMinutes)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(t.absenceDeduction + t.unpaidLeaveDeduction)}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(t.overtimePay + t.restDayWorkPay + t.holidayWorkPay + t.paidLeavePay + t.paidHolidayPay)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {r.rate ? fmtMoney(t.total) : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(r.ledger.paidInPeriod)}
                          {r.ledger.advancesInPeriod > 0 && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              Avans {fmtMoney(r.ledger.advancesInPeriod)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => setOpen(r.membershipId)} aria-label={`${r.personName} maaş dökümü`}>
                            Döküm
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}

      {open && <PersonDrawer membershipId={open} q={q} onClose={() => setOpen(null)} />}
      <ConfirmDialog
        open={confirm}
        title="Tahmin hak ediş olarak eklensin mi?"
        text={`${monthLabel(month)} tahmini, ${notAccrued} kişiye "Maaş" ve "Fazla mesai" hak edişi olarak yazılır. Daha önce eklenenler atlanır; kayıtlar Personel ödemeleri sayfasından düzeltilip silinebilir.`}
        confirmLabel="Ekle"
        busy={accrue.isPending}
        error={accrue.error}
        onConfirm={() =>
          accrue.mutate(
            { month, businessId: data?.business.id, branchId: branchId || undefined, overtimeMode: overtimeMode ?? 'APPROVED' },
            {
              onSuccess: (r) => {
                setResult(r);
                setConfirm(false);
              },
            },
          )
        }
        onClose={() => setConfirm(false)}
      />
    </>
  );
}

export default PayEstimatePage;
