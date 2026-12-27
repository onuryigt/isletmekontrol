/**
 * Boş değerli seçeneği ("Yok", "Bütün şubeler") olan seçim kutusu boş durmasın.
 *
 * MUI, değeri "" olan kutuda seçeneğin adını yalnız `displayEmpty` verilince
 * yazar ve o zaman da etiketi kendiliğinden yukarı almaz; etiketle değer üst
 * üste biner. Tema (`theme.ts`) bu iki parçayı bütün `TextField select`
 * kutularına takar: boş seçenek varsa adı görünür ve etiket yukarıda durur.
 * Boş seçeneği olmayan kutu olduğu gibi kalır: etiketi kutunun içinde bekler.
 */
import { InputLabel, type InputLabelProps, Select, type SelectProps } from '@mui/material';
import { Children, forwardRef, isValidElement, type ReactNode } from 'react';

/** Zorunlu alanda ya da seçilemeyen boş seçenekte yazı yer tutucudur, soluk çizilir (`theme.ts`). */
export const UNCHOSEN_CLASS = 'secim-bekliyor';

type SelectOwner = { select?: boolean; required?: boolean; value?: unknown; children?: ReactNode };
type OptionProps = { value?: unknown; disabled?: boolean; children?: ReactNode };

function emptyOption(children: ReactNode): OptionProps | undefined {
  for (const child of Children.toArray(children)) {
    if (isValidElement<OptionProps>(child) && child.props.value === '' && child.props.children) return child.props;
  }
  return undefined;
}

export const SelectSlot = Object.assign(
  forwardRef<unknown, SelectProps & { ownerState?: SelectOwner }>(function SelectSlot(props, ref) {
    const empty = props.multiple ? undefined : emptyOption(props.children);
    if (!empty) return <Select {...props} ref={ref} />;
    const waiting = props.value === '' && (props.ownerState?.required || empty.disabled);
    return <Select displayEmpty {...props} ref={ref} className={[props.className, waiting && UNCHOSEN_CLASS].filter(Boolean).join(' ') || undefined} />;
  }),
  // FormControl içindeki kutuyu bu addan tanır.
  { muiName: 'Select' },
);

export const SelectLabelSlot = Object.assign(
  forwardRef<HTMLLabelElement, InputLabelProps & { ownerState?: SelectOwner }>(function SelectLabelSlot({ ownerState, ...props }, ref) {
    const up = ownerState?.select && !!emptyOption(ownerState.children);
    return <InputLabel {...(up ? { shrink: true } : undefined)} {...props} ref={ref} />;
  }),
  { muiName: 'InputLabel' },
);
