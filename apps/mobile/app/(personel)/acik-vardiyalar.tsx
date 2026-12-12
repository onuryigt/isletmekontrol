import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { OpenShiftsScreen } from '../../src/screens/OpenShiftsScreen';

/** Personel: başvurulabilecek açık vardiyalar. `?id=` bildirimden gelinen vardiyayı öne alır. */
export default function OpenShiftsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <OpenShiftsScreen focusId={idParam(id)} />;
}
