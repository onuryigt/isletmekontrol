import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { NotificationCategoryPref, NotificationPreferences } from '../api/types';
import { useSession } from '../lib/session';
import { ErrorAlert } from './common';

type Choice = Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push'>;

/** Kişinin hangi bildirimleri uygulamada ve telefonda alacağı. */
export function NotificationSettingsDialog({ onClose }: { onClose: () => void }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ['notification-prefs', accountId],
    queryFn: () => api.get<NotificationPreferences>('/notifications/preferences'),
    enabled: !!accountId,
  });
  const [choices, setChoices] = useState<Choice[] | null>(null);
  useEffect(() => {
    if (prefs.data && !choices) setChoices(prefs.data.categories.map(({ code, inApp, push }) => ({ code, inApp, push })));
  }, [prefs.data, choices]);
  const save = useMutation({
    mutationFn: (body: Choice[]) => api.put<NotificationPreferences>('/notifications/preferences', { categories: body }),
    onSuccess: (data) => {
      qc.setQueryData(['notification-prefs', accountId], data);
      onClose();
    },
  });

  const set = (code: Choice['code'], field: 'inApp' | 'push', value: boolean) =>
    setChoices((cs) => cs?.map((c) => (c.code === code ? { ...c, [field]: value } : c)) ?? cs);

  const data = prefs.data;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Bildirim ayarları</DialogTitle>
      <DialogContent>
        <ErrorAlert error={prefs.error ?? save.error} />
        {!data || !choices ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress size={24} aria-label="Yükleniyor" />
          </Box>
        ) : (
          <>
            {!data.pushEnabled ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                Telefon bildirimleri bu sunucuda henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.
              </Alert>
            ) : data.devices === 0 ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                Telefon bildirimi için mobil uygulamaya giriş yapıp bildirim iznini verin.
              </Alert>
            ) : null}
            <Table size="small" aria-label="Bildirim türleri">
              <TableHead>
                <TableRow>
                  <TableCell>Bildirim</TableCell>
                  <TableCell align="center">Uygulamada</TableCell>
                  <TableCell align="center">Telefonda</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.categories.map((cat) => {
                  const c = choices.find((x) => x.code === cat.code) ?? cat;
                  return (
                    <TableRow key={cat.code}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {cat.label}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {cat.locked ? `${cat.description} Kapatılamaz.` : cat.description}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Checkbox
                          checked={c.inApp}
                          disabled={cat.locked}
                          onChange={(e) => set(cat.code, 'inApp', e.target.checked)}
                          slotProps={{ input: { 'aria-label': `${cat.label}: uygulamada` } }}
                        />
                      </TableCell>
                      <TableCell align="center">
                        <Checkbox
                          checked={c.push}
                          disabled={cat.locked}
                          onChange={(e) => set(cat.code, 'push', e.target.checked)}
                          slotProps={{ input: { 'aria-label': `${cat.label}: telefonda` } }}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!choices || save.isPending} onClick={() => choices && save.mutate(choices.filter((c) => !data?.categories.find((x) => x.code === c.code)?.locked))}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
