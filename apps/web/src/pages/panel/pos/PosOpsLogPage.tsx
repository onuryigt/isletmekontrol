/**
 * İşlem günlüğü (POS-4): satış ekranındaki ikram, iptal, zayi, indirim,
 * fiyat değişikliği, servis ücreti, taşıma ve birleştirme kayıtları; kimin
 * yaptığı, kimin onayladığı, sebebi ve şüpheli işaretleri. Üstte personel
 * özeti. Süzgeçler adres çubuğunda kalır (tarih, şube, yalnız şüpheli, tür).
 */
import { Alert, Box, Button, Card, FormControlLabel, Grid, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, type Theme, Typography, useMediaQuery } from '@mui/material';
import { useMemo } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { filterRowSx, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { isDay, presetRange } from '../../../lib/dateRange';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { APPROVAL_REASON_TEXT, eventDetailText, type OpsLog, type OpsLogEvent, type OpsStaffSummary, usePosOpsLog } from '../../../lib/posOps';
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';
import { t as translate, tx } from '../../../i18n';

/** Sunucu 93 günden uzun aralığı kabul etmez. */
const MAX_DAYS = 93;
const VOID_TYPES = ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'];
const PIN_FAILED_LABEL = tx('Onay PIN\'i hatalı');
/** POS-4b: geri alma olayları (sunucu typeLabels göndermezse). */
const EXTRA_TYPE_LABEL: Record<string, string> = { UNDO_REMOVE: tx('Silme geri alındı'), UNDO_MOVE: tx('Taşıma geri alındı') };

const sum = (staff: OpsStaffSummary[], pick: (s: OpsStaffSummary) => number) => staff.reduce((a, s) => a + pick(s), 0);

export function PosOpsLogPage() {
  const narrow = useNarrow();
  // Tablette (lg altı) yedi sütunlu tablo sığmıyor ("Tutar", "Sebep" kesiliyordu): kart görünümü.
  const compact = useMediaQuery((t: Theme) => t.breakpoints.down('lg'));
  const { units, businessId, setBusinessId } = usePosBusiness();
  const week = useMemo(() => presetRange('last7'), []);
  const { values, set, reset, active } = useUrlFilters({
    bas: { default: week.from, valid: isDay },
    bit: { default: week.to, valid: isDay },
    sube: { default: '' },
    supheli: { default: '', valid: (v) => v === '1' },
    tur: { default: '' },
  });
  const branches = units.branches.filter((b) => b.businessId === businessId);
  const branchId = branches.some((b) => b.id === values.sube) ? values.sube : undefined;
  const suspicious = values.supheli === '1';
  const log = usePosOpsLog({ businessId, branchId, from: values.bas, to: values.bit, suspicious }, values.bas <= values.bit);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const data = log.data;
  const typeLabel = (t: string) => (t === 'PIN_FAILED' ? translate(PIN_FAILED_LABEL) : (data?.typeLabels[t] ?? (EXTRA_TYPE_LABEL[t] ? translate(EXTRA_TYPE_LABEL[t]) : t)));
  const types = data ? [...new Set(data.events.map((e) => e.type))].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b), 'tr')) : [];
  const rows = data ? (values.tur ? data.events.filter((e) => e.type === values.tur) : data.events) : [];

  return (
    <>
      <PageHeader
        title={translate('İşlem günlüğü')}
        subtitle={translate('Satış ekranında kim, ne zaman, hangi sebeple ikram, iptal, zayi, indirim ya da fiyat değişikliği yaptı ve kim onayladı. Şüpheli görünen işlemler kendiliğinden işaretlenir.')}
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <SectionCard>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap" data-tour="f-islem-gunlugu-suzgec" sx={filterRowSx}>
              <BusinessPicker
                businesses={units.businesses}
                value={businessId}
                onChange={(id) => {
                  setBusinessId(id);
                  set({ sube: null, tur: null });
                }}
              />
              <DateRangeField value={{ from: values.bas, to: values.bit }} onChange={(r) => set({ bas: r.from, bit: r.to })} maxDays={MAX_DAYS} />
              {branches.length > 1 && (
                <TextField select size="small" label={translate('Şube')} value={branchId ?? ''} onChange={(e) => set({ sube: e.target.value })} sx={{ minWidth: 200 }}>
                  <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
                  {branches.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <TextField select size="small" label={translate('İşlem türü')} value={types.includes(values.tur) ? values.tur : ''} onChange={(e) => set({ tur: e.target.value })} sx={{ minWidth: 200 }} disabled={!types.length}>
                <MenuItem value="">{translate('Hepsi')}</MenuItem>
                {types.map((t) => (
                  <MenuItem key={t} value={t}>
                    {typeLabel(t)}
                  </MenuItem>
                ))}
              </TextField>
              <FormControlLabel data-tour="f-islem-gunlugu-supheli" control={<Switch checked={suspicious} onChange={(_, on) => set({ supheli: on ? '1' : null })} />} label={translate('Yalnız şüpheli')} />
              {active > 0 && (
                <Button size="small" onClick={reset}>
                  {translate('Süzgeçleri temizle ({adet})', { adet: active })}
                </Button>
              )}
            </Stack>
          </SectionCard>
          <Box sx={{ mt: 2 }} aria-busy={log.isFetching} data-tour="f-islem-gunlugu-kayitlar">
            {log.isError ? (
              <ErrorAlert error={log.error} onRetry={() => void log.refetch()} />
            ) : !data ? (
              <Loading label={translate('İşlem günlüğü yükleniyor')} />
            ) : (
              <Stack spacing={2}>
                {data.truncated && (
                  <Alert severity="warning">{translate('Bu aralıkta çok işlem var; yalnız en yeni 1000 işlem gösteriliyor. Daha eskilerini görmek için tarih aralığını daraltın ya da şube seçin.')}</Alert>
                )}
                <Summary data={data} typeLabel={typeLabel} />
                <SectionCard
                  title={suspicious ? translate('Şüpheli işlemler') : translate('İşlemler')}
                  subtitle={translate('{adet} kayıt, en yeniden eskiye.', { adet: fmtNumber(rows.length) }) + flagLegend(data)}
                  padding={narrow ? 1.5 : 2.5}
                >
                  {rows.length === 0 ? (
                    <EmptyState
                      title={suspicious ? translate('Bu aralıkta şüpheli işlem yok') : translate('Bu aralıkta işlem yok')}
                      text={suspicious ? translate('İşaretli işlem bulunmadı. Bütün işlemleri görmek için "Yalnız şüpheli" seçimini kapatın.') : translate('Seçilen tarih ve şubede ikram, iptal, indirim gibi bir işlem yapılmamış.')}
                    />
                  ) : compact ? (
                    <Box
                      component="ul"
                      aria-label={translate('İşlem kayıtları')}
                      sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}
                    >
                      {rows.map((e) => (
                        <EventCard key={`${e.type}-${e.id}`} e={e} typeLabel={typeLabel} />
                      ))}
                    </Box>
                  ) : (
                    <EventTable rows={rows} typeLabel={typeLabel} />
                  )}
                </SectionCard>
              </Stack>
            )}
          </Box>
        </>
      )}
    </>
  );
}

