import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { fmtDate } from '../../lib/format';
import { useIncomingTransfers } from '../../lib/queries';
import { Card, Empty, ErrorBanner, Loading, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';

/** Şubeye doğru yola çıkmış, henüz teslim alınmamış transferler. */
export function StockTransfersScreen() {
  const router = useRouter();
  const list = useIncomingTransfers();
  const items = list.data?.items ?? [];
  if (list.isPending) return <Loading />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <ErrorBanner error={list.error} />
      {list.data && !items.length ? <Empty title="Yolda ürün yok" text="Şubenize gönderilen transferler burada görünür." /> : null}
      {items.map((t) => (
        <Pressable key={t.id} accessibilityRole="button" accessibilityLabel={`Sevkiyatı aç: ${t.documentNo}`} onPress={() => router.push(`/transfer?id=${t.id}` as never)} style={{ marginBottom: space(1.5) }}>
          <Card>
            <Text style={styles.title}>{`${t.sourceBranchName} · ${t.sourceWarehouseName}`}</Text>
            <Text style={styles.muted}>{`${t.targetBranchName} · ${t.targetWarehouseName}`}</Text>
            <Text style={[styles.muted, { marginTop: space(0.5) }]}>{`${t.documentNo} · ${fmtDate(t.transferDate)} · ${t.lineCount} ürün`}</Text>
            {t.late ? <Text style={{ color: colors.danger, marginTop: space(0.5) }}>Planlanan saati geçti</Text> : null}
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
