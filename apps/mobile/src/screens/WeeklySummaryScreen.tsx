import { useState } from 'react';
import { Text, View } from 'react-native';

import type { WeeklySummary } from '../api/types';
import { fmtTl } from '../lib/bonus';
import { addDays, dayKey, fmtDuration } from '../lib/format';
import { useWeeklySummary } from '../lib/queries';
import { Banner, Card, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { ChoiceChips } from './manager/TeamTasksScreen';

function localDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const shortFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('tr-TR', { weekday: 'short' });

/** Hafta seçicideki ad: "Bu hafta", "Geçen hafta" ya da "7 Ara haftası". */
export function weekLabel(week: string, currentWeek: string): string {
  if (week === currentWeek) return 'Bu hafta';
  if (week === dayKey(addDays(localDay(currentWeek), -7))) return 'Geçen hafta';
  return `${shortFmt.format(localDay(week))} haftası`;
}

/** "7 Ara – 13 Ara" */
export function weekRange(s: Pick<WeeklySummary, 'weekStart' | 'weekEnd'>): string {
  return `${shortFmt.format(localDay(s.weekStart))} – ${shortFmt.format(localDay(s.weekEnd))}`;
}

/** Önceki haftayla fark: "+2 sa 30 dk", "-45 dk" ya da null. */
export function workedChange(now: number, before: number | null | undefined): string | null {
  if (before === null || before === undefined) return null;
  const diff = now - before;
  if (diff === 0) return 'Önceki haftayla aynı';
  return `Önceki haftaya göre ${diff > 0 ? '+' : '-'}${fmtDuration(Math.abs(diff))}`;
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ width: '50%', paddingVertical: space(1) }}>
      <Text style={{ color: tone ?? colors.text, fontSize: 20, fontWeight: '700' }}>{value}</Text>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

export function WeeklySummaryBody({ s, week, onWeek }: { s: WeeklySummary; week: string; onWeek: (w: string) => void }) {
  const a = s.attendance;
  const t = s.tasks;
  const change = a ? workedChange(a.workedMinutes, s.previous?.workedMinutes) : null;
  return (
    <>
      <ChoiceChips label="Hafta" value={week} onChange={onWeek} items={s.weeks.map((w) => ({ key: w, label: weekLabel(w, s.currentWeek) }))} />
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: space(1) }}>
        {weekRange(s)}
      </Text>
      {!s.complete ? <Banner tone="info">Hafta sürüyor; rakamlar şu ana kadarki durumu gösterir.</Banner> : null}
      {!s.hasActivity ? <Empty title="Bu hafta kayıt yok" text="Bu hafta için vardiya, giriş-çıkış ya da görev bulunamadı." /> : null}

      {a || s.shifts ? (
        <Card>
          <SectionTitle>Çalışma</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {a ? <Figure label="Çalışılan süre" value={fmtDuration(a.workedMinutes)} /> : null}
            {s.shifts ? <Figure label={`Planlanan (${s.shifts.count} vardiya)`} value={fmtDuration(s.shifts.plannedMinutes)} /> : null}
            {a ? <Figure label="Çalışılan gün" value={String(a.daysWorked)} /> : null}
            {a ? <Figure label="Geç kalma" value={a.lateCount ? `${a.lateCount} kez` : 'Yok'} tone={a.lateCount ? colors.warning : colors.success} /> : null}
            {a && a.absentCount ? <Figure label="Gelinmeyen vardiya" value={String(a.absentCount)} tone={colors.danger} /> : null}
            {a && a.onLeaveCount ? <Figure label="İzinli gün" value={String(a.onLeaveCount)} /> : null}
            {a && a.breakCount ? <Figure label="Mola" value={fmtDuration(a.breakMinutes)} /> : null}
          </View>
          {change ? <Text style={{ color: colors.muted, fontSize: 13 }}>{change}</Text> : null}
          {a && a.missingClockOut ? (
            <Text style={{ color: colors.warning, fontSize: 13, marginTop: 4 }}>{a.missingClockOut} kayıtta çıkış yapılmamış; yöneticiniz düzeltebilir.</Text>
          ) : null}
        </Card>
      ) : null}

      {a || s.shifts ? (
        <Card accessibilityLabel="Günler">
          <SectionTitle>Günler</SectionTitle>
          {s.days.map((d) => {
            const note = d.onLeave ? 'İzinli' : d.absent ? 'Gelinmedi' : d.late ? 'Geç kalındı' : null;
            return (
              <View key={d.date} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                <Text style={{ width: 92, color: colors.text }}>
                  {weekdayFmt.format(localDay(d.date))} {shortFmt.format(localDay(d.date))}
                </Text>
                <Text style={{ flex: 1, color: colors.text }}>
                  {d.workedMinutes ? fmtDuration(d.workedMinutes) : '–'}
                  {d.plannedMinutes ? <Text style={{ color: colors.muted }}> / {fmtDuration(d.plannedMinutes)}</Text> : null}
                </Text>
                {note ? <Text style={{ color: d.absent ? colors.danger : d.late ? colors.warning : colors.muted, fontSize: 13 }}>{note}</Text> : null}
              </View>
            );
          })}
        </Card>
      ) : null}

      {t ? (
        <Card>
          <SectionTitle>Görevler</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <Figure label="Tamamladığım" value={String(t.completedByMe)} />
            <Figure label="Bana verilen" value={String(t.assigned)} />
            {t.completionRate !== null ? <Figure label="Tamamlanma" value={`%${t.completionRate}`} /> : null}
            {t.overdueOpen ? <Figure label="Geciken açık görev" value={String(t.overdueOpen)} tone={colors.danger} /> : null}
            {t.averageRating !== null ? <Figure label={`Ortalama puan (${t.ratedCount} değerlendirme)`} value={`${t.averageRating} / 5`} /> : null}
          </View>
        </Card>
      ) : null}

      {s.bonus && s.bonus.plans.length ? (
        <Card>
          <SectionTitle>Prim</SectionTitle>
          {s.bonus.plans.map((p) => (
            <View key={p.id} style={{ paddingVertical: 4 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>{p.name}</Text>
              <Text style={{ color: colors.muted, fontSize: 13 }}>
                {[p.periodLabel, p.label, p.amount !== null ? fmtTl(p.amount) : p.points !== null ? `${p.points} puan` : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ))}
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>Prim dönemin tamamına göre hesaplanır; bu hafta ile sınırlı değildir.</Text>
        </Card>
      ) : null}
    </>
  );
}

/** Haftalık özetim: personel ve yönetici için kendi haftası. */
export function WeeklySummaryScreen({ week }: { week?: string }) {
  const [picked, setPicked] = useState<string | undefined>(week);
  const q = useWeeklySummary(picked);
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <ErrorBanner error={q.error} />
      {q.isPending ? <Loading /> : q.data ? <WeeklySummaryBody s={q.data} week={q.data.weekStart} onWeek={setPicked} /> : null}
    </Screen>
  );
}