function flagLegend(data: OpsLog): string {
  const labels = Object.values(data.flagLabels ?? {});
  return labels.length ? translate(' Şüpheli işaretleri işlemi engellemez, incelemeniz içindir: {isaretler}.', { isaretler: labels.join('; ') }) : '';
}

// ---- Özet ----

function Summary({ data, typeLabel }: { data: OpsLog; typeLabel(t: string): string }) {
  const ds = useDs();
  const staff = data.byStaff;
  if (staff.length === 0) return null;
  const amount = (types: string[]) => sum(staff, (s) => types.reduce((a, t) => a + (s.amounts[t] ?? 0), 0));
  const total = sum(staff, (s) => Object.values(s.counts).reduce((a, n) => a + n, 0));
  const flagged = sum(staff, (s) => s.flagged);
  return (
    <>
      <Grid container spacing={1.5} data-tour="f-islem-gunlugu-ozet">
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('İşlem')} value={fmtNumber(total)} note={flagged ? translate('{adet} şüpheli', { adet: fmtNumber(flagged) }) : translate('şüpheli yok')} trend={flagged ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('İkram')} value={fmtMoney(amount(['TREAT']))} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('İptal ve zayi')} value={fmtMoney(amount(VOID_TYPES))} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('İndirim')} value={fmtMoney(amount(['DISCOUNT', 'PRICE_OVERRIDE']))} note={translate('fiyat düşürme dahil')} />
        </Grid>
      </Grid>
      <SectionCard title={translate('Personel özeti')} subtitle={translate('Seçilen aralıkta kişi başına işlem sayısı ve tutarı. Şüpheli işlemi olanlar önce gelir.')}>
        <Grid container spacing={1.5} component="ul" aria-label={translate('Personel özeti')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {staff.map((s) => {
            const entries = Object.entries(s.counts).sort((a, b) => b[1] - a[1]);
            return (
              <Grid key={s.name} size={{ xs: 12, sm: 6, lg: 4 }} component="li" aria-label={s.name}>
                <Card variant="outlined" sx={{ p: 1.5, height: '100%', borderColor: s.flagged ? ds.crit : undefined }}>
                  <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700}>{s.name}</Typography>
                    {s.flagged > 0 ? <StatusBadge status="critical" label={translate('{flagged} şüpheli', { flagged: s.flagged })} /> : <StatusBadge status="ontrack" label={translate('Şüpheli yok')} />}
                  </Stack>
                  <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.25 }}>{s.approved ? translate('{approved} işlemi yönetici onayıyla', { approved: s.approved }) : translate('Onaylı işlem yok')}</Typography>
                  <Box component="dl" sx={{ m: 0, mt: 1, display: 'grid', gridTemplateColumns: '1fr auto auto', columnGap: 1.5, rowGap: 0.25, fontSize: 13.5 }}>
                    {entries.map(([t, n]) => (
                      <Box key={t} sx={{ display: 'contents' }}>
                        <Box component="dt" sx={{ color: 'text.secondary' }}>
                          {typeLabel(t)}
                        </Box>
                        <Box component="dd" sx={{ m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtNumber(n)}
                        </Box>
                        <Box component="dd" sx={{ m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: ds.ink2 }}>
                          {s.amounts[t] ? fmtMoney(s.amounts[t]) : ''}
                        </Box>
                      </Box>
                    ))}
                  </Box>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      </SectionCard>
    </>
  );
}

// ---- Kayıtlar ----

function ticketText(e: OpsLogEvent): string {
  return [e.ticketNumber != null ? `#${e.ticketNumber}` : null, e.tableName, e.branchName].filter(Boolean).join(' · ') || '—';
}

function approverText(e: OpsLogEvent): string | null {
  if (!e.approverName) return null;
  if (e.type === 'PIN_FAILED') return translate('{approverName} (PIN hatalı)', { approverName: e.approverName });
  const why = e.approvalReasons.map((r) => (APPROVAL_REASON_TEXT[r] ? translate(APPROVAL_REASON_TEXT[r]) : r)).join(', ');
  const who = e.approverName + (e.approvalMethod ? e.approvalMethod === 'PIN' ? ' · PIN' : ' · Uzaktan' : '');
  return why ? `${who} (${why})` : who;
}

function Flags({ e }: { e: OpsLogEvent }) {
  if (!e.flags.length) return null;
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label={translate('Şüpheli işaretleri')} sx={{ mt: 0.5 }}>
      {e.flags.map((f) => (
        <StatusBadge key={f.key} status="critical" label={f.label} />
      ))}
    </Stack>
  );
}

