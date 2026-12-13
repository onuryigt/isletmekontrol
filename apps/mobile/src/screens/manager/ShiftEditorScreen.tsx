import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import type { ShiftCheckResult } from '../../api/types';
import { addDays, combine, dayKey, fmtDay, fmtDuration, shiftTimes, timeOf } from '../../lib/format';
import { TIME_RE } from '../../lib/manager';
import { useAccountMutation, useBranchStaff, useMyBranches, useShifts } from '../../lib/queries';
import { Banner, Button, Card, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

const INVALIDATE = ['shifts', 'mobile-home', 'mobile-status', 'person-overview'];

/** Seçilebilen günler: bu haftanın başından iki hafta sonrasına (ve verilen gün). */
export function shiftDayChoices(now = new Date(), extra?: string): { key: string; label: string }[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Array.from({ length: 15 }, (_, i) => addDays(today, i - 1));
  const out = days.map((d) => ({ key: dayKey(d), label: dayKey(d) === dayKey(today) ? 'Bugün' : fmtDay(d) }));
  if (extra && !out.some((d) => d.key === extra)) {
    const [y, m, d] = extra.split('-').map(Number);
    out.unshift({ key: extra, label: fmtDay(new Date(y, m - 1, d)) });
  }
  return out;
}

/** Saatleri doğrular; bitiş başlangıçtan önceyse ertesi güne sarkar. */
export function shiftInput(day: string, start: string, end: string): { startsAt?: string; endsAt?: string; error?: string } {
  if (!TIME_RE.test(start.trim()) || !TIME_RE.test(end.trim())) return { error: 'Saatleri SS:DD biçiminde yazın (ör. 09:00).' };
  const t = shiftTimes(day, start.trim(), end.trim());
  const minutes = (t.endsAt.getTime() - t.startsAt.getTime()) / 60_000;
  if (minutes > 16 * 60) return { error: 'Vardiya 16 saatten uzun olamaz.' };
  return { startsAt: t.startsAt.toISOString(), endsAt: t.endsAt.toISOString() };
}

function ShiftEditorBody({ shiftId, initialBranchId, initialDay, initialMemberId }: { shiftId?: string; initialBranchId?: string; initialDay?: string; initialMemberId?: string }) {
  const router = useRouter();
  const branches = useMyBranches('SHIFT_MANAGE');
  const list = branches.data ?? [];
  const [branchId, setBranchId] = useState(initialBranchId ?? '');
  const [day, setDay] = useState(initialDay ?? dayKey(new Date()));
  const [memberId, setMemberId] = useState(initialMemberId ?? '');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [check, setCheck] = useState<ShiftCheckResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const days = useMemo(() => shiftDayChoices(new Date(), initialDay), [initialDay]);
  const staff = useBranchStaff(branchId || undefined);

  // Düzenlenen vardiya: o günün planından okunur.
  const dayRange = useMemo(() => {
    const s = combine(initialDay ?? day, '00:00');
    return { branchId: initialBranchId, from: s.toISOString(), to: addDays(s, 1).toISOString() };
  }, [initialBranchId, initialDay, day]);
  const existing = useShifts(dayRange, !!shiftId);
  const shift = shiftId ? existing.data?.find((s) => s.id === shiftId) : undefined;
  useEffect(() => {
    if (!shift) return;
    setBranchId(shift.branchId);
    setMemberId(shift.membershipId);
    setDay(dayKey(new Date(shift.startsAt)));
    setStart(timeOf(shift.startsAt));
    setEnd(timeOf(shift.endsAt));
    setNote(shift.note ?? '');
  }, [shift]);
  useEffect(() => {
    if (!branchId && list.length === 1) setBranchId(list[0].id);
  }, [branchId, list]);
  useEffect(() => setCheck(null), [branchId, memberId, day, start, end]);

  const preview = useAccountMutation((api, body: object) => api.post<ShiftCheckResult>('/shifts/check', body), []);
  const save = useAccountMutation(
    (api, body: object) => (shiftId ? api.patch(`/shifts/${shiftId}`, body) : api.post('/shifts', body)),
    INVALIDATE,
  );
  const remove = useAccountMutation((api, _: null) => api.del(`/shifts/${shiftId}`), INVALIDATE);

  function done() {
    router.replace(`/vardiya-plani?sube=${encodeURIComponent(branchId)}`);
  }

  function submit(confirmed: boolean) {
    setFormError(null);
    if (!branchId) return setFormError('Şube seçin.');
    if (!memberId) return setFormError('Kişi seçin.');
    const t = shiftInput(day, start, end);
    if (t.error) return setFormError(t.error);
    const base = { membershipId: memberId, startsAt: t.startsAt, endsAt: t.endsAt, note: note.trim() || (shiftId ? null : undefined) };
    const write = () => save.mutate(shiftId ? { ...base, ...(confirmed ? { allowWarnings: true, allowUnavailable: true } : {}) } : { ...base, branchId, ...(confirmed ? { allowWarnings: true, allowUnavailable: true } : {}) }, { onSuccess: done });
    if (confirmed) return write();
    preview.mutate(
      { branchId, membershipId: memberId, startsAt: t.startsAt, endsAt: t.endsAt, exceptShiftId: shiftId },
      {
        onSuccess: (r) => {
          if (r.ok) return write();
          setCheck(r);
        },
      },
    );
  }

  if (branches.isPending || (shiftId && existing.isPending)) return <Loading />;
  if (shiftId && existing.isSuccess && !shift) {
    return (
      <Screen>
        <Banner tone="warning">Vardiya bulunamadı; silinmiş ya da değişmiş olabilir.</Banner>
      </Screen>
    );
  }

  return (
    <Screen>
      <ErrorBanner error={branches.error} />
      <Card>
        {!shiftId && list.length > 1 ? (
          <>
            <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Şube</Text>
            <ChoiceChips
              label="Şube"
              value={branchId}
              onChange={(v) => {
                setBranchId(v);
                setMemberId('');
              }}
              items={list.map((b) => ({ key: b.id, label: branchLabel(b, list) }))}
            />
          </>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Kişi</Text>
        {!branchId ? (
          <Text style={{ color: colors.muted, marginBottom: space(2) }}>Önce şube seçin.</Text>
        ) : staff.isPending ? (
          <Loading />
        ) : (
          <>
            <ErrorBanner error={staff.error} />
            <ChoiceChips label="Kişi" value={memberId} onChange={setMemberId} items={(staff.data ?? []).map((p) => ({ key: p.membershipId, label: p.fullName }))} />
          </>
        )}
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Gün</Text>
        <ChoiceChips label="Gün" value={day} onChange={setDay} items={days} />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1, marginRight: space(1) }}>
            <Field label="Başlangıç" value={start} onChangeText={setStart} maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Bitiş" value={end} onChangeText={setEnd} maxLength={5} keyboardType="numbers-and-punctuation" />
          </View>
        </View>
        <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={200} />
        {formError ? <Banner tone="error">{formError}</Banner> : null}
        <ErrorBanner error={preview.error ?? save.error ?? remove.error} />
        {check ? (
          <View accessibilityLabel="Vardiya uyarıları" style={{ marginBottom: space(1.5) }}>
            <Banner tone={check.blocked ? 'error' : 'warning'}>{check.blocked ? 'Bu vardiya yazılamaz:' : 'Yazmadan önce bakın:'}</Banner>
            {check.issues.map((i, n) => (
              <Text key={`${i.kind}-${n}`} style={{ color: check.blocked && i.severity === 'BLOCK' ? colors.danger : colors.warning, marginBottom: 4 }}>
                • {i.message}
              </Text>
            ))}
            {typeof check.weekMinutes === 'number' ? <Text style={{ color: colors.muted, fontSize: 13 }}>Bu vardiya dışında o hafta planlı: {fmtDuration(check.weekMinutes)}</Text> : null}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {check?.needsConfirmation ? (
            <Button title="Uyarılara rağmen kaydet" onPress={() => submit(true)} loading={save.isPending} />
          ) : (
            <Button title={shiftId ? 'Değişikliği kaydet' : 'Vardiyayı yaz'} onPress={() => submit(false)} loading={preview.isPending || save.isPending} disabled={!!check?.blocked} />
          )}
          {shiftId ? (
            confirmDelete ? (
              <Button tone="danger" title="Evet, vardiyayı sil" onPress={() => remove.mutate(null, { onSuccess: done })} loading={remove.isPending} />
            ) : (
              <Button tone="plain" title="Vardiyayı sil" onPress={() => setConfirmDelete(true)} />
            )
          ) : null}
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Kişiye vardiya bildirimi gider.</Text>
      </Card>
    </Screen>
  );
}

/** Yönetici: vardiya yaz ya da düzenle (çakışma ve uyarı önizlemesiyle). */
export function ShiftEditorScreen(props: { shiftId?: string; branchId?: string; day?: string; membershipId?: string }) {
  return (
    <ManagerOnly permission="SHIFT_MANAGE">
      <ShiftEditorBody shiftId={props.shiftId} initialBranchId={props.branchId} initialDay={props.day} initialMemberId={props.membershipId} />
    </ManagerOnly>
  );
}
