import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { fmtDate } from '../../lib/format';
import { useOrdersToReceive } from '../../lib/queries';
import { VIEW_ONLY } from '../../lib/stock';
import { Card, Empty, ErrorBanner, Loading, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';

/** Tedarikçiden beklenen siparişler; beklenen günü en eski olan üstte. */
export function PurchaseOrdersScreen() {
  const router = useRouter();
  const list = useOrdersToReceive();
  const items = [...(list.data?.items ?? [])].sort((a, b) => (a.expectedDate ?? '9999').localeCompare(b.expectedDate ?? '9999') || a.no.localeCompare(b.no));
  if (list.isPending) return <Loading />;
  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <ErrorBanner error={list.error} />
      {list.data && !items.length ? <Empty title="Teslim bekleyen sipariş yok" text="Onaylanan ya da tedarikçiye gönderilen siparişler burada görünür." /> : null}
      {items.map((o) => (
        <Pressable key={o.id} accessibilityRole="button" accessibilityLabel={`${o.can.receive ? 'Teslim al' : 'Siparişi gör'}: ${o.no}`} onPress={() => router.push(`/siparis-teslim?id=${o.id}` as never)} style={{ marginBottom: space(1.5) }}>
          <Card>
            <Text style={styles.title}>{o.supplier.name}</Text>
            <Text style={styles.muted}>{`${o.branch.name} · ${o.warehouse.name}`}</Text>
            <Text style={[styles.muted, { marginTop: space(0.5) }]}>{`${o.no} · ${o.expectedDate ? fmtDate(o.expectedDate) : 'günü belli değil'} · ${o.lines.filter((l) => l.remaining > 0).length} ürün bekliyor`}</Text>
            {o.overdue ? <Text style={{ color: colors.danger, marginTop: space(0.5) }}>Gecikti</Text> : null}
            {o.can.receive ? null : <Text style={[styles.muted, { marginTop: space(0.5) }]}>{VIEW_ONLY}</Text>}
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
