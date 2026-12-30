import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';

import { fmtDate } from '../../lib/format';
import { useAccountMutation, useStockCounts, useStockWarehouses } from '../../lib/queries';
import { Button, Card, Empty, ErrorBanner, Loading, SectionTitle, styles } from '../../ui/components';
import { Choice } from '../../ui/Choice';
import { Screen } from '../../ui/Screen';
import { space } from '../../ui/theme';

/** Açık depo sayımları ve yeni sayım. Sayımın içi `StockCountScreen`. */
export function StockCountsScreen() {
  const router = useRouter();
  const counts = useStockCounts();
  const warehouses = useStockWarehouses();
  const [picked, setPicked] = useState('');
  const items = counts.data?.items ?? [];
  const depots = warehouses.data?.items ?? [];
  const warehouseId = depots.length === 1 ? depots[0].id : picked;
  const open = (id: string) => router.push(`/depo-sayim?id=${id}` as never);
  const create = useAccountMutation(
    (api, id: string) => api.post<{ created: string[]; results: { countId: string | null }[] }>('/stock/counts', { warehouseIds: [id] }),
    ['stock-counts'],
  );
  // Depoda bugün için kart zaten açıksa sunucu yenisini açmaz, onun kimliğini söyler.
  const start = () =>
    create.mutate(warehouseId, {
      onSuccess: (r) => {
        const id = r.created[0] ?? r.results[0]?.countId;
        if (id) open(id);
      },
    });

  if (counts.isPending) return <Loading />;
  return (
    <Screen refreshing={counts.isRefetching} onRefresh={() => void counts.refetch()}>
      <ErrorBanner error={counts.error} />
      {counts.data && !items.length ? <Empty title="Açık sayım yok" text="Aşağıdan bir depo seçip saymaya başlayın." /> : null}
      {items.map((c) => (
        <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={`Sayımı aç: ${c.warehouseName}`} onPress={() => open(c.id)} style={{ marginBottom: space(1.5) }}>
          <Card>
            <Text style={styles.title}>{c.warehouseName}</Text>
            <Text style={styles.muted}>{`${c.branchName} · ${fmtDate(c.countDate)} · ${c.createdByName}`}</Text>
            <Text style={[styles.muted, { marginTop: space(0.5) }]}>{`${c.countedCount} / ${c.lineCount} ürün sayıldı`}</Text>
          </Card>
        </Pressable>
      ))}
      {counts.data?.canCreate ? (
        <>
          <SectionTitle>Yeni sayım</SectionTitle>
          <ErrorBanner error={warehouses.error} />
          <Choice label="Depo" options={depots.map((w) => ({ value: w.id, label: `${w.name} · ${w.branchName}` }))} value={warehouseId} onChange={setPicked} />
          {depots.length === 1 ? <Text style={[styles.muted, { marginBottom: space(1.5) }]}>{`${depots[0].name} · ${depots[0].branchName}`}</Text> : null}
          <ErrorBanner error={create.error} />
          <Button title="Sayımı başlat" onPress={start} disabled={!warehouseId} loading={create.isPending} large />
        </>
      ) : null}
    </Screen>
  );
}
