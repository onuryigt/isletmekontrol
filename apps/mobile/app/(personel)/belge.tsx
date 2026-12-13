import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { DocumentScreen } from '../../src/screens/DocumentScreen';

/** Belge okuma ve okundu onayı. `?id=` Belgelerim listesinden ya da bildirimden gelir. */
export default function DocumentRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <DocumentScreen id={idParam(id)} />;
}
