import { useLocalSearchParams } from 'expo-router';

import { idParam } from '../../src/lib/params';
import { AnnouncementScreen } from '../../src/screens/AnnouncementScreen';

/** Tek duyuru. `?id=` Duyurular listesinden ya da bildirimden gelir. */
export default function AnnouncementRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <AnnouncementScreen id={idParam(id)} />;
}
