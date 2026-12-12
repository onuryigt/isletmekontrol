import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { ShiftsScreen } from '../../src/screens/ShiftsScreen';

/** Vardiyam. `?talep=` bildirimden gelinen vardiya talebini öne alır. */
export default function ShiftsRoute() {
  const { talep } = useLocalSearchParams<{ talep?: string }>();
  return <ShiftsScreen focusRequestId={idParam(talep)} />;
}
