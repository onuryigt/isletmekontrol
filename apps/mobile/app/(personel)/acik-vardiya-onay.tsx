import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { OpenShiftApprovalsScreen } from '../../src/screens/manager/OpenShiftApprovalsScreen';

/** Yönetici: açık vardiyalar ve başvuranlar. `?id=` bildirimden gelinen vardiyayı öne alır. */
export default function OpenShiftApprovalsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <OpenShiftApprovalsScreen focusId={idParam(id)} />;
}
