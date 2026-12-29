import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { isTablet, nativeKeyboardOnly } from './keyboardPolicy';
import { GuestNameField } from './GuestNameField';
import { NoteKeyboard } from './NoteKeyboard';
import { NoteField } from './NoteEditor';
import { RegisterTextField } from './RegisterTextField';
import { OskProvider } from './OnScreenKeyboard';

function Note({ save, enabled = false, hide = false }: {save: () => void; enabled?: boolean; hide?: boolean}) {
  const [note, setNote] = useState('Az tuz');
  return <OskProvider enabled={enabled} hideSystem={hide}>
    <form onSubmit={save}>
      <NoteKeyboard label="Mutfak" value={note} onChange={setNote} maxLength={16} multiline>
        <textarea aria-label="Mutfak" value={note} onChange={e => setNote(e.target.value)}/>
      </NoteKeyboard>
    </form>
  </OskProvider>;
}
const show = () => fireEvent.click(screen.getByRole('button', {name:'Mutfak · Ekran klavyesi'}));

const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari', platform: 'MacIntel', maxTouchPoints: 5 };
const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet)', platform: 'Linux arm', maxTouchPoints: 10 };
it('tablet ve telefonları dokunmatik Windows kasasından ayırır', () => {
  for (const userAgent of ['Android 14 Mobile', 'iPhone', 'CrOS']) {
    expect(nativeKeyboardOnly({ userAgent, platform: '', maxTouchPoints: 1 })).toBe(true);
  }
  expect(isTablet(ipad)).toBe(true);
  expect(nativeKeyboardOnly({...ipad, maxTouchPoints: 0})).toBe(false);
  expect(isTablet({...android, userAgent:'Linux', userAgentData: {platform:'Android'}})).toBe(true);
  expect(nativeKeyboardOnly({userAgent:'Windows NT 10.0', platform:'Win32', maxTouchPoints:10})).toBe(false);
});

