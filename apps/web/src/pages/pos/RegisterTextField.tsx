import { TextField, type TextFieldProps } from '@mui/material';
import { useOskField } from './OnScreenKeyboard';
import { touchKeyboardDevice } from './keyboardPolicy';

type Props = Omit<TextFieldProps, 'onChange' | 'value' | 'slotProps' | 'label'> & {
  value: string;
  label: string;
  onValue(value: string): void;
  mode?: 'numeric' | 'tel' | 'decimal';
};

/** Giriş odakla değil, kasiyerin dokunuşuyla başlar. Tamam tahsilat başlatmaz. */
export function RegisterTextField({ value, label, onValue, autoFocus, mode, ...props }: Props) {
  const osk = useOskField({
    label, value, layout: mode ? 'numeric' : 'text',
    onChange: next => {
      if ((mode === 'tel' || mode === 'numeric') && next.endsWith(',')) return;
      onValue(next);
    },
  });
  return <TextField {...props} data-pos-decimal={mode === 'decimal' ? '' : undefined} label={label} value={value} autoFocus={!!autoFocus && !touchKeyboardDevice()}
    onChange={e => onValue(e.target.value)}
    slotProps={{ htmlInput: { inputMode: mode, ...osk } }} />;
}
