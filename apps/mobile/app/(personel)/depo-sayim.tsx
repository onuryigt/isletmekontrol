import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { StockCountScreen } from '../../src/screens/stock/StockCountScreen';

export default function StockCountRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <StockCountScreen id={idParam(id)} />;
}
