import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { PersonCardScreen } from '../../src/screens/manager/StaffScreens';

/** Yönetici: kişi kartı (`?id=` üyelik kimliği). */
export default function PersonCardRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <PersonCardScreen id={idParam(id)} />;
}
