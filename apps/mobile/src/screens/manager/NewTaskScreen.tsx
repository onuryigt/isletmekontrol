import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import type { Task } from '../../api/types';
import { addDays, combine, dayKey } from '../../lib/format';
import { useAccountMutation, useBranchStaff, useMyBranches } from '../../lib/queries';
import { Banner, Button, Card, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

type Due = 'NONE' | 'TODAY' | 'TOMORROW';

/** Satır satır yazılan kontrol listesi (boş satırlar atılır, en fazla 30 madde). */
export function parseChecklistLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30);
}

/** Son tarih seçimi → ISO an; saat "SS:DD" değilse ya da an geçmişse hata metni. */
export function dueAtFor(due: Due, time: string, now = new Date()): { value?: string; error?: string } {
  if (due === 'NONE') return {};
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) return { error: 'Saati SS:DD biçiminde yazın (ör. 18:00).' };
  const day = dayKey(due === 'TODAY' ? now : addDays(now, 1));
  const at = combine(day, time.trim());
  if (at <= now) return { error: 'Son saat geçmiş olamaz.' };
  return { value: at.toISOString() };
}

export function NewTaskBody() {
  const router = useRouter();
  const branches = useMyBranches('TASK_MANAGE');
  const list = branches.data ?? [];
  const [branchId, setBranchId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [checklist, setChecklist] = useState('');
  const [due, setDue] = useState<Due>('NONE');
  const [time, setTime] = useState('18:00');
  const [photo, setPhoto] = useState<'NO' | 'YES'>('NO');
  const [formError, setFormError] = useState<string | null>(null);
  const staff = useBranchStaff(branchId || undefined);
  const create = useAccountMutation((api, body: object) => api.post<Task>('/tasks', body), ['tasks']);

  // Tek şube varsa kendiliğinden seçilir.
  useEffect(() => {
    if (!branchId && list.length === 1) setBranchId(list[0].id);
  }, [branchId, list]);

  function submit() {
    setFormError(null);
    if (!branchId) return setFormError('Şube seçin.');
    if (title.trim().length < 2) return setFormError('Görev adı en az 2 karakter olmalı.');
    const dueAt = dueAtFor(due, time);
    if (dueAt.error) return setFormError(dueAt.error);
    const items = parseChecklistLines(checklist);
    create.mutate(
      {
        branchId,
        title: title.trim(),
        description: description.trim() || undefined,
        assigneeId: assigneeId || undefined,
        dueAt: dueAt.value,
        checklist: items.length ? items : undefined,
        photoRequired: photo === 'YES' ? true : undefined,
      },
      { onSuccess: () => router.replace('/ekip-gorevleri?verildi=1') },
    );
  }

  if (branches.isPending) return <Loading />;

  return (
    <Screen>
      <ErrorBanner error={branches.error} />
      {branches.isSuccess && list.length === 0 ? <Banner tone="info">Görev verebileceğiniz aktif bir şube yok.</Banner> : null}
      <Card>
        {list.length > 1 ? (
          <>
            <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Şube</Text>
            <ChoiceChips
              label="Şube"
              value={branchId}
              onChange={(v) => {
                setBranchId(v);
                setAssigneeId('');
              }}
              items={list.map((b) => ({ key: b.id, label: branchLabel(b, list) }))}
            />
          </>
        ) : null}

        <Field label="Görev" value={title} onChangeText={setTitle} maxLength={160} placeholder="Ör. Vitrin temizliği" />
        <Field label="Açıklama (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={2000} multiline />

        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Kime</Text>
        {!branchId ? (
          <Text style={{ color: colors.muted, marginBottom: space(2) }}>Önce şube seçin.</Text>
        ) : staff.isPending ? (
          <Loading />
        ) : (
          <>
            <ErrorBanner error={staff.error} />
            <ChoiceChips
              label="Kime"
              value={assigneeId}
              onChange={setAssigneeId}
              items={[{ key: '', label: 'Şubedeki herkes' }, ...(staff.data ?? []).map((p) => ({ key: p.membershipId, label: p.fullName }))]}
            />
          </>
        )}

        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Son tarih</Text>
        <ChoiceChips
          label="Son tarih"
          value={due}
          onChange={setDue}
          items={[
            { key: 'NONE', label: 'Yok' },
            { key: 'TODAY', label: 'Bugün' },
            { key: 'TOMORROW', label: 'Yarın' },
          ]}
        />
        {due !== 'NONE' ? <Field label="Saat" value={time} onChangeText={setTime} maxLength={5} keyboardType="numbers-and-punctuation" /> : null}

        <Field
          label="Kontrol listesi (isteğe bağlı, her satır bir madde)"
          value={checklist}
          onChangeText={setChecklist}
          multiline
          placeholder={'Camlar\nRaflar'}
        />
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Tamamlarken fotoğraf</Text>
        <ChoiceChips
          label="Tamamlarken fotoğraf"
          value={photo}
          onChange={setPhoto}
          items={[
            { key: 'NO', label: 'İsteme' },
            { key: 'YES', label: 'İste' },
          ]}
        />
        {formError ? <Banner tone="error">{formError}</Banner> : null}
        <ErrorBanner error={create.error} />
        <View style={{ alignItems: 'flex-start' }}>
          <Button title="Görevi ver" onPress={submit} loading={create.isPending} disabled={list.length === 0} />
        </View>
      </Card>
    </Screen>
  );
}

export function NewTaskScreen() {
  return (
    <ManagerOnly permission="TASK_MANAGE">
      <NewTaskBody />
    </ManagerOnly>
  );
}