/** POS-4b: ikram maliyeti ve "geri alındı" rozeti. */
function EventExtras({ e }: { e: OpsLogEvent }) {
  const ds = useDs();
  const cost = e.cost != null ? translate('Reçete maliyeti {tutar}', { tutar: fmtMoney(e.cost) }) : e.costNote ? translate('Maliyet: {not}', { not: e.costNote.toLocaleLowerCase('tr') }) : null;
  if (!cost && !e.undoneAt) return null;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
      {cost && <Typography sx={{ fontSize: 12.5, color: ds.ink2 }}>{cost}</Typography>}
      {e.undoneAt && <StatusBadge status="locked" label={translate('Geri alındı · {tarih}', { tarih: fmtDateTime(e.undoneAt) })} />}
    </Stack>
  );
}

function ReasonText({ e }: { e: OpsLogEvent }) {
  if (!e.reason && !e.note) return <>—</>;
  return (
    <>
      {e.reason && <Box component="span" sx={{ fontWeight: 500 }}>{e.reason}</Box>}
      {e.note && (
        <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
          {e.reason ? `“${e.note}”` : e.note}
        </Typography>
      )}
    </>
  );
}

function EventTable({ rows, typeLabel }: { rows: OpsLogEvent[]; typeLabel(t: string): string }) {
  const ds = useDs();
  return (
    <TableContainer>
      <Table size="small" aria-label={translate('İşlem kayıtları')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Zaman')}</TableCell>
            <TableCell>{translate('İşlem')}</TableCell>
            <TableCell>{translate('Adisyon')}</TableCell>
            <TableCell>{translate('Personel')}</TableCell>
            <TableCell>{translate('Onaylayan')}</TableCell>
            <TableCell align="right">{translate('Tutar')}</TableCell>
            <TableCell>{translate('Sebep / açıklama')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((e) => {
            const detail = eventDetailText(e);
            return (
              <TableRow key={`${e.type}-${e.id}`} sx={{ ...(e.flags.length ? { bgcolor: ds.critSoft } : {}), ...(e.undoneAt ? { opacity: 0.7 } : {}) }}>
                <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtDateTime(e.at)}</TableCell>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>
                    {e.label || typeLabel(e.type)}
                  </Typography>
                  {detail && (
                    <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                      {detail}
                    </Typography>
                  )}
                  <EventExtras e={e} />
                  <Flags e={e} />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{ticketText(e)}</TableCell>
                <TableCell>{e.actorName}</TableCell>
                <TableCell>{approverText(e) ?? '—'}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {e.amount != null ? fmtMoney(e.amount) : '—'}
                </TableCell>
                <TableCell>
                  <ReasonText e={e} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function EventCard({ e, typeLabel }: { e: OpsLogEvent; typeLabel(t: string): string }) {
  const ds = useDs();
  const detail = eventDetailText(e);
  const approver = approverText(e);
  return (
    <Card component="li" variant="outlined" aria-label={`${e.label || typeLabel(e.type)}, ${fmtDateTime(e.at)}`} sx={{ p: 1.5, borderColor: e.flags.length ? ds.crit : undefined }}>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
        <Typography fontWeight={700}>{e.label || typeLabel(e.type)}</Typography>
        <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {e.amount != null ? fmtMoney(e.amount) : ''}
        </Typography>
      </Stack>
      {detail && (
        <Typography variant="body2" color="text.secondary">
          {detail}
        </Typography>
      )}
      <Typography variant="body2" sx={{ mt: 0.5, color: ds.ink2 }}>
        {fmtDateTime(e.at)} · {ticketText(e)}
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.25 }}>
        {e.actorName}
        {approver && <>{' '}{translate('· onay: {onaylayan}', { onaylayan: approver })}</>}
      </Typography>
      {(e.reason || e.note) && (
        <Typography variant="body2" component="div" sx={{ mt: 0.25 }}>
          <ReasonText e={e} />
        </Typography>
      )}
      <EventExtras e={e} />
      <Flags e={e} />
    </Card>
  );
}
