/**
 * Haftalık özetim (53. aşama): kişinin çalıştığı süre, vardiyaları, geç
 * kalmaları ve görevleri; önceki haftayla karşılaştırma. Pazartesi sabahı
 * giden bildirim bu sayfayı geçen haftayla açar.
 */
import { Alert, Box, Card, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { fmtTl } from '../../lib/bonus';
import { fmtDuration } from '../../lib/format';
import { isWeekParam, shortDay, useWeeklySummary, weekdayOf, weekLabel, workedChange, type WeeklySummary } from './weeklySummary';
import { StaffShell } from './StaffShell';
import { t as translate } from '../../i18n';

function Figure({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box role="group" aria-label={`${label}: ${value}`} sx={{ minWidth: 140, flex: '1 1 40%' }}>
      <Typography variant="h6" component="p" sx={{ color }}>
        {value}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}

function Summary({ s }: { s: WeeklySummary }) {
  const a = s.attendance;
  const t = s.tasks;
  const change = a ? workedChange(a.workedMinutes, s.previous?.workedMinutes) : null;
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h2">
        {shortDay(s.weekStart)} – {shortDay(s.weekEnd)}
      </Typography>
      {!s.complete && <Alert severity="info">{translate('Hafta sürüyor; rakamlar şu ana kadarki durumu gösterir.')}</Alert>}
      {!s.hasActivity && <EmptyState title={translate('Bu hafta kayıt yok')} text={translate('Bu hafta için vardiya, giriş-çıkış ya da görev bulunamadı.')} />}
      {(a || s.shifts) && (
        <Card component="section" aria-label={translate('Çalışma')} sx={{ p: 2 }}>
          <Typography fontWeight={600} sx={{ mb: 1 }}>
            {translate('Çalışma')}
          </Typography>
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={2}>
            {a && <Figure label={translate('Çalışılan süre')} value={fmtDuration(a.workedMinutes)} />}
            {s.shifts && <Figure label={translate('Planlanan ({count} vardiya)', { count: s.shifts.count })} value={fmtDuration(s.shifts.plannedMinutes)} />}
            {a && <Figure label={translate('Çalışılan gün')} value={String(a.daysWorked)} />}
            {a && <Figure label={translate('Geç kalma')} value={a.lateCount ? translate('{n} kez', { n: a.lateCount }) : translate('Yok')} color={a.lateCount ? 'warning.main' : 'success.main'} />}
            {a && a.absentCount > 0 && <Figure label={translate('Gelinmeyen vardiya')} value={String(a.absentCount)} color="error.main" />}
            {a && a.onLeaveCount > 0 && <Figure label={translate('İzinli gün')} value={String(a.onLeaveCount)} />}
            {a && a.breakCount > 0 && <Figure label={translate('Mola')} value={fmtDuration(a.breakMinutes)} />}
          </Stack>
          {change && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {change}
            </Typography>
          )}
          {a && a.missingClockOut > 0 && (
            <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>
              {translate('{n} kayıtta çıkış yapılmamış; yöneticiniz düzeltebilir.', { n: a.missingClockOut })}
            </Typography>
          )}
        </Card>
      )}
      {(a || s.shifts) && (
        <Card component="section" aria-label={translate('Günler')} sx={{ p: 2 }}>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Gün')}</TableCell>
                  <TableCell>{translate('Çalışılan')}</TableCell>
                  <TableCell>{translate('Planlanan')}</TableCell>
                  <TableCell>{translate('Not')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.days.map((d) => (
                  <TableRow key={d.date}>
                    <TableCell>
                      {weekdayOf(d.date)} {shortDay(d.date)}
                    </TableCell>
                    <TableCell>{d.workedMinutes ? fmtDuration(d.workedMinutes) : '–'}</TableCell>
                    <TableCell>{d.plannedMinutes ? fmtDuration(d.plannedMinutes) : '–'}</TableCell>
                    <TableCell>
                      {d.onLeave ? (
                        <Chip size="small" label={translate('İzinli')} />
                      ) : d.absent ? (
                        <Chip size="small" color="error" label={translate('Gelinmedi')} />
                      ) : d.late ? (
                        <Chip size="small" color="warning" label={translate('Geç kalındı')} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {t && (
        <Card component="section" aria-label={translate('Görevler')} sx={{ p: 2 }}>
          <Typography fontWeight={600} sx={{ mb: 1 }}>
            {translate('Görevler')}
          </Typography>
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={2}>
            <Figure label={translate('Tamamladığım')} value={String(t.completedByMe)} />
            <Figure label={translate('Bana verilen')} value={String(t.assigned)} />
            {t.completionRate !== null && <Figure label={translate('Tamamlanma')} value={`%${t.completionRate}`} />}
            {t.overdueOpen > 0 && <Figure label={translate('Geciken açık görev')} value={String(t.overdueOpen)} color="error.main" />}
            {t.averageRating !== null && <Figure label={translate('Ortalama puan ({ratedCount} değerlendirme)', { ratedCount: t.ratedCount })} value={`${t.averageRating} / 5`} />}
          </Stack>
        </Card>
      )}
      {s.bonus && s.bonus.plans.length > 0 && (
        <Card component="section" aria-label={translate('Prim')} sx={{ p: 2 }}>
          <Typography fontWeight={600} sx={{ mb: 1 }}>
            {translate('Prim')}
          </Typography>
          {s.bonus.plans.map((p) => (
            <Box key={p.id} sx={{ py: 0.5 }}>
              <Typography fontWeight={600}>{p.name}</Typography>
              <Typography variant="body2" color="text.secondary">
                {[p.periodLabel, p.label, p.amount !== null ? fmtTl(p.amount) : p.points !== null ? translate('{n} puan', { n: p.points }) : null].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
          ))}
          <Typography variant="caption" color="text.secondary">
            {translate('Prim dönemin tamamına göre hesaplanır; bu hafta ile sınırlı değildir.')}
          </Typography>
        </Card>
      )}
    </Stack>
  );
}

export function WeeklySummaryPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('hafta');
  const week = isWeekParam(raw) ? raw : undefined;
  const q = useWeeklySummary(week);
  const data = q.data;
  return (
    <StaffShell title={translate('Haftalık özetim')}>
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.isPending ? (
        <Loading />
      ) : (
        data && (
          <Stack spacing={2}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={data.weekStart}
              onChange={(_, v: string | null) => v && setParams({ hafta: v }, { replace: true })}
              aria-label={translate('Hafta')}
              sx={{ flexWrap: 'wrap' }}
            >
              {data.weeks.map((w) => (
                <ToggleButton key={w} value={w}>
                  {weekLabel(w, data.currentWeek)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <Summary s={data} />
          </Stack>
        )
      )}
    </StaffShell>
  );
}
