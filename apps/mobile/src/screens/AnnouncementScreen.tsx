/**
 * Tek duyuru (42. aşama). Açılınca bir kez okundu olarak işaretlenir.
 */
import { useEffect, useRef } from 'react';
import { Image, Text } from 'react-native';

import { fmtDateTime } from '../lib/format';
import { useAccountMutation, useMyAnnouncement } from '../lib/queries';
import { useSession } from '../lib/session';
import { Card, Empty, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

const READ_INVALIDATE = ['my-announcements', 'notifications', 'notifications-unread'];

export function AnnouncementScreen({ id }: { id: string | undefined }) {
  const { api } = useSession();
  const detail = useMyAnnouncement(id);
  const a = detail.data;
  const markRead = useAccountMutation((x, annId: string) => x.post(`/announcements/my/${annId}/read`), READ_INVALIDATE);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (a && !a.read && sent.current !== a.id) {
      sent.current = a.id;
      markRead.mutate(a.id);
    }
  }, [a, markRead]);

  if (!id) return <Empty title="Duyuru bulunamadı" />;
  return (
    <Screen refreshing={detail.isRefetching} onRefresh={() => void detail.refetch()}>
      <ErrorBanner error={detail.error} />
      {detail.isPending ? (
        <Loading />
      ) : a ? (
        <Card accessibilityLabel={a.title}>
          <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>
            {a.title}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>{[a.createdByName, a.sentAt ? fmtDateTime(a.sentAt) : null].filter(Boolean).join(' · ')}</Text>
          {a.hasImage ? (
            <Image
              accessibilityLabel="Duyuru görseli"
              source={api.imageSource(`/announcements/my/${a.id}/image`)}
              style={{ width: '100%', height: 260, marginTop: space(2), borderRadius: 8, backgroundColor: colors.border }}
              resizeMode="contain"
            />
          ) : null}
          <Text style={{ color: colors.text, fontSize: 16, lineHeight: 23, marginTop: space(2) }}>{a.body}</Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: space(2) }}>
            {a.read || markRead.isSuccess ? 'Okundu olarak işaretlendi; yöneticiniz duyuruyu okuduğunuzu görür.' : 'Okundu olarak işaretleniyor.'}
          </Text>
          <ErrorBanner error={markRead.error} />
        </Card>
      ) : null}
    </Screen>
  );
}
