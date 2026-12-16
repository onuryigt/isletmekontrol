import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { useOskField } from './OnScreenKeyboard';
import { editNote } from './editNote';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  label: string;
  value?: string;
  onValue?(value: string): void;
  numeric?: boolean;
};

/** Adres ve aramalarda seçilen metni değiştir. Tamam yalnızca klavyeyi kapatır. */
export function RegisterInput({ label, value, onValue, numeric, defaultValue, ...props }: Props) {
  const [draft, setDraft] = useState(String(defaultValue ?? ''));
  const text = value ?? draft;
  const input = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  const update = (next: string) => {
    if (value === undefined) setDraft(next);
    onValue?.(next);
  };
  useLayoutEffect(() => {
    if (cursor.current != null) input.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [text]);
  const osk = useOskField({
    label, value: text, onChange: update, layout: numeric ? 'numeric' : 'text',
    onEdit(character) {
      const node = input.current;
      if (!node || node.readOnly || node.disabled || (numeric && character === ',')) return;
      const next = editNote(text, node.selectionStart ?? text.length, node.selectionEnd ?? text.length, character || 'back', props.maxLength);
      if (next.value === text) node.setSelectionRange(next.cursor, next.cursor);
      else {
        cursor.current = next.cursor;
        update(next.value);
      }
    },
  });
  return <input ref={input} inputMode={numeric ? 'tel' : undefined} {...props}
    {...(props.readOnly || props.disabled ? {} : osk)} value={text} onChange={e => update(e.target.value)} />;
}
