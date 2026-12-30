/**
 * Vardiya planının haftalık özeti: planlı saat, maliyet, beklenen ciro,
 * haftalık sınırı aşanlar, ücreti eksik olanlar ve saat saat kapsama.
 * Veri tek uçtan gelir (GET /shifts/week-summary); maliyet ve ciro yalnız
 * yetkisi olana döner, yoksa bu parçalar gösterilmez.
 */
import { Alert, Box, Button, Chip, Grid, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { Shift, ShiftWeekSummary, StaffPerson } from '../../api/types';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { saveBlob } from '../../lib/download';
import { dayKey, fmtDate, fmtMoney, fmtPct, LEAVE_TYPE_LABEL, timeOf, fmtNumber } from '../../lib/format';
import { Bar, Row, SimpleTable } from './SalesInsights';
import { t as translate, tx, currentLocale } from '../../i18n';

export type WeekSummary = ShiftWeekSummary;
type Leave = ShiftWeekSummary['leaves'][number];

const WEEKDAY_SHORT = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
const hh = (h: number) => String(h).padStart(2, '0');

/** "7,5 sa" */
export const minutesText = (m: number) => translate('{saat} sa', { saat: fmtNumber(Math.round((m / 60) * 10) / 10, 1) });

/** Kişinin o günkü hafta tatili ya da resmi tatili (40. aşama). */
export function offDayOn(summary: WeekSummary | undefined, membershipId: string, day: string) {
  return (summary?.offDays ?? []).find((o) => o.membershipId === membershipId && o.day === day);
}

/** Kişinin o günkü izni (onaylı önce). */
export function leaveOn(summary: WeekSummary | undefined, membershipId: string, day: string): Leave | undefined {
  const list = (summary?.leaves ?? []).filter((l) => l.membershipId === membershipId && l.days.includes(day));
  return list.find((l) => l.status === 'APPROVED') ?? list[0];
}

export function LeaveBadge({ leave }: { leave: Leave }) {
  const approved = leave.status === 'APPROVED';
  const hours = leave.startTime && leave.endTime ? ` ${leave.startTime}–${leave.endTime}` : '';
  const paid = leave.paid === undefined ? '' : leave.paid ? translate(' · ücretli') : translate(' · ücretsiz');
  return (
    <Chip
      size="small"
      variant={approved ? 'filled' : 'outlined'}
      label={`${approved ? translate('İzinli') : translate('İzin talebi')}${hours}`}
      title={`${translate(LEAVE_TYPE_LABEL[leave.type])}${paid} · ${fmtDate(leave.startDate)}${leave.endDate !== leave.startDate ? ` – ${fmtDate(leave.endDate)}` : ''}${leave.assigned ? translate(' · yönetici atadı') : ''}${approved ? '' : translate(' · onay bekliyor')}`}
      sx={{ height: 20, fontSize: 11, fontWeight: 600 }}
    />
  );
}

/** Haftanın dört rakamı: planlı saat, maliyet, beklenen ciro, oran. */
export function WeekTiles({ summary }: { summary: WeekSummary }) {
  const t = summary.totals;
  const limitText = summary.weeklyLimitMinutes ? minutesText(summary.weeklyLimitMinutes) : null;
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 'grow' }}>
        <StatTile label={translate('Planlı saat')} value={minutesText(t.plannedMinutes)} note={translate('{n} kişi', { n: summary.people.filter((p) => p.shiftCount > 0).length })} />
      </Grid>
      {summary.costVisible && (
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile
            label={translate('Planlanan maliyet')}
            value={fmtMoney(t.plannedCost ?? 0)}
            note={summary.missingRates.length ? translate('{n} kişinin ücreti yok', { n: summary.missingRates.length }) : translate('tanımlı ücretlerle')}
          />
        </Grid>
      )}
      {summary.salesVisible && (
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile
            label={translate('Beklenen ciro')}
            value={t.expectedNet === null ? '–' : fmtMoney(t.expectedNet)}
            note={t.expectedNet === null ? translate('geçmiş satış yok') : translate('son {lookbackWeeks} haftanın aynı günleri', { lookbackWeeks: summary.lookbackWeeks })}
          />
        </Grid>
      )}
      {summary.costVisible && summary.salesVisible && (
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile label={translate('Maliyet / ciro')} value={t.ratio === null ? '–' : fmtPct(t.ratio)} note={translate('planlanan maliyet, beklenen ciroya göre')} />
        </Grid>
      )}
      {limitText && (
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile
            label={translate('{limitText} sınırını aşan', { limitText })}
            value={t.overLimit}
            trend={t.overLimit ? 'bad' : 'good'}
            change={t.overLimit ? translate('fazla mesai') : undefined}
            note={t.overLimit ? undefined : translate('kimse aşmıyor')}
          />
        </Grid>
      )}
    </Grid>
  );
}

