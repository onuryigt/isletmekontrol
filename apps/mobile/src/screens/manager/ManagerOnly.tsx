import type { ReactNode } from 'react';

import { canManage, isOwner, moduleOffFor, PermissionKey } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { Empty, ErrorBanner, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';

/**
 * Yönetici ekranlarının kapısı: rolde ilgili izin (yalnız kendisi kapsamı
 * dışında) yoksa ekranın içi hiç çizilmez, sunucuya istek de gitmez. Asıl
 * yetki kontrolü yine sunucuda; bu yalnızca personelin boş ya da hatalı bir
 * ekranla karşılaşmaması için. Bildirimden gelen bağlantı da buradan geçer.
 */
export function ManagerOnly({ permission, children }: { permission: PermissionKey; children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (access.error) {
    return (
      <Screen>
        <ErrorBanner error={access.error} />
      </Screen>
    );
  }
  const off = moduleOffFor(access.data, permission);
  if (off) {
    return (
      <Screen>
        <Empty
          title={`${off.label} modülü kapalı`}
          text={
            isOwner(access.data)
              ? 'Bu modülü web panelinde Ayarlar > Modüller sayfasından açabilirsiniz.'
              : 'Bu hesapta bu modül kullanılmıyor. Açılması için hesap sahibiyle görüşün.'
          }
        />
      </Screen>
    );
  }
  if (!canManage(access.data, permission)) {
    return (
      <Screen>
        <Empty title="Bu ekran yöneticiler için" text="Rolünüzde bu işi yapma yetkisi yok. Bir yanlışlık olduğunu düşünüyorsanız yöneticinizle görüşün." />
      </Screen>
    );
  }
  return <>{children}</>;
}
