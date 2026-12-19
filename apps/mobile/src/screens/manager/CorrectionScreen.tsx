import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import type { AttendanceRecordRow } from '../../api/types';
import { addDays, combine, dayKey, fmtDay, timeOf } from '../../lib/format';
import { reasonError, TIME_RE } from '../../lib/manager';
import { useAccountMutation, useAttendanceRecords, useMyBranches, usePersonCard } from '../../lib/queries';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

const INVALIDATE = ['attendance-records', 'mobile-home', 'mobile-status', 'person-overview'];

/**
 * Gün ve "SS:DD" saatlerden giriş-çıkış anları. Çıkış girişten önceyse
 * ertesi güne sayılır (gece vardiyası). Çıkış boşsa kayıt açık kalır.
 */
export function correctionTimes(day: string, inTime: string, outTime: string, now = new Date()): { clockInAt?: string; clockOutAt?: string | null; error?: string } {
  if (!TIME_RE.test(inTime.trim())) return { error: 'Giriş saatini SS:DD biçiminde yazın (ör. 09:00).' };
  const out = outTime.trim();
  if (out && !TIME_RE.test(out)) return { error: 'Çıkış saatini SS:DD biçiminde yazın ya da boş bırakın.' };
  const inAt = combine(day, inTime.trim());
  if (inAt > now) return { error: 'Giriş saati ileride olamaz.' };
  if (!out) return { clockInAt: inAt.toISOString(), clockOutAt: null };
  let outAt = combine(day, out);
  if (outAt <= inAt) outAt = combine(dayKey(addDays(new Date(`${day}T12:00:00`), 1)), out);
  if (outAt > now) return { error: 'Çıkış saati ileride olamaz.' };
  return { clockInAt: inAt.toISOString(), clockOutAt: outAt.toISOString() };
}

function RecordRow({ r }: { r: AttendanceRecordRow }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [inTime, setInTime] = useState(timeOf(r.clockInAt));
  const [outTime, setOutTime] = useState(r.clockOutAt ? timeOf(r.clockOutAt) : '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const patch = useAccountMutation((api, body: object) => api.patch(`/attendance/${r.id}`, body), INVALIDATE);
  const remove = useAccountMutation((api, body: { reason: string }) => api.del(`/attendance/${r.id}`, undefined, body), INVALIDATE);
  const day = dayKey(new Date(r.clockInAt));

  function submitEdit() {
    const t = correctionTimes(day, inTime, outTime);
    const rErr = reasonError(reason);
    setErr(t.error ?? rErr);
    if (t.error || rErr) return;
    patch.mutate(
      { clockInAt: t.clockInAt, ...(t.clockOutAt ? { clockOutAt: t.clockOutAt } : {}), reason: reason.trim() },
      {
        onSuccess: () => {
          setDone('Kayıt düzeltildi.');
          setMode('view');
          setReason('');
        },
      },
    );
  }

  function submitDelete() {
    const rErr = reasonError(reason);
    setErr(rErr);
    if (rErr) return;
    remove.mutate({ reason: reason.trim() }, { onSuccess: () => setDone('Kayıt silindi.') });
  }

  return (
    <Card accessibilityLabel={`${r.personName} kaydı`} style={{ marginBottom: space(1.5) }}>
      <Text style={{ fontWeight: '700', color: colors.text }}>{r.personName}</Text>
      <Text style={{ color: colors.muted, fontSize: 13 }}>
        {r.branchName} · giriş {timeOf(r.clockInAt)} · {r.clockOutAt ? `çıkış ${timeOf(r.clockOutAt)}` : 'çıkış yok'}
        {r.edited ? ' · düzeltildi' : ''}
      </Text>
      {done ? <Banner tone="success">{done}</Banner> : null}
      <ErrorBanner error={patch.error ?? remove.error} />
      {mode === 'view' ? (
        <View style={{ flexDirection: 'row', marginTop: space(1) }}>
          <Button tone="plain" title="Düzelt" onPress={() => setMode('edit')} />
          <Button tone="plain" title="Kaydı sil" onPress={() => setMode('delete')} />
        </View>
      ) : (
        <View style={{ marginTop: space(1) }}>
          {mode === 'edit' ? (
            <View style={{ flexDirection: 'row' }}>
              <View style={{ flex: 1, marginRight: space(1) }}>
                <Field label="Giriş" value={inTime} onChangeText={setInTime} maxLength={5} keyboardType="numbers-and-punctuation" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Çıkış" value={outTime} onChangeText={setOutTime} maxLength={5} keyboardType="numbers-and-punctuation" placeholder="Boş: içeride" />
              </View>
            </View>
          ) : (
            <Text style={{ color: colors.danger, marginBottom: space(1) }}>Kayıt silinir; düzeltme geçmişinde gerekçesiyle kalır.</Text>
          )}
          <Field label="Gerekçe (zorunlu)" value={reason} onChangeText={setReason} maxLength={300} placeholder="Ör. Çıkış yapmayı unuttu" />
          {err ? <Banner tone="error">{err}</Banner> : null}
          <View style={{ flexDirection: 'row' }}>
            {mode === 'edit' ? (
              <Button title="Kaydet" onPress={submitEdit} loading={patch.isPending} />
            ) : (
              <Button tone="danger" title="Sil" onPress={submitDelete} loading={remove.isPending} />
            )}
            <Button
              tone="plain"
              title="Vazgeç"
              onPress={() => {
                setMode('view');
                setErr(null);
              }}
            />
          </View>
        </View>
      )}
    </Card>
  );
}

function NewRecord({ membershipId, day, branches, onDone }: { membershipId: string; day: string; branches: { id: string; label: string }[]; onDone: () => void }) {
  const [choice, setBranchId] = useState('');
  const branchId = branches.length === 1 ? branches[0].id : branches.find(b => b.id === choice)?.id ?? '';
  const [inTime, setInTime] = useState('09:00');
  const [outTime, setOutTime] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const create = useAccountMutation((api, body: object) => api.post('/attendance', body), INVALIDATE);

  function submit() {
    const t = correctionTimes(day, inTime, outTime);
    const rErr = !branchId ? 'Şube seçin.' : reasonError(reason);
    setErr(t.error ?? rErr);
    if (t.error || rErr) return;
    create.mutate({ membershipId, branchId, clockInAt: t.clockInAt, ...(t.clockOutAt ? { clockOutAt: t.clockOutAt } : {}), reason: reason.trim() }, { onSuccess: onDone });
  }

  return (
    <Card style={{ marginBottom: space(1.5) }}>
      <Text style={{ fontWeight: '700', color: colors.text, marginBottom: space(1) }}>Eksik kaydı ekle</Text>
      {branches.length > 1 ? <ChoiceChips label="Şube" value={branchId} onChange={setBranchId} items={branches.map((b) => ({ key: b.id, label: b.label }))} /> : <Text style={{ color: colors.muted }}>{branches[0]?.label}</Text>}
      <View style={{ flexDirection: 'row' }}>
        <View style={{ flex: 1, marginRight: space(1) }}>
          <Field label="Giriş" value={inTime} onChangeText={setInTime} maxLength={5} keyboardType="numbers-and-punctuation" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Çıkış" value={outTime} onChangeText={setOutTime} maxLength={5} keyboardType="numbers-and-punctuation" placeholder="Boş: içeride" />
        </View>
      </View>
      <Field label="Gerekçe (zorunlu)" value={reason} onChangeText={setReason} maxLength={300} placeholder="Ör. Telefonu kapalıydı" />
      {err ? <Banner tone="error">{err}</Banner> : null}
      <ErrorBanner error={create.error} />
      <View style={{ alignItems: 'flex-start' }}>
        <Button title="Kaydı ekle" onPress={submit} loading={create.isPending} />
      </View>
    </Card>
  );
}

/** Son 7 gün: bugün, dün ve önceki günler. */
export function recentDays(now = new Date()): { key: string; label: string }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -i);
    return { key: dayKey(d), label: i === 0 ? 'Bugün' : i === 1 ? 'Dün' : fmtDay(d) };
  });
}

