import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Leave, LeaveType } from '../api/types';
import { addDays, dayKey, fmtDate, LEAVE_STATUS, LEAVE_TYPE_LABEL } from '../lib/format';
import { useAccountMutation, useMyLeaves } from '../lib/queries';
import { Banner, Button, Card, Chip, ErrorBanner, Field, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

const STATUS_COLOR = { warning: colors.warning, success: colors.success, error: colors.danger, default: colors.muted } as const;

export const leaveRange = (l: Pick<Leave, 'startDate' | 'endDate' | 'days'>) =>
  l.startDate === l.endDate ? `${fmtDate(l.startDate)} (1 gün)` : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)} (${l.days} gün)`;

/** "YYYY-MM-DD" gününü bir gün ileri/geri alır. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayKey(addDays(new Date(y, m - 1, d), n));
}

/** Tarih seçici yerine gün ileri/geri düğmeleri (ek paket gerektirmez). */
export function DayStepper({ label, value, onChange, min }: { label: string; value: string; onChange: (v: string) => void; min?: string }) {
  const canBack = !min || value > min;
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: '#fff' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} bir gün önce`}
          disabled={!canBack}
          onPress={() => onChange(shiftDay(value, -1))}
          style={{ padding: 10, opacity: canBack ? 1 : 0.3 }}
        >
          <Text style={{ fontSize: 18, color: colors.primary }}>‹</Text>
        </Pressable>
        <Text accessibilityLabel={`${label}: ${fmtDate(value)}`} style={{ flex: 1, textAlign: 'center', color: colors.text }}>
          {fmtDate(value)}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} bir gün sonra`} onPress={() => onChange(shiftDay(value, 1))} style={{ padding: 10 }}>
          <Text style={{ fontSize: 18, color: colors.primary }}>›</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function LeaveScreen() {
  const leaves = useMyLeaves();
  const today = dayKey(new Date());
  const [type, setType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const create = useAccountMutation((api, body: object) => api.post<Leave>('/leaves', body), ['leaves-mine']);
  const cancel = useAccountMutation((api, id: string) => api.post<Leave>(`/leaves/${id}/cancel`), ['leaves-mine']);

  function submit() {
    setSent(false);
    create.mutate(
      { type, startDate, endDate, note: note.trim() || undefined },
      {
        onSuccess: () => {
          setSent(true);
          setNote('');
        },
      },
    );
  }

  return (
    <Screen refreshing={leaves.isRefetching} onRefresh={() => void leaves.refetch()}>
      <Card>
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>İzin türü</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space(2) }}>
          {(Object.keys(LEAVE_TYPE_LABEL) as LeaveType[]).map((t) => {
            const active = t === type;
            return (
              <Pressable
                key={t}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => setType(t)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? colors.primary : colors.border,
                  backgroundColor: active ? colors.primary : '#fff',
                  marginRight: 8,
                  marginBottom: 8,
                }}
              >
                <Text style={{ color: active ? '#fff' : colors.text }}>{LEAVE_TYPE_LABEL[t]}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', marginBottom: space(2) }}>
          <DayStepper
            label="Başlangıç"
            value={startDate}
            onChange={(v) => {
              setStart(v);
              if (v > endDate) setEnd(v);
            }}
          />
          <View style={{ width: space(1.5) }} />
          <DayStepper label="Bitiş" value={endDate} onChange={setEnd} min={startDate} />
        </View>
        <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} multiline />
        <ErrorBanner error={create.error} />
        {sent ? <Banner tone="success">Talebiniz gönderildi. Onaylanınca burada görürsünüz.</Banner> : null}
        <Button title="Talep gönder" onPress={submit} disabled={endDate < startDate} loading={create.isPending} />
      </Card>

      <SectionTitle>Taleplerim</SectionTitle>
      <ErrorBanner error={leaves.error ?? cancel.error} />
      {leaves.isPending ? (
        <Loading />
      ) : (leaves.data ?? []).length === 0 ? (
        <Text style={{ color: colors.muted }}>Henüz talep yok.</Text>
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {leaves.data!.map((l, i) => {
            const s = LEAVE_STATUS[l.status];
            return (
              <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={{ color: colors.text, marginRight: 8 }}>{LEAVE_TYPE_LABEL[l.type]}</Text>
                    <Chip label={s.label} color={STATUS_COLOR[s.color]} />
                  </View>
                  <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
                    {leaveRange(l)}
                    {l.decisionNote ? ` · ${l.decisionNote}` : ''}
                  </Text>
                </View>
                {l.status === 'PENDING' ? <Button tone="plain" title="Geri çek" onPress={() => cancel.mutate(l.id)} disabled={cancel.isPending} /> : null}
              </View>
            );
          })}
        </Card>
      )}
    </Screen>
  );
}
