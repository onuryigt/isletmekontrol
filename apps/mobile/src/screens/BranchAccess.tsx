import { useEffect, useState } from 'react';
import { AppState, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { canReadRevenue, getRuntime, readBusinessDay, runtimeBranches, runtimePermissions, type Branch, type BusinessDay, type Runtime, type Surface } from '../api/branchRuntime';
import { useSession } from '../lib/session';
import { Button, Card, Loading } from '../ui/components';
import { colors, space } from '../ui/theme';

const titles: Record<Surface, string> = { owner: 'Yönetim', waiter: 'Garson', cashier: 'Kasa', courier: 'Kurye' };
type Props = { accountId: string; membershipId: string; grants: ReturnType<typeof runtimePermissions> };

let nextRequest = 0;
export function BranchAccess(props: Props) {
  const [open, toggle] = useState(false);
  const [active, foreground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => foreground(state === 'active'));
    return () => subscription.remove();
  }, []);
  return <>
    <Button tone="plain" title={open ? 'Şube erişimini gizle' : 'Şube erişimim'} onPress={() => toggle(!open)} />
    {open && active && <AccessPanel {...props} />}
  </>;
}

function AccessPanel({ accountId, membershipId, grants }: Props) {
  const { api, accountId: current } = useSession();
  const [selected, choose] = useState('');
  // Never resume even an in-flight request from a previous foreground session.
  const [request] = useState(() => ++nextRequest);
  const key = ['branch-access-v1', accountId, membershipId, grants, request];
  const options = { retry: false, gcTime: 0, staleTime: 0, refetchOnMount: 'always' as const, refetchInterval: 30_000 };
  const branches = useQuery({
    ...options, refetchInterval: 90_000, queryKey: key, enabled: current === accountId, queryFn: () => runtimeBranches(api, grants),
  });
  const list = branches.isSuccess && branches.fetchStatus === 'idle' ? branches.data : [];
  const branch = list.length === 1 ? list[0] : list.find(b => b.id === selected);
  const runtime = useQuery({
    ...options, queryKey: [...key, branch?.businessId, branch?.id, branches.dataUpdatedAt],
    enabled: !!branch && current === accountId,
    queryFn: () => {
      if (!branch || current !== accountId) throw new Error();
      return getRuntime(api, { accountId, businessId: branch.businessId, branchId: branch.id });
    },
  });
  if (current !== accountId) return null;
  const failed = branches.isError || branches.isPaused || (!!branch && (runtime.isError || runtime.isPaused));
  const data = branch && runtime.isSuccess && runtime.fetchStatus === 'idle' ? runtime.data : null;
  return <Card style={{ marginBottom: space(1.5) }}>
    {failed ? <>
      <Text>Şube erişimi doğrulanamadı. Bağlantınızı kontrol edin.</Text>
      <Button title="Tekrar dene" onPress={() => void branches.refetch()} />
    </> : branches.isFetching || (branch && !data) ? <Loading /> : !branch ?
      list.length ? list.map(b => <Button key={b.id} tone="plain" title={b.businessName + ' · ' + b.name} onPress={() => choose(b.id)} />)
        : <Text>Yetkili olduğunuz şube bulunamadı.</Text>
      : data ? <>
        <Text style={{ fontWeight: '700', color: colors.text }}>{branch.businessName} · {branch.name}</Text>
        <Text style={{ color: colors.muted, marginVertical: space(1) }}>
          {data.surfaces.length ? 'Yetkili ekranlarınız · ' + data.surfaces.map(k => titles[k]).join(', ') : 'Bu şubede satış ekranı yetkiniz yok.'}
        </Text>
        {canReadRevenue(accountId, branch, data) &&
          <DayRevenue key={[accountId, membershipId, branch.id, data.revision, data.checkedAt].join('/')}
            accountId={accountId} branch={branch} runtime={data} />}
        {data.capabilities.setupAi && <Text>Yapay zekâ ile kurulum yetkiniz var. Şube ayarlarını panelden kontrol edin.</Text>}
        {list.length > 1 && <Button tone="plain" title="Şube değiştir" onPress={() => choose('')} />}
      </> : null}
  </Card>;
}

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2 });

function DayRevenue({ accountId, branch, runtime }: { accountId: string; branch: Branch; runtime: Runtime }) {
  const { api, accountId: current } = useSession();
  const [day, setDay] = useState<BusinessDay | null>();
  useEffect(() => {
    let live = true;
    if (accountId !== current) return;
    setDay(undefined);
    void readBusinessDay(api, accountId, branch, runtime)
      .then(result => { if (live) setDay(result); })
      .catch(() => { if (live) setDay(null); });
    return () => { live = false; };
  }, [api, accountId, current, branch, runtime]);
  if (accountId !== current) return null;
  if (day === undefined) return <Loading />;
  if (!day) return <Text>Güncel ciro doğrulanamadı.</Text>;
  const [year, month, date] = day.localFrom.slice(0, 10).split('-');
  return <>
    <Text style={{ color: colors.muted }}>İş günü net cirosu · {date}.{month}.{year}</Text>
    <Text style={{ color: colors.text, fontSize: 24, fontWeight: '700' }}>{money.format(day.revenue / 100)}</Text>
    <Text style={{ color: colors.muted, marginBottom: space(1) }}>
      {day.receipts} fiş · Şube saatiyle {day.localFrom.slice(11)} – ertesi gün {day.localTo.slice(11)}
    </Text>
  </>;
}
