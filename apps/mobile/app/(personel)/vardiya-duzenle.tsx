import { useLocalSearchParams } from 'expo-router';

import { firstParam, idParam } from '../../src/lib/params';
import { ShiftEditorScreen } from '../../src/screens/manager/ShiftEditorScreen';

/** Yönetici: vardiya yaz (`?sube=&gun=&kisi=`) ya da düzenle (`?id=&sube=&gun=`). */
export default function ShiftEditorRoute() {
  const { id, sube, gun, kisi } = useLocalSearchParams<{ id?: string; sube?: string; gun?: string; kisi?: string }>();
  const day = firstParam(gun);
  return (
    <ShiftEditorScreen
      shiftId={idParam(id)}
      branchId={idParam(sube)}
      day={day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined}
      membershipId={idParam(kisi)}
    />
  );
}
