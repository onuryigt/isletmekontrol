import { useLocalSearchParams } from 'expo-router';

import { isApprovalTab } from '../../src/lib/manager';
import { firstParam } from '../../src/lib/params';
import { ApprovalsScreen } from '../../src/screens/manager/ApprovalsScreen';

/** Yönetici: birleşik onay kutusu. `?sekme=` açılacak sekmeyi seçer. */
export default function ApprovalsRoute() {
  const { sekme } = useLocalSearchParams<{ sekme?: string }>();
  const tab = firstParam(sekme);
  return <ApprovalsScreen initialTab={isApprovalTab(tab) ? tab : undefined} />;
}
