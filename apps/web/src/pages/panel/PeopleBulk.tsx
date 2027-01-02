/** Kişiler listesinde toplu işlem: rol değiştirme, pasife alma, yeniden etkinleştirme. Her kişi ayrı işlenir; atlananlar nedeniyle yazılır. */
import { Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { Member } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { BULK_MAX, type BulkResult } from '../../lib/memberAccess';
import { useAccountMutation } from '../../lib/queries';
import { hasOpenWork, OpenWorkLines, useDepartureChecks } from './person/OpenWork';

type Action = 'ROLE' | 'DISABLE' | 'ENABLE';

export function PeopleBulkBar({ selected, roles, onAll, onDone, onCancel }: { selected: Member[]; roles: { id: string; name: string; isOwner?: boolean }[]; onAll(): void; onDone(): void; onCancel(): void }) {
  const [action, setAction] = useState<Action | null>(null);
  const tooMany = selected.length > BULK_MAX;
  const off = !selected.length || tooMany;
  return (
    <Paper variant="outlined" sx={{ position: 'sticky', top: 64, zIndex: 2, p: 1.5, mb: 2 }} role="group" aria-label={t('Toplu işlem')}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <Typography variant="body2" sx={{ fontWeight: 600, mr: 'auto' }} aria-live="polite">
          {t('{n} kişi seçildi', { n: selected.length })}
        </Typography>
        <Button size="small" sx={{ minHeight: 44 }} onClick={onAll}>
          {t('Listedekileri seç')}
        </Button>
        {roles.length > 0 && (
          <Button size="small" variant="outlined" sx={{ minHeight: 44 }} disabled={off} onClick={() => setAction('ROLE')}>
            {t('Rolü değiştir')}
          </Button>
        )}
        <Button size="small" variant="outlined" sx={{ minHeight: 44 }} disabled={off} onClick={() => setAction('ENABLE')}>
          {t('Etkinleştir')}
        </Button>
        <Button size="small" variant="outlined" color="error" sx={{ minHeight: 44 }} disabled={off} onClick={() => setAction('DISABLE')}>
          {t('Pasife al')}
        </Button>
        <Button size="small" sx={{ minHeight: 44 }} onClick={onCancel}>
          {t('Vazgeç')}
        </Button>
      </Stack>
      {tooMany && (
        <Typography variant="body2" color="error" sx={{ mt: 1 }}>
          {t('Bir seferde en çok {n} kişi seçin.', { n: BULK_MAX })}
        </Typography>
      )}
      {action && <BulkDialog key={action} action={action} members={selected} roles={roles} onClose={() => setAction(null)} onDone={() => { setAction(null); onDone(); }} />}
    </Paper>
  );
}

function BulkDialog({ action, members: chosen, roles, onClose, onDone }: { action: Action; members: Member[]; roles: { id: string; name: string; isOwner?: boolean }[]; onClose(): void; onDone(): void }) {
  // Liste kayıttan sonra yenilenir; sonuç penceresi seçildiği andaki adları kullanır.
  const [members] = useState(chosen);
  const [roleId, setRoleId] = useState('');
  // Pasife almadan önce tek kişilik düzenlemedeki gibi açık işlere bakılır. Açık işi olan ancak
  // tek tek işaretlenirse, bakılamayan ise hiç gönderilmez.
  const checks = useDepartureChecks(action === 'DISABLE' ? members.filter((m) => m.status === 'ACTIVE').map((m) => m.id) : []);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const busyPeople = members.flatMap((m) => {
    const work = checks.results[m.id];
    return work && work !== 'failed' && hasOpenWork(work) ? [{ m, work }] : [];
  });
  const unknown = members.filter((m) => checks.failed.includes(m.id));
  const sent = members.filter((m) => !unknown.includes(m) && (accepted.has(m.id) || !busyPeople.some((b) => b.m.id === m.id)));
  const keepsPin = Object.values(checks.results).some((w) => w !== 'failed' && w.hasPin);
  const accept = (id: string) =>
    setAccepted((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const save = useAccountMutation<void, BulkResult>(
    (api) => api.post('/members/bulk', { action, ...(action === 'ROLE' ? { roleId } : {}), members: sent.map((m) => ({ id: m.id, expectedVersion: m.version })) }),
    ['members', 'personnel-people', 'personnel-person', 'members-overview', 'pos-pin-status', 'pos-staff'],
  );
  const nameOf = (id: string) => members.find((m) => m.id === id)?.user.fullName ?? '';
  const r = save.data;
  const title = action === 'ROLE' ? t('Rolü değiştir') : action === 'ENABLE' ? t('Etkinleştir') : t('Pasife al');
  if (r) {
    const skipped = r.items.filter((i) => i.result === 'SKIPPED');
    const pins = r.items.filter((i) => i.pinRemoved);
    return (
      <Dialog open onClose={save.isPending ? undefined : onDone} maxWidth="sm" fullWidth aria-labelledby="toplu-kisi-baslik">
        <DialogTitle id="toplu-kisi-baslik">{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Alert severity={skipped.length ? 'warning' : 'success'}>
              {[t('{n} kişi güncellendi', { n: r.done }), r.unchanged > 0 && t('{n} kişi zaten bu durumdaydı', { n: r.unchanged }), r.skipped > 0 && t('{n} kişi atlandı', { n: r.skipped })].filter(Boolean).join(' · ')}
            </Alert>
            {pins.length > 0 && <Alert severity="info">{t('Yeni rol kasada geçmediği için kasa PIN’i kaldırılanlar: {adlar}', { adlar: pins.map((i) => nameOf(i.id)).join(', ') })}</Alert>}
            {skipped.length > 0 && (
              <Box component="ul" aria-label={t('Atlananlar')} sx={{ m: 0, pl: 2.5 }}>
                {skipped.map((i) => (
                  <li key={i.id}>
                    <strong>{nameOf(i.id)}</strong>: {i.message}
                  </li>
                ))}
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onDone} disabled={save.isPending}>
            {t('Tamam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth={action === 'DISABLE' ? 'sm' : 'xs'} fullWidth aria-labelledby="toplu-kisi-baslik">
      <DialogTitle id="toplu-kisi-baslik">{title}</DialogTitle>
      <DialogContent inert={save.isPending}>
        <Stack spacing={2}>
          <Typography variant="body2">
            {action === 'ROLE'
              ? t('{n} kişinin rolü değişir. Yeni rol kasada geçmiyorsa kasa PIN’i de kaldırılır.', { n: members.length })
              : action === 'DISABLE'
                ? t('{n} kişi pasife alınır ve hesaba giremez. Geçmişleri durur; sonra yeniden etkinleştirebilirsiniz.', { n: checks.pending ? members.length : sent.length })
                : t('{n} kişi yeniden etkinleştirilir ve hesaba girebilir.', { n: members.length })}
          </Typography>
          {action === 'ROLE' && (
            <TextField select label={t('Yeni rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)} fullWidth>
              {roles.map((x) => (
                <MenuItem key={x.id} value={x.id}>
                  {x.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {checks.pending && (
            <Stack direction="row" spacing={1} alignItems="center" role="status">
              <CircularProgress size={20} />
              <Typography variant="body2">{t('Açık işlere bakılıyor: {n} / {toplam}', { n: checks.done, toplam: checks.total })}</Typography>
            </Stack>
          )}
          {!checks.pending && unknown.length > 0 && (
            <Alert severity="warning" action={<Button onClick={checks.retry}>{t('Tekrar dene')}</Button>}>
              {t('Açık işlerine bakılamadı, pasife alınmayacaklar: {adlar}', { adlar: unknown.map((m) => m.user.fullName).join(', ') })}
            </Alert>
          )}
          {!checks.pending && busyPeople.length > 0 && (
            <Alert severity="warning">
              <strong>{t('Açık işi olanlar')}</strong>
              <div>{t('Bu kişiler, siz işaretlemedikçe pasife alınmaz.')}</div>
              <Box component="ul" aria-label={t('Açık işi olanlar')} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {busyPeople.map(({ m, work }) => (
                  <Box component="li" key={m.id} sx={{ mt: 1.5, overflowWrap: 'anywhere' }}>
                    <div>{m.user.fullName}</div>
                    <OpenWorkLines work={work} />
                    <FormControlLabel
                      control={<Checkbox checked={accepted.has(m.id)} onChange={() => accept(m.id)} slotProps={{ input: { 'aria-label': t('{ad}: yine de pasife al', { ad: m.user.fullName }) } }} />}
                      label={t('Yine de pasife al')}
                    />
                  </Box>
                ))}
              </Box>
            </Alert>
          )}
          {!checks.pending && checks.total > 0 && (
            <Typography variant="body2" color="text.secondary">
              {t('Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.')} {keepsPin && t("Satış ekranı PIN'i durur; kişi yeniden etkinleşince geçerli olur.")}
            </Typography>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" color={action === 'DISABLE' ? 'error' : 'primary'} disabled={save.isPending || checks.pending || !sent.length || (action === 'ROLE' && !roleId)} onClick={() => save.mutate()}>
          {title}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
