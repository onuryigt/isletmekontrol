import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useNotifications } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { readKey, writeKey } from '../../../lib/storage';
import { Banner, Button, ErrorBanner } from '../../../ui/components';

const topics = [
  { kind: 'POS_DRAWER_OPEN', label: 'Kasa açılışı' },
  { kind: 'POS_DELIVERY', label: 'Paket servis' },
  { kind: 'SALES_SUSPICIOUS', label: 'Şüpheli işlem' },
];

/** Bildirim kutusundaki okunmamış uyarıları onayların yanında gösterir. */
export function PosNotices({ branches, branch }: { branches: { id: string; name: string }[]; branch: string }) {
  const { accountId, user, api } = useSession();
  const key = 'ik.pos.notices.' + accountId + '.' + user?.id;
  const list = useNotifications();
  const alertsQuery = useQuery({
    queryKey: ['pos-notices', accountId, user?.id], enabled: !!accountId && !!branches.length, refetchInterval: 30000,
    queryFn: () => api.get<{ sessions: { branchId: string; openedAt: string }[]; orders: { branchId: string; count: number }[] }>('/pos-admin/mobile/notices'),
  });
  const [settings, setSettings] = useState(false);
  const [muted, setMuted] = useState<string[]>();
  useEffect(() => {
    let active = true;
    setMuted(undefined);
    void readKey(key).then(v => { if (active) setMuted(v?.split(',').filter(Boolean) ?? []); });
    return () => { active = false; };
  }, [key]);
  if (!muted || !user || !accountId) return null;
  const alerts: { id: string; title: string }[] = (list.data?.items ?? []).filter(n => !branch && !n.read && n.kind === 'SALES_SUSPICIOUS' && !muted.includes(n.kind));
  for (const b of branches) {
    if (branch && branch !== b.id) continue;
    const session = alertsQuery.data?.sessions.find(s => s.branchId === b.id);
    const pending = alertsQuery.data?.orders.find(o => o.branchId === b.id);
    if (session && !muted.includes('POS_DRAWER_OPEN')) alerts.push({
      id: 'drawer-' + b.id, title: b.name + ' · Kasa açıldı · ' + new Date(session.openedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }),
    });
    if (pending && !muted.includes('POS_DELIVERY')) alerts.push({ id: 'order-' + b.id, title: b.name + ' · Bekleyen paket ' + pending.count });
  }
  return <>
    <Button title="Bildirim tercihleri" tone="plain" onPress={() => setSettings(!settings)} />
    {settings && <>
      <Text>Bu telefonda satış onaylarının yanında göster</Text>
      {topics.map(t => <View key={t.kind} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 }}>
        <Text>{t.label}</Text>
        <Switch accessibilityLabel={t.label} value={!muted.includes(t.kind)} onValueChange={enabled => {
          const next = enabled ? muted.filter(k => k !== t.kind) : [...muted, t.kind];
          setMuted(next);
          void writeKey(key, next.join(','));
        }} />
      </View>)}
    </>}
    <ErrorBanner error={alertsQuery.error ?? list.error} />
    {alerts.slice(0, settings ? alerts.length : 3).map(n => <Banner key={n.id} tone="warning">{n.title}</Banner>)}
  </>;
}
