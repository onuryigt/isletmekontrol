import { Stack, useLocalSearchParams } from 'expo-router';
import { idParam } from '../../src/lib/params';
import { useAccess, useSession } from '../../src/lib/session';
import { PosApprovals } from '../../src/screens/manager/pos/Approvals';
import { Empty, ErrorBanner, Loading } from '../../src/ui/components';

export default function ApprovalRoute() {
  const access = useAccess();
  const { accountId } = useSession();
  const { hesap, id } = useLocalSearchParams<{ hesap?: string; id?: string }>();
  if (access.isPending) return <Loading />;
  if (access.error) return <ErrorBanner error={access.error} />;
  if (!access.data?.permissions.POS_APPROVE || (hesap && hesap !== accountId)) return <Empty title="Bu hesapta talebe erişilemiyor" />;
  return <>
    <Stack.Screen options={{ title: 'Satış onayları' }} />
    <PosApprovals key={accountId + ':' + id} initialId={idParam(id)} />
  </>;
}
