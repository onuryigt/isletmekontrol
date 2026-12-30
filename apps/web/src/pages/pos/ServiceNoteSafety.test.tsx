import { ThemeProvider } from '@mui/material/styles';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeTheme } from '../../theme';
import { NoteDialog } from './NoteEditor';

function note(initial: string | null, busy = false) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  render(<ThemeProvider theme={makeTheme('dark')}>
    <NoteDialog initial={initial} busy={busy} lineName="Kıymalı pide" onClose={onClose} onSave={onSave}
      presets={[{id:'mild',text:'Acısız'},{id:'onion',text:'Soğansız'}]}/>
  </ThemeProvider>);
  return {onSave, onClose, input:screen.getByRole('textbox',{name:'Kalem notu'})};
}

const button = (name:string) => screen.getByRole('button',{name});

it('hazır not tekrar tekrar eklenip kaldırıldığında serbest metin ve diğer talimatlar korunur', () => {
  const original='Fındık alerjisi · Soğansız';
  const {onSave,input}=note(original);
  for (let i=0;i<12;i++) {
    fireEvent.click(button('Acısız'));
    expect(input).toHaveValue(original+' · Acısız');
    fireEvent.click(button('Acısız'));
    expect(input).toHaveValue(original);
    expect(button('Kaydet')).toBeDisabled();
  }
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(button('Acısız'));
  fireEvent.click(button('Kaydet'));
  expect(onSave.mock.calls).toEqual([[original+' · Acısız']]);
});

it('tek dokunuşla silme açıkça null iletilir', () => {
  const {onSave}=note('Soğansız');
  fireEvent.click(button('Notu sil'));
  expect(onSave.mock.calls).toEqual([[null]]);
});

it('kaydetmeden çıkış hazır not seçimini ve elle yazılan değişikliği göndermez', () => {
  const {onSave,onClose,input}=note(null);
  fireEvent.change(input,{target:{value:'İki parça'}});
  fireEvent.click(button('Acısız'));
  fireEvent.click(button('Vazgeç'));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSave).not.toHaveBeenCalled();
});

it('kayıt sürerken enter, sil ve kaydet ile yinelenen kayıt gönderilmez', () => {
  const {onSave,input}=note('Acısız',true);
  fireEvent.keyDown(input,{key:'Enter'});
  fireEvent.click(button('Notu sil'));
  fireEvent.click(button('Kaydediliyor…'));
  expect(onSave).not.toHaveBeenCalled();
});

it('Kaydet pasifken Enter değişmemiş kalem notunu yeniden göndermemeli', () => {
  const {input,onSave,onClose}=note('Acısız');
  expect(button('Kaydet')).toBeDisabled();
  fireEvent.keyDown(input,{key:'Enter'});
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});

it('yazım yöntemi sözcüğü tamamlamadan Enter kısmi talimatı kaydetmemeli', () => {
  const {input,onSave}=note(null);
  fireEvent.change(input,{target:{value:'Acı'}});
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});
  fireEvent.keyDown(input,{key:'Enter',keyCode:229});
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'Acısız'}});
  fireEvent.keyDown(input,{key:'Enter'});
  expect(onSave.mock.calls).toEqual([['Acısız']]);
});

it('sunucu yanıtı beklenirken Escape kayıt penceresini kapatmamalı', () => {
  const {input,onClose}=note('Acısız',true);
  fireEvent.keyDown(input,{key:'Escape'});
  fireEvent.click(button('Vazgeç'));
  expect(onClose).not.toHaveBeenCalled();
});

it('sunucu yanıtı beklenirken hazır not kayda girmeyecek bir talimatı ekranda göstermemeli', () => {
  const {input}=note('Acısız',true);
  expect(input).toBeDisabled();
  expect(button('Soğansız')).toBeDisabled();
  fireEvent.click(button('Soğansız'));
  expect(input).toHaveValue('Acısız');
});

it('eski pencerede silme ve Enter kapalı kalır, vazgeçilebilir', () => {
  const onSave = vi.fn(), onClose = vi.fn();
  render(<ThemeProvider theme={makeTheme('dark')}>
    <NoteDialog initial="Az tuzlu" lineName="Pide" presets={[]} stale onSave={onSave} onClose={onClose}/>
  </ThemeProvider>);
  expect(button('Notu sil')).toBeDisabled();
  fireEvent.click(button('Notu sil'));
  fireEvent.keyDown(screen.getByRole('textbox', {name:'Kalem notu'}), {key:'Enter'});
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(button('Vazgeç'));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('boş kalemde hazır notun kaydet düğmesi yalnız o talimatı gönderir', () => {
  const {onSave, input} = note(null);
  fireEvent.click(button('Soğansız · Kaydet'));
  expect(onSave.mock.calls).toEqual([['Soğansız']]);
  expect(input).toHaveValue('Soğansız');
});

it('hızlı kayıt yazılmış veya seçilmiş talimatı atlayamaz', () => {
  const {onSave, input} = note(null);
  fireEvent.click(button('Acısız'));
  expect(button('Soğansız · Kaydet')).toBeDisabled();
  fireEvent.change(input, {target: {value: 'Fındık alerjisi'}});
  fireEvent.click(button('Soğansız · Kaydet'));
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(button('Soğansız'));
  fireEvent.click(button('Kaydet'));
  expect(onSave.mock.calls).toEqual([['Fındık alerjisi · Soğansız']]);
});

it('önceki talimat silinse de doğrudan kaydet seçeneği görünmez', () => {
  const {input} = note('Fındık alerjisi');
  fireEvent.change(input, {target: {value: ''}});
  expect(screen.queryByRole('button', {name:'Soğansız · Kaydet'})).toBeNull();
});

it.each([{stale:true}, {busy:true}])('bekleme ve değişiklikte hızlı kayıt kapalıdır %j', flags => {
  const onSave = vi.fn();
  render(<ThemeProvider theme={makeTheme('light')}>
    <NoteDialog {...flags} initial={null} lineName="Pide" presets={[{id:'a',text:'Az tuzlu'}]} onSave={onSave} onClose={vi.fn()} />
  </ThemeProvider>);
  const quick = button('Az tuzlu · Kaydet');
  expect(quick).toBeDisabled();
  fireEvent.click(quick);
  expect(onSave).not.toHaveBeenCalled();
});