/** Haftalık sınırı aşanlar ve ücreti eksik olanlar. */
export function WeekAlerts({ summary }: { summary: WeekSummary }) {
  const navigate = useNavigate();
  const over = summary.people.filter((p) => p.overLimit);
  return (
    <>
      {over.length > 0 && summary.weeklyLimitMinutes !== null && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('Haftalık {sinir} sınırını aşan plan: {kisiler}. Aşan süre fazla mesai sayılır.', { sinir: minutesText(summary.weeklyLimitMinutes), kisiler: over.map((p) => `${p.personName} ${minutesText(p.weekMinutes)}`).join(', ') })}
        </Alert>
      )}
      {summary.costVisible && summary.missingRates.length > 0 && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => navigate('/panel/kisiler')}>
              {translate('Ücret gir')}
            </Button>
          }
        >
          {translate('Ücreti girilmediği için maliyete katılmayanlar: {kisiler}.', { kisiler: summary.missingRates.map((p) => p.personName).join(', ') })}
        </Alert>
      )}
    </>
  );
}

type HourRow = { hour: number; people: number; expected: number | null; perHead: number | null; status: 'critical' | 'behind' | 'info' | null };

/** Bir günün saatleri: planlı kişi ve beklenen ciro; boş ve yoğun saatler işaretli. */
export function coverageRows(day: WeekSummary['days'][number]): HourRow[] {
  const exp = day.expectedHours;
  let first = 24;
  let last = -1;
  for (let h = 0; h < 24; h++) {
    if (day.coverage[h] > 0 || (exp && exp[h] > 0)) {
      first = Math.min(first, h);
      last = Math.max(last, h);
    }
  }
  if (last < 0) return [];
  const staffed = Array.from({ length: 24 }, (_, h) => h).filter((h) => day.coverage[h] > 0 && exp && exp[h] > 0);
  const avgPerHead = staffed.length ? staffed.reduce((a, h) => a + exp![h] / day.coverage[h], 0) / staffed.length : 0;
  const rows: HourRow[] = [];
  for (let h = first; h <= last; h++) {
    const people = day.coverage[h];
    const expected = exp ? exp[h] : null;
    const perHead = expected !== null && people > 0 ? Math.round(expected / people) : null;
    let status: HourRow['status'] = null;
    if (expected !== null && expected > 0 && people === 0) status = 'critical';
    else if (perHead !== null && avgPerHead > 0 && perHead > avgPerHead * 1.5) status = 'behind';
    else if (expected !== null && expected <= 0 && people > 0 && day.basisDays > 0) status = 'info';
    rows.push({ hour: h, people, expected, perHead, status });
  }
  return rows;
}

const STATUS_TEXT = { critical: tx('Kimse yok'), behind: tx('Yoğun, kişi az'), info: tx('Satış beklenmiyor') } as const;

