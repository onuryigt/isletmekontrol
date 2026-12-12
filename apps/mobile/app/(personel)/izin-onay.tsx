import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { LeaveApprovalsScreen } from '../../src/screens/manager/LeaveApprovalsScreen';

/** Yönetici: izin onayları. `?id=` bildirimden gelinen talebi öne alır. */
export default function LeaveApprovalsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <LeaveApprovalsScreen focusId={idParam(id)} />;
}
