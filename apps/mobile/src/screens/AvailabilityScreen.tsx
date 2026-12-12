import { useState } from 'react';
import { Text, View } from 'react-native';

import type { AvailabilityKind, AvailabilitySlot, MyAvailability } from '../api/types';
import {
  checkRange,
  KIND_LABEL,
  NEW_RANGE,
  RangeDraft,
  rangeText,
  WeekDraft,
  weekDraftFrom,
  weeklySlotsFrom,
  WEEKDAYS,
  WHOLE_DAY_UNAVAILABLE,
} from '../lib/availability';
import { dayKey, fmtDate } from '../lib/format';
import { useAccountMutation, useMyAvailability } from '../lib/queries';
import { Banner, Button, Card, Chip, ErrorBanner, Field, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { DayStepper } from './LeaveScreen';
import { ChoiceChips } from './manager/TeamTasksScreen';

const KINDS: { key: AvailabilityKind; label: string }[] = [
  { key: 'AVAILABLE', label: KIND_LABEL.AVAILABLE },
  { key: 'UNAVAILABLE', label: KIND_LABEL.UNAVAILABLE },
];
const KIND_COLOR: Record<AvailabilityKind, string> = { AVAILABLE: colors.success, UNAVAILABLE: colors.danger };
const INVALIDATE = ['availability-mine', 'open-shifts-available'];

/** Bir günün aralıkları: tür, saatler, not; aralık ekle/sil ve "tüm gün uygun değilim". */
function DayEditor({ label, ranges, onChange }: { label: string; ranges: RangeDraft[]; onChange: (r: RangeDraft[]) => void }) {
  const set = (i: number, patch: Partial<RangeDraft>) => onChange(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const wholeDayOff = ranges.length === 1 && ranges[0].kind === 'UNAVAILABLE' && ranges[0].start === '00:00' && ranges[0].end === '24:00';
  return (
    <Card accessibilityLabel={label} style={{ marginBottom: space(1.5) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>{label}</Text>
        {wholeDayOff ? <Chip label="Tüm gün uygun değil" color={colors.danger} /> : null}
      </View>
      {ranges.length === 0 ? <Text style={{ color: colors.muted, marginTop: 4 }}>Bilgi verilmedi</Text> : null}
      {ranges.map((r, i) => {
        const name = ranges.length > 1 ? `${label} ${i + 1}. aralık` : label;
        return (
          <View key={i} style={{ marginTop: space(1.5), paddingTop: i ? space(1) : 0, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
            <ChoiceChips label={`${name} türü`} value={r.kind} onChange={(kind) => set(i, { kind })} items={KINDS} />
            <View style={{ flexDirection: 'row', gap: space(1) }}>
              <View style={{ flex: 1 }}>
                <Field
                  label="Başlangıç"
                  accessibilityLabel={`${name} başlangıç`}
                  value={r.start}
                  onChangeText={(start) => set(i, { start })}
                  placeholder="09:00"
                  maxLength={5}
                  keyboardType="numbers-and-punctuation"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Bitiş"
                  accessibilityLabel={`${name} bitiş`}
                  value={r.end}
                  onChangeText={(end) => set(i, { end })}
                  placeholder="17:00"
                  maxLength={5}
                  keyboardType="numbers-and-punctuation"
                />
              </View>
            </View>
            <Field label="Not (isteğe bağlı)" accessibilityLabel={`${name} notu`} value={r.note} onChangeText={(note) => set(i, { note })} maxLength={120} placeholder="Ör. Okul" />
            <View style={{ alignItems: 'flex-end' }}>
              <Button tone="plain" title="Aralığı sil" onPress={() => onChange(ranges.filter((_, j) => j !== i))} />
            </View>
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space(1) }}>
        <Button tone="plain" title="Aralık ekle" onPress={() => onChange([...ranges, { ...NEW_RANGE }])} />
        {!wholeDayOff ? <Button tone="plain" title="Tüm gün uygun değilim" onPress={() => onChange([{ ...WHOLE_DAY_UNAVAILABLE }])} /> : null}
      </View>
    </Card>
  );
}

/** Haftalık müsaitlik: günlere göre düzenlenir, Kaydet hepsini birden değiştirir. */
function WeeklyEditor({ initial }: { initial: AvailabilitySlot[] }) {
  const [draft, setDraft] = useState<WeekDraft>(() => weekDraftFrom(initial));
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: { slots: unknown[] }) => api.put<MyAvailability>('/availability/mine/weekly', body), INVALIDATE);

  const submit = () => {
    setFormError(null);
    setSaved(false);
    const r = weeklySlotsFrom(draft);
    if (r.error) return setFormError(r.error);
    save.mutate({ slots: r.slots! }, { onSuccess: (res) => (setDraft(weekDraftFrom(res.weekly)), setSaved(true)) });
  };

  return (
    <>
      {WEEKDAYS.map((w) => (
        <DayEditor
          key={w.day}
          label={w.label}
          ranges={draft[w.day] ?? []}
          onChange={(ranges) => {
            setSaved(false);
            setDraft((d) => ({ ...d, [w.day]: ranges }));
          }}
        />
      ))}
      {formError ? <Banner tone="error">{formError}</Banner> : null}
      <ErrorBanner error={save.error} />
      {saved ? <Banner tone="success">Haftalık müsaitliğiniz kaydedildi.</Banner> : null}
      <Button large title="Kaydet" loading={save.isPending} onPress={submit} />
    </>
  );
}

/** Tek seferlik kayıt ekleme: tarih, tür, tüm gün ya da saat aralığı, not. */
function OneOffForm() {
  const today = dayKey(new Date());
  const [date, setDate] = useState(today);
  const [kind, setKind] = useState<AvailabilityKind>('UNAVAILABLE');
  const [span, setSpan] = useState<'DAY' | 'RANGE'>('DAY');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const add = useAccountMutation((api, body: object) => api.post<MyAvailability>('/availability/mine/dates', body), INVALIDATE);

  const submit = () => {
    setFormError(null);
    let range = { start: '00:00', end: '24:00' };
    if (span === 'RANGE') {
      const t = checkRange(start, end);
      if (t.error) return setFormError(t.error);
      range = { start: t.start!, end: t.end! };
    }
    add.mutate(
      { date, kind, ...range, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          setNote('');
          setStart('');
          setEnd('');
        },
      },
    );
  };

  return (
    <Card style={{ marginTop: space(1) }} accessibilityLabel="Tek seferlik kayıt ekle">
      <View style={{ flexDirection: 'row', marginBottom: space(1.5) }}>
        <DayStepper label="Tarih" value={date} onChange={setDate} min={today} />
      </View>
      <ChoiceChips label="Tek seferlik tür" value={kind} onChange={setKind} items={KINDS} />
      <ChoiceChips
        label="Süre"
        value={span}
        onChange={setSpan}
        items={[
          { key: 'DAY', label: 'Tüm gün' },
          { key: 'RANGE', label: 'Saat aralığı' },
        ]}
      />
      {span === 'RANGE' ? (
        <View style={{ flexDirection: 'row', gap: space(1) }}>
          <View style={{ flex: 1 }}>
            <Field label="Başlangıç" accessibilityLabel="Tek seferlik başlangıç" value={start} onChangeText={setStart} placeholder="09:00" maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Bitiş" accessibilityLabel="Tek seferlik bitiş" value={end} onChangeText={setEnd} placeholder="17:00" maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
        </View>
      ) : null}
      <Field label="Not (isteğe bağlı)" accessibilityLabel="Tek seferlik not" value={note} onChangeText={setNote} maxLength={120} placeholder="Ör. Hastane randevusu" />
      {formError ? <Banner tone="error">{formError}</Banner> : null}
      <ErrorBanner error={add.error} />
      <Button title="Ekle" loading={add.isPending} onPress={submit} />
    </Card>
  );
}

function OneOffRow({ slot, first }: { slot: AvailabilitySlot; first: boolean }) {
  const remove = useAccountMutation((api, id: string) => api.del<MyAvailability>(`/availability/mine/${id}`), INVALIDATE);
  return (
    <View
      accessibilityLabel={`${fmtDate(slot.date!)} ${rangeText(slot)}`}
      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space(1.5), borderTopWidth: first ? 0 : 1, borderColor: colors.border }}
    >
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={{ color: colors.text, fontWeight: '600', marginRight: 8 }}>
            {fmtDate(slot.date!)} · {rangeText(slot)}
          </Text>
          <Chip label={KIND_LABEL[slot.kind]} color={KIND_COLOR[slot.kind]} />
        </View>
        {slot.note ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{slot.note}</Text> : null}
        <ErrorBanner error={remove.error} />
      </View>
      <Button tone="plain" title="Sil" disabled={remove.isPending} onPress={() => remove.mutate(slot.id)} />
    </View>
  );
}

/**
 * Personel: hangi gün ve saatlerde çalışabileceğini (ya da çalışamayacağını)
 * bildirir. Yönetici vardiya yazarken ve açık vardiyada birini seçerken
 * bu bilgiyi uyarı olarak görür.
 */
export function AvailabilityScreen() {
  const mine = useMyAvailability();
  const dates = mine.data?.dates ?? [];
  return (
    <Screen refreshing={mine.isRefetching} onRefresh={() => void mine.refetch()}>
      <Text style={{ color: colors.muted, marginBottom: space(1) }}>
        Yöneticiniz vardiya yazarken uygun olmadığınız saatleri uyarı olarak görür. Bilgi vermediğiniz günler için uyarı çıkmaz.
      </Text>
      <ErrorBanner error={mine.error} />
      {mine.isPending ? (
        <Loading />
      ) : mine.data ? (
        <>
          <SectionTitle>Her hafta</SectionTitle>
          <WeeklyEditor initial={mine.data.weekly} />

          <SectionTitle>Tek seferlik</SectionTitle>
          <Text style={{ color: colors.muted, marginBottom: space(1) }}>
            Tek seferlik kayıt, o gün için haftalık kayıtlarınızın yerine geçer (ör. bir cumartesi tüm gün uygun değilim).
          </Text>
          {dates.length === 0 ? (
            <Text style={{ color: colors.muted }}>Tek seferlik kayıt yok.</Text>
          ) : (
            <Card style={{ paddingVertical: 0 }}>
              {dates.map((d, i) => (
                <OneOffRow key={d.id} slot={d} first={i === 0} />
              ))}
            </Card>
          )}
          <OneOffForm />
        </>
      ) : null}
    </Screen>
  );
}
