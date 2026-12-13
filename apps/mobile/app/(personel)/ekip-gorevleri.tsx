import { useLocalSearchParams } from 'expo-router';

import { firstParam } from '../../src/lib/params';
import { TeamTasksScreen } from '../../src/screens/manager/TeamTasksScreen';

/** Yönetici: ekip görevleri. `?durum=DONE` tamamlananları, `?durum=REVIEW` değerlendirme bekleyenleri, `?verildi=1` başarı mesajını açar. */
export default function TeamTasksRoute() {
  const { durum, verildi } = useLocalSearchParams<{ durum?: string; verildi?: string }>();
  const d = firstParam(durum);
  return <TeamTasksScreen initialStatus={d === 'DONE' || d === 'REVIEW' ? d : 'OPEN'} created={firstParam(verildi) === '1'} />;
}
