import { Stack, useLocalSearchParams } from 'expo-router';
import { idParam } from '../../src/lib/params';
import { useSession } from '../../src/lib/session';
import { ManagerOnly } from '../../src/screens/manager/ManagerOnly';
import { PosReport } from '../../src/screens/manager/pos/Report';

export default function PosReportRoute() {
  const { accountId } = useSession();
  const { sube, adisyon, mesai } = useLocalSearchParams<{ sube?: string; adisyon?: string; mesai?: string }>();
  const attendance = mesai === '1';
  return <ManagerOnly permission={attendance ? 'ATTENDANCE_VIEW' : 'SALES_VIEW'}>
    <Stack.Screen options={{ title: attendance ? 'Mesai çizelgesi' : 'Satış ve kayıplar' }} />
    <PosReport key={accountId + ':' + sube + ':' + mesai + ':' + adisyon} attendance={attendance} initialBranch={idParam(sube)} ticketId={idParam(adisyon)} />
  </ManagerOnly>;
}