/** Saat saat kapsama: plandaki kişi sayısı beklenen yoğunlukla yan yana. */
export function CoveragePanel({ summary, initialDay }: { summary: WeekSummary; initialDay?: string }) {
  const pick = () => {
    if (initialDay && summary.days.some((d) => d.date === initialDay)) return initialDay;
    return (summary.days.find((d) => d.plannedMinutes > 0) ?? summary.days[0]).date;
  };
  const [date, setDate] = useState(pick);
  useEffect(() => {
    if (!summary.days.some((d) => d.date === date)) setDate(pick());
    // Hafta değişince seçili gün yeniden seçilir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.weekStart]);
  const day = summary.days.find((d) => d.date === date) ?? summary.days[0];
  const rows = useMemo(() => coverageRows(day), [day]);
  const maxExpected = Math.max(0, ...rows.map((r) => r.expected ?? 0));
  const flagged = rows.filter((r) => r.status === 'critical' || r.status === 'behind');
  const withSales = summary.salesVisible && day.expectedHours !== null;

  return (
    <SectionCard
      title={translate('Saat saat kapsama')}
      subtitle={
        withSales
          ? translate('Plandaki kişi sayısı, son {lookbackWeeks} haftanın aynı gününe göre beklenen ciroyla yan yana ({basisDays} gün).', { lookbackWeeks: summary.lookbackWeeks, basisDays: day.basisDays })
          : translate('Her saatte en az yarım saat işte olan kişi sayısı.')
      }
    >
      <ToggleButtonGroup
        exclusive
        size="small"
        value={date}
        onChange={(_, v) => v && setDate(v)}
        aria-label={translate('Gün seç')}
        sx={{ mb: 2, flexWrap: 'wrap' }}
      >
        {summary.days.map((d, i) => (
          <ToggleButton key={d.date} value={d.date} aria-label={fmtDate(d.date)}>
            {translate(WEEKDAY_SHORT[i])} {Number(d.date.slice(8))}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {withSales && flagged.length > 0 && (
        <Alert severity={flagged.some((r) => r.status === 'critical') ? 'warning' : 'info'} icon={false} sx={{ mb: 2 }}>
          {flagged
            .slice(0, 4)
            .map((r) => `${hh(r.hour)}:00 ${translate(STATUS_TEXT[r.status as 'critical' | 'behind']).toLocaleLowerCase(currentLocale())}`)
            .join(', ')}
          {flagged.length > 4 ? translate(' ve {n} saat daha', { n: flagged.length - 4 }) : ''}.
        </Alert>
      )}
      <SimpleTable
        label={translate('Saat saat kapsama')}
        empty={rows.length === 0}
        emptyText={translate('Bu gün için vardiya ya da geçmiş satış yok.')}
        head={withSales ? [translate('Saat'), translate('Planlı kişi'), translate('Beklenen ciro'), '', translate('Kişi başı'), translate('Durum')] : [translate('Saat'), translate('Planlı kişi')]}
      >
        {rows.map((r) => (
          <Row
            key={r.hour}
            cells={
              withSales
                ? [
                    `${hh(r.hour)}:00–${hh(r.hour + 1)}:00`,
                    r.people,
                    r.expected === null ? '–' : fmtMoney(r.expected),
                    <Bar key="b" value={r.expected ?? 0} max={maxExpected} width={120} />,
                    r.perHead === null ? '–' : fmtMoney(r.perHead),
                    r.status ? <StatusBadge key="s" status={r.status} label={translate(STATUS_TEXT[r.status])} /> : '',
                  ]
                : [`${hh(r.hour)}:00–${hh(r.hour + 1)}:00`, r.people]
            }
          />
        ))}
      </SimpleTable>
    </SectionCard>
  );
}

/** Haftanın vardiya listesi (CSV, Excel'de açılır). */
export function shiftsCsv(shifts: Shift[], people: StaffPerson[], summary?: WeekSummary): string {
  const role = new Map(people.map((p) => [p.membershipId, p.roleName]));
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [[translate('Kişi'), translate('Görev'), translate('Gün'), translate('Başlangıç'), translate('Bitiş'), translate('Saat'), translate('Not')].join(';')];
  const sorted = [...shifts].sort((a, b) => a.personName.localeCompare(b.personName, 'tr') || a.startsAt.localeCompare(b.startsAt));
  for (const s of sorted) {
    const hours = (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000;
    lines.push(
      [s.personName, role.get(s.membershipId) ?? '', fmtDate(dayKey(new Date(s.startsAt))), timeOf(s.startsAt), timeOf(s.endsAt), hours.toLocaleString(currentLocale()), s.note ?? '']
        .map(esc)
        .join(';'),
    );
  }
  for (const l of summary?.leaves ?? []) {
    lines.push([l.personName, role.get(l.membershipId) ?? '', l.days.map((d) => fmtDate(d)).join(', '), '', '', '', `${translate(LEAVE_TYPE_LABEL[l.type])}${l.status === 'PENDING' ? translate(' (onay bekliyor)') : ''}`].map(esc).join(';'));
  }
  return `﻿${lines.join('\n')}\n`;
}

export function downloadShiftsCsv(shifts: Shift[], people: StaffPerson[], weekStart: string, branchName: string, summary?: WeekSummary) {
  const safe = branchName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLocaleLowerCase('tr') || 'sube';
  saveBlob(new Blob([shiftsCsv(shifts, people, summary)], { type: 'text/csv;charset=utf-8' }), `vardiya-plani_${safe}_${weekStart}.csv`);
}

/** Kişi satırındaki haftalık saat: sınırı aşan uyarı tonunda. */
export function PersonHours({ hours, person, limitMinutes }: { hours: number; person?: WeekSummary['people'][number]; limitMinutes: number | null }) {
  const own = translate('{saat} sa', { saat: fmtNumber(Math.round(hours * 10) / 10, 1) });
  const other = person && person.weekMinutes !== person.branchMinutes ? translate(' (tüm şubeler {saat})', { saat: minutesText(person.weekMinutes) }) : '';
  if (person?.overLimit && limitMinutes !== null) {
    return (
      <Box component="span" sx={(t) => ({ color: dsOf(t).crit, fontWeight: 600 })} title={translate('Haftalık sınır {sinir}; aşan süre fazla mesai sayılır.', { sinir: minutesText(limitMinutes) })}>
        {own}
        {other} {translate('· sınır aşıldı')}
      </Box>
    );
  }
  return (
    <Box component="span">
      {own}
      {other}
    </Box>
  );
}
