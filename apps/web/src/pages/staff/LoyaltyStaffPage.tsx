/**
 * Kasada sadakat (55. aşama, `/m/sadakat`): üyeyi ad, telefon ya da kart
 * koduyla bul; puan ver ya da ödülü SMS kodu veya kart koduyla kullandır;
 * gerekirse açık rızayla yeni üye kaydet. Personel telefonu gizli görür.
 */
import PersonAddIcon from '@mui/icons-material/PersonAddAlt';
import { Alert, Box, Button, Card, CardActionArea, CardContent, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { moduleOn } from '../../lib/modules';
import { canAny } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { balanceLabel, LOYALTY_ALL, type LoyaltyMember, useLoyaltyMember, useLoyaltyMembers, useLoyaltyProgram } from '../../lib/loyalty';
import { BalanceView, MemberCreateDialog, OperatePanel, UnitSelects, useLoyaltyUnits } from '../panel/loyalty/common';
import { StaffShell } from './StaffShell';

export function LoyaltyStaffPage() {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!canAny(access.data, LOYALTY_ALL)) {
    return (
      <StaffShell title="Sadakat">
        <Alert severity="info">{moduleOn(access.data, 'LOYALTY') ? 'Sadakat işlemi yapma yetkiniz yok.' : 'Sadakat modülü bu hesapta kapalı.'}</Alert>
      </StaffShell>
    );
  }
  return <LoyaltyStaff />;
}

function LoyaltyStaff() {
  const units = useLoyaltyUnits();
  const program = useLoyaltyProgram(units.businessId);
  const [q, setQ] = useState('');
  const term = q.trim();
  const search = useLoyaltyMembers({ businessId: units.businessId, q: term, limit: 10 }, term.length >= 3);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const member = useLoyaltyMember(pickedId);
  const [creating, setCreating] = useState(false);
  const p = program.data;
  const m = member.data;

  return (
    <StaffShell title="Sadakat">
      <Stack spacing={2}>
        {(units.scope.isPending || program.isPending) && <Loading />}
        <ErrorAlert error={units.scope.error ?? program.error} />
        {units.scope.data && units.branches.length === 0 && <Alert severity="info">Sadakat işlemi yapabildiğiniz şube yok.</Alert>}
        {(units.businesses.length > 1 || units.businessBranches.length > 1) && (
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
            <UnitSelects units={units} />
          </Stack>
        )}
        {p && !p.active && <Alert severity="info">Sadakat programı etkin değil. Yöneticiniz programı açınca puan verebilirsiniz.</Alert>}

        {pickedId ? (
          <Card>
            <CardContent>
              {member.isPending && <Loading rows={2} />}
              <ErrorAlert error={member.error} />
              {m && p && units.branch && (
                <Stack spacing={2}>
                  <Box>
                    <Typography variant="h6" component="h2">
                      {m.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Kart {m.code}
                      {m.phone ? ` · ${m.phone}` : ''}
                    </Typography>
                  </Box>
                  <BalanceView program={p} member={m} />
                  <OperatePanel member={m} program={p} branchId={units.branch.id} smsEnabled={p.smsEnabled} />
                </Stack>
              )}
              <Button sx={{ mt: 2 }} onClick={() => setPickedId(null)}>
                Başka üye ara
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <TextField
              label="Üye ara"
              placeholder="Ad, telefon ya da kart kodu"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              helperText={term.length > 0 && term.length < 3 ? 'En az üç harf ya da rakam yazın.' : ' '}
              autoComplete="off"
              slotProps={{ htmlInput: { maxLength: 60 } }}
            />
            {search.isFetching && term.length >= 3 && <Loading rows={2} />}
            <ErrorAlert error={search.error} />
            {term.length >= 3 && search.data && search.data.items.length === 0 && <EmptyState title="Üye bulunamadı" text="Müşteri ilk kez geliyorsa rızasını alıp üye kaydedin." />}
            {term.length >= 3 &&
              search.data?.items.map((x: LoyaltyMember) => (
                <Card key={x.id} variant="outlined">
                  <CardActionArea onClick={() => setPickedId(x.id)} aria-label={`${x.name} üyesini seç`}>
                    <CardContent>
                      <Stack direction="row" justifyContent="space-between" spacing={2}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography noWrap>{x.name}</Typography>
                          <Typography variant="body2" color="text.secondary">
                            {x.code}
                            {x.phone ? ` · ${x.phone}` : ''}
                          </Typography>
                        </Box>
                        <Typography sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{balanceLabel(p?.type, x.balance)}</Typography>
                      </Stack>
                    </CardContent>
                  </CardActionArea>
                </Card>
              ))}
            {units.businessId && (
              <Button variant="outlined" startIcon={<PersonAddIcon />} onClick={() => setCreating(true)}>
                Yeni üye kaydet
              </Button>
            )}
          </>
        )}
      </Stack>
      {creating && units.businessId && (
        <MemberCreateDialog
          businessId={units.businessId}
          branchId={units.branch?.id}
          onClose={() => setCreating(false)}
          onCreated={(x) => {
            setCreating(false);
            setPickedId(x.id);
          }}
        />
      )}
    </StaffShell>
  );
}
