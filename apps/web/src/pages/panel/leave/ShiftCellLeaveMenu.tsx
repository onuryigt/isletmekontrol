import MoreVertIcon from '@mui/icons-material/MoreVert';
import { Chip, IconButton, ListItemText, Menu, MenuItem } from '@mui/material';
import { useState } from 'react';

import type { ShiftWeekSummary } from '../../../api/types';
import { ConfirmDialog } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { LEAVE_KEYS } from '../../../lib/leaveTerms';
import { useAccountMutation } from '../../../lib/queries';
import { AssignLeaveDialog } from './AssignLeaveDialog';
import { RevokeLeaveDialog } from './RevokeLeaveDialog';
import { t } from '../../../i18n';

type WeekLeave = ShiftWeekSummary['leaves'][number];
type OffDay = NonNullable<ShiftWeekSummary['offDays']>[number];

const DAY_MS = 86_400_000;
const calendarDays = (l: WeekLeave) => Math.round((Date.parse(`${l.endDate}T00:00:00Z`) - Date.parse(`${l.startDate}T00:00:00Z`)) / DAY_MS) + 1;

/** Vardiya planı hücresindeki hafta tatili işareti. */
export function OffDayBadge({ off }: { off: OffDay }) {
  if (off.reason === 'HOLIDAY') return null;
  return (
    <Chip
      size="small"
      variant="outlined"
      label={t('Hafta tatili')}
      title={off.reason === 'WEEKLY_OFF' ? t('Bu hafta için işaretlenmiş hafta tatili') : t('Kişinin olağan hafta tatili günü')}
      sx={{ height: 20, fontSize: 11, borderStyle: off.reason === 'WEEKLY_OFF' ? 'solid' : 'dashed' }}
    />
  );
}

/**
 * Hücre menüsü (P30, P31): izin ata, onaylı izni iptal et, hafta tatilini bu
 * güne al ya da işareti kaldır.
 */
export function ShiftCellLeaveMenu(props: {
  membershipId: string;
  personName: string;
  day: string;
  leave?: WeekLeave;
  off?: OffDay;
  canAssign: boolean;
  canMark: boolean;
  onDone(message: string): void;
}) {
  const { membershipId, personName, day, leave, off, canAssign, canMark, onDone } = props;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [confirmUnmark, setConfirmUnmark] = useState(false);
  const mark = useAccountMutation((api, body: object) => api.post<{ replaced: string[]; warnings: string[] }>('/weekly-offs', body), LEAVE_KEYS);
  const unmark = useAccountMutation((api, id: string) => api.delete(`/weekly-offs/${id}`), LEAVE_KEYS);
  const approved = leave?.status === 'APPROVED' ? leave : undefined;
  const items = [
    canAssign && !leave ? 'assign' : null,
    canAssign && approved ? 'revoke' : null,
    canMark && off?.weeklyOffId ? 'unmark' : null,
    canMark && !off ? 'mark' : null,
  ].filter(Boolean);
  if (!items.length) return null;
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton size="small" aria-label={t('{personName} {fmtDate} izin ve hafta tatili', { personName, fmtDate: fmtDate(day) })} onClick={(e) => setAnchor(e.currentTarget)} sx={{ opacity: 0.5, '&:hover': { opacity: 1 } }}>
        <MoreVertIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close}>
        {items.includes('assign') && (
          <MenuItem onClick={() => { close(); setAssigning(true); }}>
            <ListItemText primary={t('İzin ata')} secondary={t('Onaylı izin olarak eklenir')} />
          </MenuItem>
        )}
        {items.includes('revoke') && (
          <MenuItem onClick={() => { close(); setRevoking(true); }}>
            <ListItemText primary={t('İzni iptal et')} />
          </MenuItem>
        )}
        {items.includes('mark') && (
          <MenuItem
            disabled={mark.isPending}
            onClick={() => {
              close();
              mark.mutate(
                { membershipId, day },
                {
                  onSuccess: (r) =>
                    onDone(
                      [t('{personName} için {fmtDate} hafta tatili olarak işaretlendi.', { personName, fmtDate: fmtDate(day) }), r.replaced.length ? t('{join} işareti kaldırıldı.', { join: r.replaced.map(fmtDate).join(', ') }) : '', ...r.warnings].filter(Boolean).join(' '),
                    ),
                  onError: (e) => onDone(e instanceof Error ? e.message : t('İşaretlenemedi.')),
                },
              );
            }}
          >
            <ListItemText primary={t('Hafta tatilini bu güne al')} secondary={t('Bu hafta için')} />
          </MenuItem>
        )}
        {items.includes('unmark') && (
          <MenuItem onClick={() => { close(); setConfirmUnmark(true); }}>
            <ListItemText primary={t('Hafta tatili işaretini kaldır')} />
          </MenuItem>
        )}
      </Menu>
      <AssignLeaveDialog open={assigning} onClose={() => setAssigning(false)} membershipId={membershipId} personName={personName} day={day} onDone={onDone} />
      {revoking && approved && (
        <RevokeLeaveDialog leave={{ ...approved, days: calendarDays(approved) }} onClose={() => setRevoking(false)} onDone={onDone} />
      )}
      <ConfirmDialog
        open={confirmUnmark}
        title={t('Hafta tatili işareti kaldırılsın mı?')}
        text={t('{personName} için {fmtDate} işareti kalkar; bu hafta olağan hafta tatili günü geçerli olur.', { personName, fmtDate: fmtDate(day) })}
        confirmLabel={t('Kaldır')}
        busy={unmark.isPending}
        error={unmark.error}
        onClose={() => setConfirmUnmark(false)}
        onConfirm={() => off?.weeklyOffId && unmark.mutate(off.weeklyOffId, { onSuccess: () => { setConfirmUnmark(false); onDone(t('Hafta tatili işareti kaldırıldı.')); } })}
      />
    </>
  );
}
