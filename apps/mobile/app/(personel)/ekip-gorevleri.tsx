import { useLocalSearchParams } from 'expo-router';

import { firstParam } from '../../src/lib/params';
import { TeamTasksScreen } from '../../src/screens/manager/TeamTasksScreen';

/** Yönetici: ekip görevleri. `?durum=DONE` tamamlananları, `?verildi=1` başarı mesajını açar. */
export default function TeamTasksRoute() {
  const { durum, verildi } = useLocalSearchParams<{ durum?: string; verildi?: string }>();
  return <TeamTasksScreen initialStatus={firstParam(durum) === 'DONE' ? 'DONE' : 'OPEN'} created={firstParam(verildi) === '1'} />;
}