function CorrectionBody({ membershipId, initialDay }: { membershipId?: string; initialDay?: string }) {
  const days = useMemo(() => recentDays(), []);
  const [day, setDay] = useState(initialDay && days.some((d) => d.key === initialDay) ? initialDay : days[0].key);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const person = usePersonCard(membershipId);
  const branches = useMyBranches('ATTENDANCE_MANAGE');
  const params = useMemo(() => {
    const start = combine(day, '00:00');
    return { from: start.toISOString(), to: addDays(start, 1).toISOString(), membershipId };
  }, [day, membershipId]);
  const records = useAttendanceRecords(params);
  const list = records.data ?? [];
  const p = person.data?.person;
  const all = branches.data ?? [];
  const personBranches = !p ? [] : !p.allBranches ? all.filter((b) => p.branches.some((x) => x.id === b.id)) : all;

  return (
    <Screen refreshing={records.isRefetching} onRefresh={() => void records.refetch()}>
      {p ? (
        <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: space(1) }}>
          {p.user.fullName}
        </Text>
      ) : null}
      <ChoiceChips label="Gün" value={day} onChange={setDay} items={days} />
      {added ? <Banner tone="success">Kayıt eklendi.</Banner> : null}
      <ErrorBanner error={records.error} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title="Kayıt yok" text={membershipId ? 'Bu gün için giriş-çıkış kaydı yok.' : 'Bu gün kimse giriş yapmamış.'} />
      ) : (
        list.map((r) => <RecordRow key={r.id} r={r} />)
      )}
      {membershipId ? (
        person.isPending || branches.isPending ? <Loading /> :
        person.error || branches.error ? <ErrorBanner error={person.error ?? branches.error} /> :
        !personBranches.length ? <Banner tone="error">Bu çalışan için kayıt ekleyebileceğiniz bir şube yok.</Banner> :
        adding ? (
          <NewRecord
            membershipId={membershipId}
            day={day}
            branches={personBranches.map((b) => ({ id: b.id, label: branchLabel(b, all) }))}
            onDone={() => {
              setAdding(false);
              setAdded(true);
            }}
          />
        ) : (
          <View style={{ alignItems: 'flex-start' }}>
            <Button tone="plain" title="+ Eksik kaydı ekle" onPress={() => setAdding(true)} />
          </View>
        )
      ) : (
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Eksik kayıt eklemek için kişinin kartından “Mesaisini düzelt” ile gelin.</Text>
      )}
    </Screen>
  );
}

/** Yönetici: giriş-çıkış düzeltme (gerekçe zorunlu; düzeltme geçmişine yazılır). */
export function CorrectionScreen(props: { membershipId?: string; day?: string }) {
  return (
    <ManagerOnly permission="ATTENDANCE_MANAGE">
      <CorrectionBody membershipId={props.membershipId} initialDay={props.day} />
    </ManagerOnly>
  );
}
