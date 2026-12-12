import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { ShiftRequestScreen } from '../../src/screens/ShiftRequestScreen';

/** Personel: bir vardiya için değişiklik, takas ya da devir talebi. */
export default function ShiftRequestRoute() {
  const { vardiya } = useLocalSearchParams<{ vardiya?: string }>();
  return <ShiftRequestScreen shiftId={idParam(vardiya)} />;
}
