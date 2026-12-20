/**
 * Görüntüleme sekmesinin açılış sayfası. Yönetici panelinin bıraktığı tek
 * kullanımlık anahtarı okur, hemen siler ve görüntülemeyi bu sekmeye
 * (sessionStorage) taşır. Jeton adres çubuğunda, geçmişte ya da sunucu
 * kayıtlarında görünmez.
 */
import { Alert, Box, Button } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { Loading } from '../../components/common';
import { VIEW_KEY } from '../../lib/session';
import { VIEW_HANDOFF_PREFIX } from './platformApi';

/** Testlerde değiştirilir: sayfayı yeniden yükleyerek panele geçer. */
export const viewNavigation = { go: (path: string) => window.location.replace(path) };

export function takeHandoff(search: string): boolean {
  const key = new URLSearchParams(search).get('k');
  if (!key || !/^[a-z0-9]{8,64}$/.test(key)) return false;
  const storageKey = VIEW_HANDOFF_PREFIX + key;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(storageKey);
    localStorage.removeItem(storageKey);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { token?: string; accountId?: string; expiresAt?: string };
    if (!v.token || !v.accountId || !v.expiresAt || new Date(v.expiresAt).getTime() <= Date.now()) return false;
    sessionStorage.setItem(VIEW_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function ViewHandoffPage() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (takeHandoff(window.location.search)) viewNavigation.go('/panel');
    else setFailed(true);
  }, []);
  if (!failed) return <Loading label="Görüntüleme açılıyor" />;
  return (
    <Box sx={{ p: 3, maxWidth: 480, mx: 'auto' }}>
      <Alert severity="warning" sx={{ mb: 2 }}>
        Bu görüntüleme bağlantısı kullanılmış ya da süresi dolmuş. Yönetici panelinden yeniden açın.
      </Alert>
      <Button component={RouterLink} to={adminPath()} variant="contained">
        Yönetici paneli
      </Button>
    </Box>
  );
}
