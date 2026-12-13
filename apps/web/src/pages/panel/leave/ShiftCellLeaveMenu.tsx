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
      label="Hafta tatili"
      title={off.reason === 'WEEKLY_OFF' ? 'Bu hafta için işaretlenmiş hafta tatili' : 'Kişinin olağan hafta tatili günü'}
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
      <IconButton size="small" aria-label={`${personName} ${fmtDate(day)} izin ve hafta tatili`} onClick={(e) => setAnchor(e.currentTarget)} sx={{ opacity: 0.5, '&:hover': { opacity: 1 } }}>
        <MoreVertIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close}>
        {items.includes('assign') && (
          <MenuItem onClick={() => { close(); setAssigning(true); }}>
            <ListItemText primary="İzin ata" secondary="Onaylı izin olarak eklenir" />
          </MenuItem>
        )}
        {items.includes('revoke') && (
          <MenuItem onClick={() => { close(); setRevoking(true); }}>
            <ListItemText primary="İzni iptal et" />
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
                      [`${personName} için ${fmtDate(day)} hafta tatili olarak işaretlendi.`, r.replaced.length ? `${r.replaced.map(fmtDate).join(', ')} işareti kaldırıldı.` : '', ...r.warnings].filter(Boolean).join(' '),
                    ),
                  onError: (e) => onDone(e instanceof Error ? e.message : 'İşaretlenemedi.'),
                },
              );
            }}
          >
            <ListItemText primary="Hafta tatilini bu güne al" secondary="Bu hafta için" />
          </MenuItem>
        )}
        {items.includes('unmark') && (
          <MenuItem onClick={() => { close(); setConfirmUnmark(true); }}>
            <ListItemText primary="Hafta tatili işaretini kaldır" />
          </MenuItem>
        )}
      </Menu>
      <AssignLeaveDialog open={assigning} onClose={() => setAssigning(false)} membershipId={membershipId} personName={personName} day={day} onDone={onDone} />
      {revoking && approved && (
        <RevokeLeaveDialog leave={{ ...approved, days: calendarDays(approved) }} onClose={() => setRevoking(false)} onDone={onDone} />
      )}
      <ConfirmDialog
        open={confirmUnmark}
        title="Hafta tatili işareti kaldırılsın mı?"
        text={`${personName} için ${fmtDate(day)} işareti kalkar; bu hafta olağan hafta tatili günü geçerli olur.`}
        confirmLabel="Kaldır"
        busy={unmark.isPending}
        error={unmark.error}
        onClose={() => setConfirmUnmark(false)}
        onConfirm={() => off?.weeklyOffId && unmark.mutate(off.weeklyOffId, { onSuccess: () => { setConfirmUnmark(false); onDone('Hafta tatili işareti kaldırıldı.'); } })}
      />
    </>
  );
}
