import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Switch, Text, View } from 'react-native';

import type { NotificationCategoryPref, NotificationPreferences } from '../api/types';
import { useNotificationPrefs } from '../lib/queries';
import { useSession } from '../lib/session';
import { Banner, Card, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

type Choice = Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push'>;

/** Hangi bildirimlerin uygulamada ve telefonda gösterileceği; her değişiklik hemen kaydedilir. */
export function NotificationSettingsScreen() {
  const prefs = useNotificationPrefs();
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (choice: Choice) => api.put<NotificationPreferences>('/notifications/preferences', { categories: [choice] }),
    onSuccess: (data) => qc.setQueryData(['notification-prefs', accountId], data),
  });
  const data = prefs.data;

  function toggle(cat: NotificationCategoryPref, field: 'inApp' | 'push', value: boolean) {
    save.mutate({ code: cat.code, inApp: cat.inApp, push: cat.push, [field]: value });
  }

  return (
    <Screen refreshing={prefs.isRefetching} onRefresh={() => void prefs.refetch()}>
      <ErrorBanner error={prefs.error ?? save.error} />
      {!data ? (
        <Loading />
      ) : (
        <>
          {!data.pushEnabled ? (
            <Banner tone="info">Telefon bildirimleri henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.</Banner>
          ) : data.devices === 0 ? (
            <Banner tone="info">Bu telefona bildirim gelmesi için uygulamaya bildirim izni verin.</Banner>
          ) : null}
          <Card style={{ paddingVertical: 0 }}>
            {data.categories.map((cat, i) => (
              <View key={cat.code} style={{ paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{cat.label}</Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>{cat.locked ? `${cat.description} Kapatılamaz.` : cat.description}</Text>
                {(['inApp', 'push'] as const).map((field) => (
                  <View key={field} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space(1) }}>
                    <Text style={{ color: colors.text }}>{field === 'inApp' ? 'Uygulamada' : 'Telefonda'}</Text>
                    <Switch
                      accessibilityLabel={`${cat.label}: ${field === 'inApp' ? 'uygulamada' : 'telefonda'}`}
                      value={cat[field]}
                      disabled={cat.locked || save.isPending}
                      onValueChange={(v) => toggle(cat, field, v)}
                    />
                  </View>
                ))}
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
