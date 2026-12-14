import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { Card, SectionTitle } from '../../ui/components';
import { fmtMoney } from '../../lib/format';

export interface DrawerDay {
  branchId: string;
  name: string;
  day: string;
  timezone: string;
  z: { zNo: string; total: number }[];
  diff: number;
  closing?: string;
  total: number;
  unpaid: number;
  open: { id: string; name: string; total: number; unpaid: number; openedAt: string }[];
}

const statuses: Record<string,string> = { SUBMITTED: 'Onay bekliyor', REOPENED: 'Yeniden açıldı', APPROVED: 'Onaylandı', DRAFT: 'Taslak' };
export function DrawerSummary({ rows }: { rows: DrawerDay[] }) {
  const [selected, select] = useState('');
  const router = useRouter();
  return <>
    <SectionTitle>Kasa ve gün sonu</SectionTitle>
    {rows.map(r => <Card key={r.branchId}>
      <Text>{r.name} · {r.day}</Text>
      <Text>{statuses[r.closing ?? ''] ?? 'Henüz kapanmadı'} · Kasa farkı {fmtMoney(r.diff)}</Text>
      {r.z.map((z,i) => <Text key={i}>Z {z.zNo} · {fmtMoney(z.total)}</Text>)}
      <Pressable accessibilityRole="button" onPress={() => select(selected === r.branchId ? '' : r.branchId)}>
        <Text>{r.open.length ? r.open.length + ' açık adisyon · ' + fmtMoney(r.total) + ' · Kalan ' + fmtMoney(r.unpaid) : 'Açık adisyon yok.'}</Text>
      </Pressable>
      {r.open.length > 0 && <Text>En uzun açık · {r.open[0].name} · {new Date(r.open[0].openedAt).toLocaleString('tr-TR', { timeZone: r.timezone })}</Text>}
      {selected === r.branchId && r.open.map(t => <Pressable key={t.id} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}
        onPress={() => router.push('/satis-raporu?sube=' + r.branchId + '&adisyon=' + t.id)}>
        <Text>{t.name} · Kalan {fmtMoney(t.unpaid)} ›</Text>
      </Pressable>)}
    </Card>)}
  </>;
}
