import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { MyCountBranch } from '../api/types';
import { draftsToEntries, emptyDraft, EntryDraft } from '../lib/counts';
import { fmtDate } from '../lib/format';
import { useAccountMutation, useMyCounts } from '../lib/queries';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

/** Seçenekler arasında tek seçim (şube, sayım, gün). */
function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  if (options.length < 2) return null;
  return (
    <View style={{ marginBottom: space(2) }}>
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(o.value)}
              style={{
                minHeight: 48,
                justifyContent: 'center',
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
              <Text style={{ color: active ? '#fff' : colors.text }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Gün sonu kör sayım: personel kasada ve rafta saydığını yazar.
 * Beklenen tutar ve fark bu ekrana hiç gelmez; sonucu yönetici görür.
 */
export function CountScreen() {
  const my = useMyCounts();
  const branches: MyCountBranch[] = (my.data?.branches ?? []).filter(b => b.templates.length > 0);
  const [branchId, setBranchId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [date, setDate] = useState('');
  const [drafts, setDrafts] = useState<Record<string, EntryDraft>>({});
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const branch = branches.length === 1 ? branches[0] : branches.find((b) => b.id === branchId);
  const template = branch?.templates.find((t) => t.id === templateId) ?? branch?.templates[0];
  const day = date && branch?.dates.includes(date) ? date : branch?.today ?? '';
  const done = template?.counts.find((c) => c.businessDate === day);

  const formKey = `${branch?.id}:${template?.id}:${day}`;
  useEffect(() => {
    setDrafts({});
    setNote('');
    setFormError(null);
  }, [formKey]);

  const submit = useAccountMutation((api, body: object) => api.post<{ id: string }>('/counts', body), ['counts-mine']);
  const setDraft = (itemId: string, patch: Partial<EntryDraft>) =>
    setDrafts((d) => ({ ...d, [itemId]: { ...(d[itemId] ?? emptyDraft()), ...patch } }));

  function onSubmit() {
    if (!branch || !template) return;
    setSent(null);
    const r = draftsToEntries(template.items, drafts);
    if (r.error) {
      setFormError(r.error);
      return;
    }
    setFormError(null);
    submit.mutate(
      { templateId: template.id, branchId: branch.id, businessDate: day, entries: r.entries, note: note.trim() || undefined },
      { onSuccess: () => setSent(`${template.name} (${fmtDate(day)}) kaydedildi. Sonucu yöneticiniz görür.`) },
    );
  }

  if (my.isPending) return <Loading />;

  return (
    <Screen refreshing={my.isRefetching} onRefresh={() => void my.refetch()}>
      <ErrorBanner error={my.error} />
      {sent ? <Banner tone="success">{sent}</Banner> : null}
      <Choice
        label="Şube"
        options={branches.map((b) => ({ value: b.id, label: `${b.name} · ${b.businessName}` }))}
        value={branch?.id ?? ''}
        onChange={(v) => {
          if (branch?.id === v) return;
          setSent(null);
          setBranchId(v);
          setTemplateId('');
          setDate('');
        }}
      />
      {!branches.length ? (
        <Empty title="Sayım yok" text="Çalıştığınız şubeler için tanımlı bir gün sonu sayımı yok." />
      ) : !branch || !template ? (
        <Text style={{ color: colors.muted }}>Sayım yapacağınız şubeyi seçin.</Text>
      ) : (
        <>
          {branches.length === 1 ? <Text style={{ color: colors.text, fontWeight: '700', marginBottom: space(1) }}>{branch.name} · {branch.businessName}</Text> : null}
          <Choice label="Sayım" options={branch.templates.map((t) => ({ value: t.id, label: t.name }))} value={template.id} onChange={setTemplateId} />
          <Choice
            label="Gün"
            options={branch.dates.map((d) => ({ value: d, label: d === branch.today ? `Bugün (${fmtDate(d)})` : fmtDate(d) }))}
            value={day}
            onChange={setDate}
          />
          {done ? (
            <Banner tone="info">
              {`Bu günün sayımı ${done.mine ? 'sizin tarafınızdan' : `${done.countedByName} tarafından`} girildi. Düzeltmek gerekirse yöneticiniz sayımı iptal edip yeniden girmenizi isteyebilir.`}
            </Banner>
          ) : (
            <>
              <Text style={{ color: colors.muted, marginBottom: space(1.5) }}>Saydığınızı olduğu gibi yazın. Ne kadar olması gerektiğini bu ekran göstermez.</Text>
              {template.items.map((item) => {
                const d = drafts[item.id] ?? emptyDraft();
                return (
                  <Card key={item.id}>
                    <Text style={{ fontWeight: '700', color: colors.text, marginBottom: space(1) }}>{item.name}</Text>
                    {item.kind === 'CASH' ? (
                      <>
                        <Field label={`${item.name}: kasadaki para (TL)`} keyboardType="decimal-pad" value={d.counted} onChangeText={(v) => setDraft(item.id, { counted: v })} />
                        {d.cashOuts.map((c, i) => (
                          <View key={i} style={{ flexDirection: 'row' }}>
                            <View style={{ flex: 1 }}>
                              <Field
                                label={`Kasadan çıkan ${i + 1} (TL)`}
                                keyboardType="decimal-pad"
                                value={c.amount}
                                onChangeText={(v) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === i ? { ...x, amount: v } : x)) })}
                              />
                            </View>
                            <View style={{ width: space(1) }} />
                            <View style={{ flex: 1.4 }}>
                              <Field
                                label={`Ne için ${i + 1}`}
                                value={c.note}
                                onChangeText={(v) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === i ? { ...x, note: v } : x)) })}
                              />
                            </View>
                          </View>
                        ))}
                        <Button tone="plain" title="Kasadan çıkan para ekle" onPress={() => setDraft(item.id, { cashOuts: [...d.cashOuts, { amount: '', note: '' }] })} />
                      </>
                    ) : (
                      <View style={{ flexDirection: 'row' }}>
                        <View style={{ flex: 1 }}>
                          <Field
                            label={`${item.name}: sayılan${item.unit ? ` (${item.unit})` : ''}`}
                            keyboardType="decimal-pad"
                            value={d.counted}
                            onChangeText={(v) => setDraft(item.id, { counted: v })}
                          />
                        </View>
                        <View style={{ width: space(1) }} />
                        <View style={{ flex: 1 }}>
                          <Field label={`${item.name}: bugün gelen`} keyboardType="decimal-pad" value={d.received} onChangeText={(v) => setDraft(item.id, { received: v })} />
                        </View>
                      </View>
                    )}
                  </Card>
                );
              })}
              <SectionTitle>Not</SectionTitle>
              <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} multiline />
              {formError ? <Banner tone="error">{formError}</Banner> : null}
              <ErrorBanner error={submit.error} />
              <Button title="Sayımı kaydet" onPress={onSubmit} loading={submit.isPending} large />
            </>
          )}
        </>
      )}
    </Screen>
  );
}