it.each([{...android,userAgent:'Android 14 Mobile'}, {...ipad, userAgent:'iPhone', platform:'iPhone'}])('$platform cihazında not ve ad girişinde yalnızca cihaz klavyesi kullanılabilir', device => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', device);
  try {
    render(<>
      <Note save={vi.fn()} enabled hide/>
      <OskProvider enabled hideSystem>
        <GuestNameField autoFocus value="" hideSoftKeyboard onChange={vi.fn()} onEnter={vi.fn()}/>
      </OskProvider>
    </>);
    const note = screen.getByLabelText('Mutfak');
    const guest = screen.getByRole('textbox', {name:/Müşteri adı/});
    expect(guest).not.toHaveFocus();
    for (const field of [note, guest]) {
      expect(field).not.toHaveAttribute('inputmode','none');
      expect(field).not.toHaveAttribute('data-osk');
      fireEvent(field, Object.assign(new Event('pointerdown', {bubbles:true}), {pointerType:'touch'}));
      field.focus();
      act(() => vi.advanceTimersByTime(900));
      expect(field).toHaveFocus();
      expect(screen.queryByRole('button',{name:/Ekran klavyesi/i})).toBeNull();
      expect(screen.queryByLabelText('Not metni')).toBeNull();
      expect(document.querySelector('[data-osk-panel]')).toBeNull();
    }
    fireEvent.change(note, {target:{value:'Şekersiz'}});
    expect(note).toHaveValue('Şekersiz');
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([ipad,android])('$platform tablette yalnız bilinçli dokunma tek bir kasa klavyesi açar', device => {
  vi.stubGlobal('navigator', device);
  try {
    render(<>
      <Note save={vi.fn()} hide/>
      <OskProvider enabled={false}>
        <GuestNameField autoFocus value="" onChange={vi.fn()} onEnter={vi.fn()}/>
      </OskProvider>
    </>);
    const note = screen.getByLabelText('Mutfak');
    const guest = screen.getByRole('textbox', {name:/Müşteri adı/});
    expect(guest).not.toHaveFocus();
    expect(guest).toHaveAttribute('inputmode','none');
    expect(note).toHaveAttribute('inputmode','none');
    guest.focus();
    fireEvent.pointerDown(guest);
    fireEvent.pointerCancel(guest);
    expect(document.querySelector('[data-osk-panel]')).toBeNull();
    fireEvent.click(guest);
    expect(document.querySelectorAll('[data-osk-panel]')).toHaveLength(1);
    expect(screen.queryByLabelText('Ad klavyesi')).toBeNull();
    fireEvent.click(screen.getByLabelText('Klavyeyi kapat'));
    note.focus();
    expect(screen.queryByLabelText('Not metni')).toBeNull();
    fireEvent.click(note);
    expect(screen.getByLabelText('Not metni')).toHaveAttribute('inputmode','none');
    expect(document.querySelector('[data-osk-panel]')).toBeNull();
    fireEvent.click(screen.getByText('Tamam'));
    expect(screen.queryByLabelText('Not metni')).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it('Türkçe harf, seçim ve yeni satır not taslağına yazılır, Tamam satış formunu göndermez', () => {
  const save = vi.fn();
  render(<Note save={save}/>);
  const input = screen.getByLabelText('Mutfak') as HTMLTextAreaElement;
  input.focus(); input.setSelectionRange(0,2);
  show();
  const press = (name:string) => fireEvent.click(within(screen.getByRole('group',{name:'Not klavyesi'})).getByRole('button',{name}));
  for (const key of ['Büyük harf','Ç','o','k','Yeni satır']) press(key);
  expect(screen.getByLabelText('Not metni')).toHaveValue('Çok\n tuz');
  expect(input).toHaveValue('Az tuz');
  fireEvent.click(screen.getByText('Tamam'));
  expect(input).toHaveValue('Çok\n tuz');
  expect(save).not.toHaveBeenCalled();
});

it('vazgeç taslağı atar ve sistem klavyesini gizleyen terminalde elle giriş vardır', () => {
  render(<Note save={vi.fn()} hide/>);
  const input = screen.getByLabelText('Mutfak');
  expect(input).toHaveAttribute('inputmode','none');
  show();
  fireEvent.click(screen.getByLabelText('Geri sil'));
  fireEvent.click(screen.getByText('Vazgeç'));
  expect(input).toHaveValue('Az tuz');
  expect(screen.queryByLabelText('Not metni')).toBeNull();
});

it('sistem klavyesi ekranı küçültürse ikinci klavyeyi açmaz', () => {
  render(<Note save={vi.fn()}/>);
  const field = screen.getByLabelText('Mutfak');
  const start = window.innerHeight;
  vi.useFakeTimers();
  try {
    field.focus();
    fireEvent(field, Object.assign(new Event('pointerdown', {bubbles:true}), {pointerType:'touch'}));
    window.innerHeight = start - 300;
    act(() => vi.advanceTimersByTime(700));
    expect(screen.queryByLabelText('Not metni')).toBeNull();
  } finally { window.innerHeight = start; vi.useRealTimers(); }
});

it('dokunma sonrasında donanım girişi gelirse bekleyen açılışı iptal eder', () => {
  render(<Note save={vi.fn()}/>);
  const field = screen.getByLabelText('Mutfak');
  vi.useFakeTimers();
  try {
    field.focus();
    const tap = () => fireEvent(field, Object.assign(new Event('pointerdown', {bubbles:true}), {pointerType:'touch'}));
    tap();
    fireEvent.keyDown(field, {key:'a'});
    act(() => vi.advanceTimersByTime(700));
    expect(screen.queryByLabelText('Not metni')).toBeNull();
    tap();
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByLabelText('Not metni')).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it('uygulama tercihi açıkken sistem girişini bastırır, yalnız odaklanma ile açılmaz', () => {
  render(<Note save={vi.fn()} enabled/>);
  const field = screen.getByLabelText('Mutfak');
  expect(field).toHaveAttribute('inputmode','none');
  field.focus();
  expect(screen.queryByLabelText('Not metni')).toBeNull();
});

it('mutfak notu sınırında hazır talimatı bölmez, tam sığanı kaldırırken serbest metni korur', () => {
  const preset = 'Acısız';
  const text = 'a'.repeat(140 - preset.length - 3);
  const onChange = vi.fn();
  const view = (value:string) => <NoteField value={value} onChange={onChange} presets={[{id:'1',text:preset}]} />;
  const {rerender} = render(view(text+'a'));
  const button = screen.getByRole('button', {name:preset});
  expect(button).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Sığmayan hazır notlar');
  fireEvent.click(button);
  expect(onChange).not.toHaveBeenCalled();
  rerender(view(text));
  fireEvent.click(button);
  const full = text+' · '+preset;
  expect(onChange).toHaveBeenLastCalledWith(full);
  rerender(view(full));
  expect(button).toHaveAttribute('aria-pressed','true');
  fireEvent.click(button);
  expect(onChange).toHaveBeenLastCalledWith(text);
});

it('silme tuşuna basılı tutunca harfler art arda silinir, bırakınca durur', () => {
  render(<Note save={vi.fn()} hide/>);
  show();
  const back = screen.getByLabelText('Geri sil'), draft = () => (screen.getByLabelText('Not metni') as HTMLTextAreaElement).value;
  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(back);
    act(() => void vi.advanceTimersByTime(390));
    expect(draft()).toBe('Az tuz');
    act(() => void vi.advanceTimersByTime(20));
    act(() => void vi.advanceTimersByTime(80));
    expect(draft()).toBe('Az t');
    fireEvent.pointerUp(back);
    fireEvent.click(back); // bırakınca gelen tıklama bir harf daha silmez
    act(() => void vi.advanceTimersByTime(1000));
    expect(draft()).toBe('Az t');
    fireEvent.pointerDown(back);
    fireEvent.pointerUp(back);
    fireEvent.click(back);
    expect(draft()).toBe('Az ');
  } finally {
    vi.useRealTimers();
  }
});

it.each<[string, (key: HTMLElement) => void]>([
  ['parmak tuştan kayınca', (key) => void fireEvent.pointerLeave(key)],
  ['tarayıcı dokunuşu kesince', (key) => void fireEvent.pointerCancel(key)],
  ['pencere değişince', () => void fireEvent.blur(window)],
])('basılı tutarken %s silme durur, sonraki klavye basışı bir harf siler', (_, end) => {
  render(<Note save={vi.fn()} hide/>);
  show();
  const back = screen.getByLabelText('Geri sil'), draft = () => (screen.getByLabelText('Not metni') as HTMLTextAreaElement).value;
  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(back);
    act(() => void vi.advanceTimersByTime(410));
    expect(draft()).toBe('Az tu');
    act(() => end(back));
    act(() => void vi.advanceTimersByTime(1000));
    expect(draft()).toBe('Az tu');
    fireEvent.click(back);
    expect(draft()).toBe('Az t');
  } finally {
    vi.useRealTimers();
  }
});

it('tuş takımı bağlanınca yüksekliği ölçer, yeniden boyutlandırır ve kapatınca kaldırır', () => {
  const original = HTMLElement.prototype.getBoundingClientRect;
  let height = 280;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-osk-panel') ? new DOMRect(0, 768 - height, 1024, height) : original.call(this);
  });
  const style = document.documentElement.style;
  try {
    render(<OskProvider enabled><RegisterTextField label="Bahşiş" mode="decimal" value="" onValue={vi.fn()} /></OskProvider>);
    fireEvent.pointerDown(screen.getByLabelText('Bahşiş'));
    expect(style.getPropertyValue('--pos-osk-height')).toBe('280px');
    height = 204;
    fireEvent(window, new Event('resize'));
    expect(style.getPropertyValue('--pos-osk-height')).toBe('204px');
    fireEvent.click(screen.getByLabelText('Tamam'));
    expect(style.getPropertyValue('--pos-osk-height')).toBe('');
  } finally { bounds.mockRestore(); }
});
