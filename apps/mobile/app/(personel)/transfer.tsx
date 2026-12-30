import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { StockTransferScreen } from '../../src/screens/stock/StockTransferScreen';

export default function StockTransferRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <StockTransferScreen id={idParam(id)} />;
}
