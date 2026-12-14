import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { useAccess } from '../../../lib/session';
import { canManage } from '../../../lib/permissions';
import { Button } from '../../../ui/components';

export function PosShortcuts({ branchId }: { branchId?: string }) {
  const router = useRouter();
  const { data } = useAccess();
  if (!data) return null;
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
    {data.permissions.POS_APPROVE && <Button tone="plain" title="Satış onayları" onPress={() => router.push('/satis-onay')} />}
    {canManage(data, 'SALES_VIEW') && data.modules?.POS !== false && <Button tone="plain" title="Satış ve kayıplar"
      onPress={() => router.push('/satis-raporu' + (branchId ? '?sube=' + branchId : ''))} />}
    {canManage(data, 'ATTENDANCE_VIEW') && <Button tone="plain" title="Mesai çizelgesi" onPress={() => router.push('/satis-raporu?mesai=1')} />}
  </View>;
}
