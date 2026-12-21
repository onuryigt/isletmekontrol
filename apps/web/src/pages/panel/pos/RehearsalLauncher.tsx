import { Alert, Button, Stack } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import type { PosTerminal } from '../../../lib/pos';
import { canTakePayment } from '../../../lib/posFloor';
import { POS_PATHS, type PosUnitBranch } from '../../../lib/posPanel';
import { readTerminalToken } from '../../../lib/posTerminal';
import { useSession } from '../../../lib/session';
import { createPosApi, POS_VERSION } from '../../pos/posApi';
import { t as translate } from '../../../i18n';

type Props = {
  branch: PosUnitBranch;
  refresh: () => Promise<{ ready: boolean; tables: boolean }>;
};

// /satis uses this browser's device token, independently of the branch selected
// in the panel. Check the exact terminal id; branch names need not be unique.
export function RehearsalLauncher({ branch, refresh }: Props) {
  const { api, view, fetchImpl, accountId } = useSession();
  const navigate = useNavigate();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, []);
  if (view || !accountId) return null;
  const terminalPath = POS_PATHS.terminals + '?sube=' + encodeURIComponent(branch.id);
  const open = async () => {
    if (busy) return;
    const run = ++generation.current;
    const token = readTerminalToken();
    if (!token) {
      setMessage(translate('Bu tarayıcı eşleşmemiş. Terminal ve PIN ekranında bu cihazı seçin veya eşleme kodunu deneme kasasına girin.'));
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const device = createPosApi({ fetchImpl, getDeviceToken: () => token, getSessionToken: () => null });
      const [home, terminals, setup] = await Promise.all([
        device.home(accountId),
        api.get<PosTerminal[]>('/pos/terminals?branchId=' + encodeURIComponent(branch.id)),
        refresh(),
      ]);
      if (run !== generation.current) return;
      if (!setup.ready || token !== readTerminalToken()) {
        setMessage(translate('Kasa ayarları veya eşleme değişti. Şubeyi yeniden kontrol edin.'));
      } else if (!home.terminal?.id || home.terminal.accountId !== accountId || home.terminal.businessId !== branch.businessId || !terminals.some(t =>
        t.id === home.terminal.id && t.businessId === branch.businessId && t.branchId === branch.id && t.status === 'PAIRED')) {
        setMessage(translate('Bu cihaz seçili şubeyle eşleşmiyor. Çalışan kasayı değiştirmeden doğru şubenin deneme cihazını kullanın.'));
      } else if (!Array.isArray(home.staff) || !home.staff.some(member => member.locked === false)) {
        setMessage(translate('Bu terminalde giriş yapabilen personel yok. PIN ve personel yetkilerini kontrol edin.'));
      } else if ((home.minimumVersion ?? 1) > POS_VERSION) {
        setMessage(translate('Kasa sürümü eski. Provadan önce uygulamayı güncelleyin.'));
      } else if (!home.settings || !canTakePayment(home.settings.role) ||
        !(home.settings.settings.quickSales || (home.settings.settings.tableSales && setup.tables))) {
        setMessage(translate('Bu terminalde satış ve tahsilat provası yapılamıyor. Kasa rolünü ve satış ayarlarını kontrol edin.'));
      } else {
        navigate(POS_PATHS.screen);
      }
    } catch (err) {
      if (run === generation.current) setMessage(err instanceof ApiError && err.code === 'POS_ACCOUNT_MISMATCH'
        ? translate('Bu kasa başka bir hesaba bağlı. Seçili hesap için ayrı bir tarayıcı veya profil kullanın.')
        : translate('Terminal doğrulanamadı. İnternet bağlantısını ve eşleme durumunu kontrol edip tekrar deneyin.'));
    } finally {
      if (run === generation.current) setBusy(false);
    }
  };
  return <Stack gap={1} sx={{ mt: 2 }}>
    <Button sx={{ minHeight: 44, alignSelf: 'flex-start' }} variant="contained" disabled={busy} onClick={() => void open()}>
      {busy ? translate('Şube ve cihaz doğrulanıyor…') : translate('Kasayı aç')}
    </Button>
    {message && <Alert severity="warning">{message} <Button component={Link} to={terminalPath}>{translate('Terminal ve PIN')}</Button></Alert>}
  </Stack>;
}
