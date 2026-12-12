import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { ShiftPlanScreen } from '../../src/screens/manager/ShiftPlanScreen';

/** Yönetici: şubenin haftalık vardiya planı. `?sube=` şubeyi seçer. */
export default function ShiftPlanRoute() {
  const { sube } = useLocalSearchParams<{ sube?: string }>();
  return <ShiftPlanScreen branchId={idParam(sube)} />;
}
