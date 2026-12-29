/**
 * Şüpheli işlem bildiriminin alıcıları: şubenin satışlarını gören herkes ya
 * da seçilen kişiler. Yetkisi biten kişi seçilemez; kaydedince listeden düşer.
 */
import { Alert, Autocomplete, Box, FormControlLabel, Radio, RadioGroup, TextField, Typography } from '@mui/material';
import type { UseQueryResult } from '@tanstack/react-query';

import type { SaleAlertBranchSettings } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import type { AlertRecipients } from '../../lib/saleDeviations';
import { t as translate } from '../../i18n';

export interface RecipientDraft {
  mode: 'everyone' | 'people';
  ids: string[];
}

/** Sunucudaki seçim; yetkisi biten kişi kaydedilemeyeceği için alınmaz. */
function savedDraft(data: AlertRecipients): RecipientDraft {
  return { mode: data.everyone ? 'everyone' : 'people', ids: data.members.filter((m) => m.selected && m.canReceive).map((m) => m.membershipId) };
}

export function AlertRecipientsField({ branch, query, draft, onChange }: { branch: SaleAlertBranchSettings; query: UseQueryResult<AlertRecipients>; draft: RecipientDraft | null; onChange(next: RecipientDraft): void }) {
  const nobody = branch.activeRecipientCount === 0 && !draft && (
    <Alert severity="warning" sx={{ mt: 1 }}>
      {translate('Bildirim şu anda kimseye gitmiyor: seçilen kişiler bu şubenin satışlarını artık göremiyor.')}
    </Alert>
  );
  if (!branch.canManage) {
    const chosen = branch.notifyMemberIds?.length ?? 0;
    return (
      <>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {chosen ? translate('Bildirim seçilen {n} kişiye gider.', { n: chosen }) : translate('Bildirim, şubenin satışlarını gören herkese gider.')}
        </Typography>
        {nobody}
      </>
    );
  }
  if (query.error) return <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  if (!data) return <Loading label={translate('Kişiler yükleniyor')} rows={1} />;

  const value = draft ?? savedDraft(data);
  const able = data.members.filter((m) => m.canReceive);
  const lost = data.members.filter((m) => m.selected && !m.canReceive);
  return (
    <Box sx={{ mt: 1 }}>
      <RadioGroup aria-label={translate('Bildirimi alacak kişiler')} value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as RecipientDraft['mode'] })}>
        <FormControlLabel value="everyone" control={<Radio />} label={translate('Şubenin satışlarını gören herkes')} />
        <FormControlLabel value="people" control={<Radio />} label={translate('Yalnız seçtiğim kişiler')} />
      </RadioGroup>
      {nobody}
      {value.mode === 'people' && (
        <>
          {lost.length > 0 && !nobody && (
            <Alert severity="info" sx={{ mt: 1 }}>
              {translate('Bu şubenin satışlarını artık göremeyen kişiler bildirim almaz: {kisiler}.', { kisiler: lost.map((m) => m.name).join(', ') })}
            </Alert>
          )}
          <Autocomplete
            multiple
            disableCloseOnSelect
            options={able}
            value={able.filter((m) => value.ids.includes(m.membershipId))}
            isOptionEqualToValue={(a, b) => a.membershipId === b.membershipId}
            getOptionKey={(m) => m.membershipId}
            getOptionLabel={(m) => (m.roleName ? `${m.name} · ${m.roleName}` : m.name)}
            onChange={(_, next) => onChange({ mode: 'people', ids: next.slice(0, 50).map((m) => m.membershipId) })}
            noOptionsText={translate('Bu şubenin satışlarını gören başka kişi yok')}
            renderInput={(p) => <TextField {...p} label={translate('Kişiler')} error={value.ids.length === 0} helperText={value.ids.length === 0 ? translate('En az bir kişi seçin ya da bildirimi herkese gönderin.') : translate('En çok 50 kişi')} />}
            sx={{ mt: 1.5 }}
          />
        </>
      )}
    </Box>
  );
}
