import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { PurchaseReceiveScreen } from '../../src/screens/stock/PurchaseReceiveScreen';

export default function PurchaseReceiveRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <PurchaseReceiveScreen id={idParam(id)} />;
}
