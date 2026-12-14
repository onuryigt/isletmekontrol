import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { approvalLink } from './manager/pos/links';
import { PosShortcuts } from './manager/pos/Shortcuts';
import { Pressable, Text, View } from 'react-native';

import type { NotificationItem } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { routeForNotification } from '../lib/push';
import { useNotifications } from '../lib/queries';
import { useSession } from '../lib/session';
import { Button, Card, Empty, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

export function NotificationsScreen() {
  const list = useNotifications();
  const { api, accountId } = useSession();
  const openApproval = useRef(approvalLink());
  const qc = useQueryClient();
  const router = useRouter();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['notifications'] }), qc.invalidateQueries({ queryKey: ['notifications-unread'] })]);
  const markOne = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: refresh });
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh });
  const items = list.data?.items ?? [];

  function open(n: NotificationItem) {
    if (!n.read) markOne.mutate(n.id);
    if (n.kind === 'POS_APPROVAL' && n.entityId && accountId) {
      const path = openApproval.current(accountId, n.entityId);
      if (path) router.push(path);
      return;
    }
    const to = routeForNotification(n.kind, n.entityId);
    if (to !== '/bildirimler') router.push(to as never);
  }

  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <ErrorBanner error={list.error ?? markAll.error} />
      <PosShortcuts />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: space(1) }}>
        <Button tone="plain" title="Bildirim ayarları" onPress={() => router.push('/bildirim-ayarlari')} />
        {(list.data?.unread ?? 0) > 0 ? <Button tone="plain" title="Tümünü okundu yap" onPress={() => markAll.mutate()} disabled={markAll.isPending} /> : null}
      </View>
      {list.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty title="Bildirim yok" text="Vardiya, görev, izin ve satış uyarıları burada görünür." />
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {items.map((n, i) => (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              accessibilityLabel={`${n.read ? '' : 'Okunmamış: '}${n.title}`}
              onPress={() => open(n)}
              style={{ flexDirection: 'row', paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}
            >
              <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 5, marginRight: space(1), backgroundColor: n.read ? 'transparent' : colors.primary }} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontWeight: n.read ? '400' : '700' }}>{n.title}</Text>
                {n.body ? <Text style={{ color: colors.muted, marginTop: 2 }}>{n.body}</Text> : null}
                <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{fmtDateTime(n.createdAt)}</Text>
              </View>
            </Pressable>
          ))}
        </Card>
      )}
    </Screen>
  );
}
