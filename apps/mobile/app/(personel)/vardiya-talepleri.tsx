import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { ShiftRequestsScreen } from '../../src/screens/manager/ShiftRequestsScreen';

/** Yönetici: vardiya talepleri. `?id=` bildirimden gelinen talebi öne alır. */
export default function ShiftRequestsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <ShiftRequestsScreen focusId={idParam(id)} />;
}
