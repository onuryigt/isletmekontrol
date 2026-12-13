import { useLocalSearchParams } from 'expo-router';

import { firstParam } from '../../src/lib/params';
import { WeeklySummaryScreen } from '../../src/screens/WeeklySummaryScreen';

/** Haftalık özetim. `?hafta=YYYY-AA-GG` (pazartesi) haftayı seçer; yoksa geçen hafta. */
export default function WeeklySummaryRoute() {
  const { hafta } = useLocalSearchParams<{ hafta?: string }>();
  const week = firstParam(hafta);
  return <WeeklySummaryScreen week={week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : undefined} />;
}
