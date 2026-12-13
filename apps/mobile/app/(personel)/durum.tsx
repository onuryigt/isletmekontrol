import { useLocalSearchParams } from 'expo-router';

import { firstParam } from '../../src/lib/params';
import type { LiveFilter } from '../../src/lib/manager';
import { LiveStatusScreen } from '../../src/screens/manager/LiveStatusScreen';

const FILTERS: LiveFilter[] = ['ALL', 'INSIDE', 'LATE', 'MISSING'];

/** Yönetici: canlı personel durumu. `?filtre=INSIDE|LATE|MISSING` listeyi süzer. */
export default function LiveStatusRoute() {
  const { filtre } = useLocalSearchParams<{ filtre?: string }>();
  const f = firstParam(filtre);
  return <LiveStatusScreen filter={FILTERS.find((x) => x === f)} />;
}
