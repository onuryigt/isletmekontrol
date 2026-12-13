/**
 * Duyurular (42. aşama): yöneticinin gönderdiği duyurular. Okunmamışlar
 * üstte; açılan duyuru okundu sayılır ve yönetici bunu görür.
 */
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import type { MyAnnouncement } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useMyAnnouncements } from '../lib/queries';
import { Chip, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

function AnnouncementRow({ item }: { item: MyAnnouncement }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}: ${item.read ? 'okundu' : 'okunmadı'}`}
      onPress={() => router.push(`/duyuru?id=${encodeURIComponent(item.id)}` as never)}
      style={({ pressed }) => ({
        backgroundColor: colors.card,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.border,
        padding: space(2),
        marginBottom: space(1),
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontWeight: item.read ? '600' : '700', fontSize: 16, color: colors.text }}>{item.title}</Text>
      <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {item.body}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space(1) }}>
        {!item.read ? (
          <View style={{ marginRight: space(1) }}>
            <Chip label="Yeni" color={colors.info} />
          </View>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {[item.createdByName, item.sentAt ? fmtDateTime(item.sentAt) : null, item.hasImage ? 'görselli' : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

export function AnnouncementsScreen() {
  const my = useMyAnnouncements();
  const items = my.data?.items ?? [];
  const unread = items.filter((a) => !a.read);
  const read = items.filter((a) => a.read);
  return (
    <Screen refreshing={my.isRefetching} onRefresh={() => void my.refetch()}>
      <ErrorBanner error={my.error} />
      {my.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        my.error ? null : <Empty title="Henüz duyuru yok" text="Yöneticiniz bir duyuru gönderdiğinde burada görünür ve telefonunuza bildirim gelir." />
      ) : (
        <>
          {unread.length > 0 ? (
            <View accessibilityLabel="Okunmamış duyurular">
              <SectionTitle>{`Okunmamış (${unread.length})`}</SectionTitle>
              {unread.map((a) => (
                <AnnouncementRow key={a.id} item={a} />
              ))}
            </View>
          ) : null}
          {read.length > 0 ? (
            <View accessibilityLabel="Okunan duyurular">
              <SectionTitle>{unread.length ? 'Okuduklarınız' : 'Duyurular'}</SectionTitle>
              {read.map((a) => (
                <AnnouncementRow key={a.id} item={a} />
              ))}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}
