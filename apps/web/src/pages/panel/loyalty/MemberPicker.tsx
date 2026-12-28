/** Sadakat üyesi seçici: ad, telefon ya da kart koduyla sunucuda arar. Üye listesi izni ister. */
import { Autocomplete, TextField } from '@mui/material';
import { useEffect, useState } from 'react';

import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { useLoyaltyMembers } from '../../../lib/loyalty';

export interface PickedMember { id: string; name: string; code?: string }

export function MemberPicker({ businessId, value, onChange, max, label, helperText }: { businessId: string; value: PickedMember[]; onChange(v: PickedMember[]): void; max: number; label?: string; helperText?: string }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useLoyaltyMembers({ businessId, q: search || undefined, limit: 30 });
  const count = t('Seçilen: {n} (en çok {max})', { n: fmtNumber(value.length), max: fmtNumber(max) });
  return (
    <Autocomplete
      multiple
      limitTags={6}
      options={(list.data?.items ?? []).map((m): PickedMember => ({ id: m.id, name: m.name, code: m.code }))}
      value={value}
      filterOptions={(x) => x}
      filterSelectedOptions
      disableCloseOnSelect
      getOptionLabel={(m) => (m.code ? `${m.name} · ${m.code}` : m.name)}
      getOptionKey={(m) => m.id}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, v) => onChange(v.slice(0, max))}
      inputValue={text}
      onInputChange={(_, v, why) => { if (why !== 'reset') setText(v); }}
      noOptionsText={list.isFetching ? t('Aranıyor…') : t('Üye bulunamadı')}
      renderInput={(params) => <TextField {...params} label={label ?? t('Üyeler')} placeholder={t('Ad, telefon ya da kart kodu')} helperText={list.isError ? t('Üyeler okunamadı') : [helperText, value.length > 0 || !helperText ? count : ''].filter(Boolean).join(' ')} />}
    />
  );
}
