import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { SalesSummaryScreen } from '../../src/screens/manager/SalesSummaryScreen';

/** Yönetici: günlük satış özeti. `?sube=` bildirimdeki şubeyi seçer. */
export default function SalesRoute() {
  const { sube } = useLocalSearchParams<{ sube?: string }>();
  return <SalesSummaryScreen branchId={idParam(sube)} />;
}
