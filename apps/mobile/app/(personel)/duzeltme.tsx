import { useLocalSearchParams } from 'expo-router';

import { firstParam, idParam } from '../../src/lib/params';
import { CorrectionScreen } from '../../src/screens/manager/CorrectionScreen';

/** Yönetici: giriş-çıkış düzeltme. `?kisi=` kişiyi, `&gun=YYYY-AA-GG` günü seçer. */
export default function CorrectionRoute() {
  const { kisi, gun } = useLocalSearchParams<{ kisi?: string; gun?: string }>();
  const day = firstParam(gun);
  return <CorrectionScreen membershipId={idParam(kisi)} day={day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined} />;
}
