import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { ShiftRequest, ShiftRequestType } from '../api/types';
import { fmtShiftRange, timeOf, upcomingRange } from '../lib/format';
import { useAccountMutation, useShiftRequestOptions, useShifts } from '../lib/queries';
import { changeTimes } from '../lib/shiftRequests';
import { useAccess } from '../lib/session';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, SectionTitle, styles } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { ChoiceChips } from './manager/TeamTasksScreen';

const TYPES: { key: ShiftRequestType; label: string }[] = [
  { key: 'CHANGE', label: 'Saat değişikliği' },
  { key: 'SWAP', label: 'Takas' },
  { key: 'HANDOVER', label: 'Devret' },
];

const HELP: Record<ShiftRequestType, string> = {
  CHANGE: 'Yeni saatleri yazın; yönetici onaylarsa vardiyanız değişir.',
  SWAP: 'Bir iş arkadaşınızın vardiyasıyla yer değiştirin. Önce o kabul eder, sonra yönetici onaylar. Başka şubeden biriyle takasta iki şubenin yöneticisi de onaylar.',
  HANDOVER: 'Vardiyayı bir iş arkadaşınıza bırakın. Önce o kabul eder, sonra yönetici onaylar. Başka şubeden birine devirde iki şubenin yöneticisi de onaylar.',
};

/** Seçilebilir satır (takas edilecek vardiya). */
function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        padding: space(1.5),
        borderRadius: 8,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? colors.primary : colors.border,
        marginBottom: space(1),
        backgroundColor: colors.card,
      }}
    >
      <Text style={{ color: colors.text }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Personel: kendi ileri bir vardiyası için saat değişikliği, takas ya da
 * devir talebi açar. Gönderince Vardiyam ekranına talep öne alınmış olarak döner.
 */
export function ShiftRequestScreen({ shiftId }: { shiftId?: string }) {
  const router = useRouter();
  const params = useMemo(() => upcomingRange(), []);
  const shifts = useShifts(params, !!shiftId);
  const me = useAccess().data?.membershipId;
  const shift = (shifts.data ?? []).find((s) => s.id === shiftId && (!me || s.membershipId === me));
  const [type, setType] = useState<ShiftRequestType>('CHANGE');
  const options = useShiftRequestOptions(shift && type !== 'CHANGE' ? shift.id : undefined);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [target, setTarget] = useState('');
  const [targetShift, setTargetShift] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const create = useAccountMutation(
    (api, body: Record<string, unknown>) => api.post<ShiftRequest>('/shift-requests', body),
    ['shift-requests-mine', 'shifts'],
  );

  if (!shiftId) {
    return (
      <Screen>
        <Empty title="Vardiya seçilmedi" text="Vardiyam ekranından bir vardiyanın altındaki Değişiklik iste düğmesine dokunun." />
      </Screen>
    );
  }
  if (shifts.isPending) return <Loading />;
  if (!shift) {
    return (
      <Screen>
        <ErrorBanner error={shifts.error} />
        <Empty title="Vardiya bulunamadı" text="Bu vardiya silinmiş ya da size ait değil." />
      </Screen>
    );
  }

  const submit = () => {
    setFormError(null);
    const body: Record<string, unknown> = { shiftId: shift.id, type, note: note.trim() || undefined };
    if (type === 'CHANGE') {
      const t = changeTimes(shift, start || timeOf(shift.startsAt), end || timeOf(shift.endsAt));
      if (t.error) return setFormError(t.error);
      body.startsAt = t.startsAt;
      body.endsAt = t.endsAt;
    } else if (type === 'SWAP') {
      if (!targetShift) return setFormError('Takas edeceğiniz vardiyayı seçin.');
      body.targetShiftId = targetShift;
    } else {
      if (!target) return setFormError('Vardiyayı kime devredeceğinizi seçin.');
      body.targetMembershipId = target;
    }
    create.mutate(body, { onSuccess: (r) => router.replace(`/vardiya?talep=${encodeURIComponent(r.id)}`) });
  };

  const colleagues = options.data?.colleagues ?? [];
  const swaps = options.data?.shifts ?? [];
  const crossPicked =
    (type === 'SWAP' && swaps.find((s) => s.id === targetShift)?.otherBranch) ||
    (type === 'HANDOVER' && colleagues.find((c) => c.membershipId === target)?.otherBranch);

  return (
    <Screen>
      <Card style={{ marginBottom: space(2) }}>
        <Text style={{ color: colors.muted }}>Vardiyanız</Text>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 2 }}>{fmtShiftRange(shift)}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>{shift.branchName}</Text>
      </Card>

      <ChoiceChips label="Talep türü" value={type} onChange={(t) => (setType(t), setFormError(null))} items={TYPES} />
      <Text style={{ color: colors.muted, marginBottom: space(2) }}>{HELP[type]}</Text>

      {type === 'CHANGE' ? (
        <View style={{ flexDirection: 'row', gap: space(1) }}>
          <View style={{ flex: 1 }}>
            <Field label="Yeni başlangıç" value={start} onChangeText={setStart} placeholder={timeOf(shift.startsAt)} maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Yeni bitiş" value={end} onChangeText={setEnd} placeholder={timeOf(shift.endsAt)} maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
        </View>
      ) : options.isPending ? (
        <Loading />
      ) : (
        <>
          <ErrorBanner error={options.error} />
          {type === 'SWAP' ? (
            swaps.length === 0 ? (
              <Banner tone="info">Bu işletmenin şubelerinde önümüzdeki günlerde takas edilebilecek başka vardiya yok.</Banner>
            ) : (
              <>
                <SectionTitle>Takas edilecek vardiya</SectionTitle>
                {swaps.map((s) => (
                  <Option key={s.id} label={`${s.personName} · ${fmtShiftRange(s)}${s.otherBranch && s.branchName ? ` · ${s.branchName}` : ''}`} selected={targetShift === s.id} onPress={() => setTargetShift(s.id)} />
                ))}
              </>
            )
          ) : colleagues.length === 0 ? (
            <Banner tone="info">Bu işletmenin şubelerinde vardiyayı devredebileceğiniz başka çalışan yok.</Banner>
          ) : (
            <>
              <SectionTitle>Kime devredilsin</SectionTitle>
              <ChoiceChips
                label="İş arkadaşı"
                value={target}
                onChange={setTarget}
                items={colleagues.map((c) => ({ key: c.membershipId, label: c.otherBranch && c.branchName ? `${c.fullName} · ${c.branchName}` : c.fullName }))}
              />
            </>
          )}
        </>
      )}

      {crossPicked ? (
        <Banner tone="info">Başka şubeden biri seçtiniz. İş arkadaşınız kabul ettikten sonra iki şubenin yöneticisi de onaylamalı.</Banner>
      ) : null}
      <Text style={[styles.label, { marginTop: space(1) }]}>Not (isteğe bağlı)</Text>
      <TextInput
        accessibilityLabel="Not"
        value={note}
        onChangeText={setNote}
        maxLength={300}
        multiline
        placeholder="Ör. O gün sınavım var"
        placeholderTextColor={colors.muted}
        style={[styles.input, { minHeight: 60, marginBottom: space(2) }]}
      />
      {formError ? <Banner tone="error">{formError}</Banner> : null}
      <ErrorBanner error={create.error} />
      <Button large title="Talebi gönder" loading={create.isPending} onPress={submit} />
    </Screen>
  );
}
