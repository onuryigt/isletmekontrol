import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import type { NotificationCategoryPref, NotificationPreferences, QuietHours } from '../api/types';
import { useNotificationPrefs } from '../lib/queries';
import { useSession } from '../lib/session';
import { Banner, Button, Card, ErrorBanner, Field, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

type Choice = Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push' | 'email'>;
type Field = 'inApp' | 'push' | 'email';
const FIELDS: { field: Field; label: string }[] = [
  { field: 'inApp', label: 'Uygulamada' },
  { field: 'push', label: 'Telefonda' },
  { field: 'email', label: 'E-postada' },
];

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Sessiz saat formunun hatası ya da null. */
export function quietError(q: Pick<QuietHours, 'enabled' | 'start' | 'end'>): string | null {
  if (!q.enabled) return null;
  if (!HM.test(q.start) || !HM.test(q.end)) return 'Saatleri SS:DD biçiminde yazın (ör. 22:00).';
  if (q.start === q.end) return 'Başlangıç ve bitiş saati aynı olamaz.';
  return null;
}

/** Hangi bildirimlerin uygulamada, telefonda ve e-postada gösterileceği; sessiz saatler. */
export function NotificationSettingsScreen() {
  const prefs = useNotificationPrefs();
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { categories?: Choice[]; quietHours?: QuietHours }) => api.put<NotificationPreferences>('/notifications/preferences', body),
    onSuccess: (data) => qc.setQueryData(['notification-prefs', accountId], data),
  });
  const data = prefs.data;
  const [quiet, setQuiet] = useState<QuietHours | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (data && !quiet) setQuiet(data.quietHours);
  }, [data, quiet]);

  function toggle(cat: NotificationCategoryPref, field: Field, value: boolean) {
    save.mutate({ categories: [{ code: cat.code, inApp: cat.inApp, push: cat.push, email: cat.email, [field]: value }] });
  }

  const error = quiet ? quietError(quiet) : null;

  return (
    <Screen refreshing={prefs.isRefetching} onRefresh={() => void prefs.refetch()}>
      <ErrorBanner error={prefs.error ?? save.error} />
      {!data || !quiet ? (
        <Loading />
      ) : (
        <>
          {!data.pushEnabled ? (
            <Banner tone="info">Telefon bildirimleri henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.</Banner>
          ) : data.devices === 0 ? (
            <Banner tone="info">Bu telefona bildirim gelmesi için uygulamaya bildirim izni verin.</Banner>
          ) : null}
          {!data.emailEnabled && <Banner tone="info">E-posta bildirimleri henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.</Banner>}
          <Card style={{ paddingVertical: 0 }}>
            {data.categories.map((cat, i) => (
              <View key={cat.code} style={{ paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{cat.label}</Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>{cat.locked ? `${cat.description} Kapatılamaz.` : cat.description}</Text>
                {FIELDS.map(({ field, label }) => (
                  <View key={field} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space(1) }}>
                    <Text style={{ color: colors.text }}>{label}</Text>
                    <Switch
                      accessibilityLabel={`${cat.label}: ${label.toLocaleLowerCase('tr')}`}
                      value={cat[field]}
                      disabled={cat.locked || save.isPending}
                      onValueChange={(v) => toggle(cat, field, v)}
                    />
                  </View>
                ))}
              </View>
            ))}
          </Card>
          <SectionTitle>Sessiz saatler</SectionTitle>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Sessiz saatler</Text>
              <Switch accessibilityLabel="Sessiz saatler" value={quiet.enabled} onValueChange={(enabled) => setQuiet({ ...quiet, enabled })} />
            </View>
            <Text style={{ color: colors.muted, marginTop: space(0.5), marginBottom: space(1.5) }}>
              Bu saatlerde telefona ve e-postaya bildirim gelmez, uygulamada yine görünür. Saat dilimi: {quiet.timeZone}.
            </Text>
            {quiet.enabled && (
              <>
                <Field label="Başlangıç (SS:DD)" value={quiet.start} onChangeText={(start) => setQuiet({ ...quiet, start })} keyboardType="numbers-and-punctuation" />
                <Field label="Bitiş (SS:DD)" value={quiet.end} onChangeText={(end) => setQuiet({ ...quiet, end })} keyboardType="numbers-and-punctuation" />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space(1.5) }}>
                  <Text style={{ color: colors.text, flex: 1 }}>Bitince toplu gönderilsin (kapalıysa hiç gönderilmez)</Text>
                  <Switch
                    accessibilityLabel="Bitince toplu gönderilsin"
                    value={quiet.mode === 'DIGEST'}
                    onValueChange={(v) => setQuiet({ ...quiet, mode: v ? 'DIGEST' : 'SKIP' })}
                  />
                </View>
              </>
            )}
            {error ? <Banner tone="error">{error}</Banner> : null}
            {saved && !save.isPending ? <Banner tone="success">Sessiz saatler kaydedildi.</Banner> : null}
            <Button
              title="Sessiz saatleri kaydet"
              disabled={!!error}
              loading={save.isPending}
              onPress={() => {
                setSaved(false);
                save.mutate({ quietHours: quiet }, { onSuccess: () => setSaved(true) });
              }}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}
