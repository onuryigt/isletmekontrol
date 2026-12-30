import { ThemeProvider } from '@mui/material/styles';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TicketLine, TicketSplit } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import { SplitPanel } from './SplitPanel';
import {
  amountsOf, equalSplitOf, partialCash, payIntent, selectAllUnpaid,
  selectionTotal, setLineQty, splitPlan, toggleLine,
} from './paymentModel';

const line = (id: string, name: string, quantity: number, total: number, extra: Partial<TicketLine> = {}): TicketLine => ({
  id, name, quantity, total, kind:'ITEM', code:null, categoryName:null, menuItemId:null, note:null,
  children:[], configKey:null, taxRateBp:1000, addedByName:'Kasiyer',
  unitPrice:Math.round(total/quantity), displayUnitPrice:Math.round(total/quantity), displayTotal:total, ...extra,
});
const theme = makeTheme('dark');

function mount(lines: TicketLine[], split: TicketSplit|null = null) {
  const save = vi.fn();
  const payGroup = vi.fn();
  const actor = userEvent.setup();
  function Counter() {
    const [selection,set] = useState(new Map<string,number>());
    return <ThemeProvider theme={theme}>
      <SplitPanel
        lines={lines} split={split} selection={selection}
        onToggle={l=>set(toggleLine(selection,l))}
        onQty={(l,n)=>set(setLineQty(selection,l,n))}
        onSelectAll={()=>set(selectAllUnpaid(lines))}
        onClear={()=>set(new Map())}
        onSaveGroups={save} onPayGroup={payGroup}
      />
      <output aria-label="Seçilen kuruş">{selectionTotal(lines,selection)}</output>
    </ThemeProvider>;
  }
  render(<Counter/>);
  return { actor,save,payGroup };
}

describe('Ödeme provası · kuruş ve kalan',()=>{
  it.each([2,3,5])('%i kişilik hesapta ilk tahsilatı ve bekleyen kartı ikinci kez bölmez',parts=>{
    // Eşit pay için bağımsız beklenti: büyük payları sona yerleştir.
    for(let residual=0;residual<parts;residual++){
      for(const base of [1,3500,12345,100001]){
        const remainder=base*parts+residual;
        const {remaining}=amountsOf({total:remainder+4200,paidTotal:3000,pendingTotal:1200});
        const expected=Array.from({length:parts},(_,i)=>base+Number(i>=parts-residual));
        expect(splitPlan(remaining,parts)).toEqual(expected);
        let left=remaining;
        expected.forEach((amount,i)=>{
          const share=equalSplitOf({split:{mode:'EQUAL',parts,paidParts:i,nextShare:0}},left)!;
          expect(share.person).toBe(i+1);
          expect(share.share).toBe(amount);
          const command=payIntent({remaining:left,amount:null,selection:new Map(),lines:[],splitShare:share.share});
          expect(command).toEqual({mode:'SPLIT',amount});
          left-=command.amount;
        });
        expect(left).toBe(0);
      }
    }
  });

  it('275,01 TL için 60 TL nakit, 85,01 TL kart ve kalan 130 TL ayrı tutarlardır',()=>{
    const available=27501;
    const cash=partialCash(6000,available,available,'FULL')!;
    expect(cash).toEqual({amount:6000,leftAfter:21501});
    const args={selection:new Map(),lines:[],splitShare:null};
    const card=payIntent({...args,remaining:cash.leftAfter,amount:8501});
    expect(card).toEqual({mode:'AMOUNT',amount:8501});
    expect(payIntent({...args,remaining:cash.leftAfter-card.amount,amount:null})).toEqual({mode:'FULL',amount:13000});
    expect(splitPlan(cash.leftAfter,3)).toEqual([7167,7167,7167]);
  });
});

describe('Ödeme provası · gerçek kalem paneli',()=>{
  const role=(name:string)=>screen.getByRole('button',{name});
  it('ödenen kalemin adı üstü çizili ve "Ödendi" rozetli; kısmen ödenende "adet ödendi · kaldı" yazar ve üstü çizilmez',()=>{
    mount([line('a','Ayran',1,2500,{paidQuantity:1,paidAmount:2500}),line('c','Çay',3,9000,{paidQuantity:1,paidAmount:3000}),line('t','Tost',1,6000)]);
    const struck=(name:string)=>getComputedStyle(screen.getByText(name)).textDecoration.includes('line-through');
    const row=(name:RegExp)=>within(screen.getByRole('checkbox',{name}));
    expect(struck('Ayran')).toBe(true);
    expect(row(/^Ayran,/).getByText('Ödendi')).toBeVisible();
    expect(row(/^Ayran,/).queryByText(/kaldı/)).toBeNull();
    expect(struck('Çay')).toBe(false);
    expect(row(/^Çay,/).getByText('1 adet ödendi · 2 kaldı')).toBeVisible();
    expect(row(/^Çay,/).queryByText('Ödendi')).toBeNull();
    expect(struck('Tost')).toBe(false);
    expect(row(/^Tost,/).queryByText(/ödendi/i)).toBeNull();
  });

  it('indirimli üç üründen biri önceden ödendiyse yalnız iki adedi seçer ve son kuruşu kaybetmez',async()=>{
    const {actor}=mount([line('c','Çay',3,10500,{netTotal:10000,paidQuantity:1,paidAmount:3333}),
      line('a','Ayran',1,2500,{paidQuantity:1,paidAmount:2500}),line('su','Su',1,0,{treat:{reason:null,note:null,byName:null}})]);
    const sum=screen.getByLabelText('Seçilen kuruş');
    expect(screen.getByRole('checkbox',{name:/Ayran, ödendi/})).toBeDisabled();
    await actor.click(role('Tümünü seç'));
    expect(sum).toHaveTextContent(/^6667$/);
    expect(screen.getByRole('checkbox',{name:/Su,/})).not.toBeChecked();
    await actor.click(role('Çay ödenecek adet azalt'));
    expect(sum).toHaveTextContent(/^3334$/);
    await actor.click(role('Çay ödenecek adet artır'));
    expect(sum).toHaveTextContent(/^6667$/);
    await actor.click(role('Seçimi kaldır'));
    expect(sum).toHaveTextContent(/^0$/);
  });

  it('ürüne göre 3 kişi dağıtımında eksik atamayı kaydetmez, değişen atamaları tek kez gönderir',async()=>{
    const {actor,save}=mount([line('p','Pide',1,15000),line('a','Ayran',1,2500),line('c','Çay',2,7000)]);
    await actor.click(role('Kişilere böl'));
    await actor.click(role('Kişi sayısı artır'));
    const choose=(name:string,n:number)=>actor.click(within(screen.getByRole('radiogroup',{name:name+' kime'})).getByRole('radio',{name:'Kişi '+n}));
    await choose('Pide',1);
    await choose('Çay',2);
    expect(role('Bölmeyi kaydet')).toBeDisabled();
    await choose('Çay',3);
    await choose('Ayran',2);
    expect(screen.getByText(/Kişi 3 · ₺70,00/)).toBeVisible();
    await actor.click(role('Bölmeyi kaydet'));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith([
      {label:'Kişi 1',lines:[{lineId:'p',quantity:1}]},
      {label:'Kişi 2',lines:[{lineId:'a',quantity:1}]},
      {label:'Kişi 3',lines:[{lineId:'c',quantity:2}]},
    ]);
  });

  it('kaydedilmiş payda ödenen kişi tekrar seçilemez ve açık payı seçmek tahsilat başlatmaz',async()=>{
    const {actor,payGroup,save}=mount([line('a','Ayran',1,2500,{paidQuantity:1,paidAmount:2500}),line('p','Pide',1,15000)],{
      mode:'ITEMS',groups:[
        {label:'Kişi 1',lines:[{lineId:'a',quantity:1}],amount:2500,paid:true},
        {label:'Kişi 2',lines:[{lineId:'p',quantity:1}],amount:15000,paid:false},
      ],
    });
    expect(screen.queryByRole('button',{name:'Kişi 1 payını seç'})).toBeNull();
    await actor.click(role('Kişi 2 payını seç'));
    expect(payGroup).toHaveBeenCalledWith([{lineId:'p',quantity:1}], 'Kişi 2');
    expect(save).not.toHaveBeenCalled();
  });

  it('son satırı seçince yalnız listeyi pay düğmelerini gösterecek kadar kaydırır', async () => {
    const { actor } = mount([line('p','Pide',1,12000)]);
    const list = screen.getByRole('list',{name:'Ödenecek kalemler'});
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
      return { bottom: this === list ? 180 : 222.5 } as DOMRect;
    });
    try {
      await actor.click(screen.getByRole('checkbox',{name:/^Pide,/}));
      expect(list.scrollTop).toBe(43);
      await actor.click(role('Pide · 1/2 · ₺60,00'));
      expect(list.scrollTop).toBe(43);
    } finally {
      rect.mockRestore();
    }
  });

  it('tek üründe indirimli yarı tutar ve tam tutar arasında geçiş ödeme başlatmaz', async () => {
    const { actor, save, payGroup } = mount([line('p','Pide',1,12000,{netTotal:10001}), line('c','Çay',1,1500)]);
    const sum = screen.getByLabelText('Seçilen kuruş');
    await actor.click(screen.getByRole('checkbox',{name:/^Pide,/}));
    expect(sum).toHaveTextContent('10001');
    const half = role('Pide · 1/2 · ₺50,01');
    await actor.click(half);
    expect(half).toHaveAttribute('aria-pressed','true');
    expect(sum).toHaveTextContent('5001');
    await actor.click(screen.getByRole('checkbox',{name:/^Çay,/}));
    expect(sum).toHaveTextContent('6501');
    await actor.click(role('Pide · 1 · ₺100,01'));
    expect(sum).toHaveTextContent('11501');
    expect(save).not.toHaveBeenCalled();
    expect(payGroup).not.toHaveBeenCalled();
  });

  it('ilk yarıdan sonra son kuruşu tekrar eklemez ve kalan yarıyı yeniden bölmez', async () => {
    const { actor } = mount([line('p','Pide',1,12000,{netTotal:10001,paidQuantity:0.5,paidAmount:5001})]);
    await actor.click(screen.getByRole('checkbox',{name:/^Pide,/}));
    expect(screen.getByLabelText('Seçilen kuruş')).toHaveTextContent('5000');
    expect(screen.queryByRole('button',{name:/Pide · 1\/2/})).toBeNull();
  });

  it.each([{ netTotal: 1 }, { kind: 'SET' }, { measuredKg: 1 }, { packageGrantId: 'hak' }])(
    'yarım ödeme sunulmaz (%j)', async extra => {
      const { actor } = mount([line('p','Pide',1,12000,extra)]);
      await actor.click(screen.getByRole('checkbox',{name:/^Pide,/}));
      expect(screen.queryByRole('button',{name:/Pide · 1\/2/})).toBeNull();
    });

  it('iki çayı tek dokunuşla iki kişiye atar ve kalan kuruşu net tutara göre gösterir',async()=>{
    const {actor,save}=mount([line('c','Çay',3,10500,{paidQuantity:1,paidAmount:3333,netTotal:10000})]);
    await actor.click(role('Kişilere böl'));
    await actor.click(role('Çay adetlerini paylaştır'));
    expect(screen.getByText('Kişi 1 · ₺33,34')).toBeVisible();
    expect(screen.getByText('Kişi 2 · ₺33,33')).toBeVisible();
    expect(screen.getByText(/Kuruş farkı ödeme sırasına/)).toBeVisible();
    expect(role('Çay Kişi 1 adet artır')).toBeDisabled();
    await actor.click(role('Bölmeyi kaydet'));
    expect(save).toHaveBeenCalledWith([1,2].map(n=>({label:'Kişi '+n,lines:[{lineId:'c',quantity:1}]})));
  });

  it('üç kişide boş pay, eksik adet ve kişi sayısını azaltınca silinen atama kaydı engeller',async()=>{
    const {actor,save}=mount([line('c','Çay',4,14000)]);
    await actor.click(role('Kişilere böl'));
    await actor.click(role('Çay adetlerini paylaştır'));
    await actor.click(role('Kişi sayısı artır'));
    const submit=role('Bölmeyi kaydet');
    expect(submit).toBeDisabled();
    await actor.click(role('Çay Kişi 1 adet azalt'));
    expect(submit).toBeDisabled();
    await actor.click(role('Çay Kişi 3 adet artır'));
    expect(submit).toBeEnabled();
    await actor.click(role('Kişi sayısı azalt'));
    expect(submit).toBeDisabled();
    await actor.click(role('Çay Kişi 2 adet artır'));
    await actor.click(submit);
    expect(save).toHaveBeenCalledWith([
      {label:'Kişi 1',lines:[{lineId:'c',quantity:1}]},
      {label:'Kişi 2',lines:[{lineId:'c',quantity:3}]},
    ]);
  });

  it('kesirli kalemi tam miktarıyla atar, ikramı dağıtıma katmaz',async()=>{
    const {actor,save}=mount([line('p','Pide',1.5,13500),line('c','Çay',1,3500),line('s','Su',1,0)]);
    await actor.click(role('Kişilere böl'));
    expect(screen.queryByText('Adetleri paylaştır')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup',{name:'Su kime'})).not.toBeInTheDocument();
    for (const [name,n] of [['Pide',1],['Çay',2]]) {
      await actor.click(within(screen.getByRole('radiogroup',{name:name+' kime'})).getByRole('radio',{name:'Kişi '+n}));
    }
    await actor.click(role('Bölmeyi kaydet'));
    expect(save).toHaveBeenCalledWith([
      {label:'Kişi 1',lines:[{lineId:'p',quantity:1.5}]},
      {label:'Kişi 2',lines:[{lineId:'c',quantity:1}]},
    ]);
  });

  it('bir kuruşluk kalemi iki sıfırdan büyük paya bölemez',async()=>{
    const {actor,save}=mount([line('c','Çay',2,1)]);
    await actor.click(role('Kişilere böl'));
    await actor.click(role('Çay adetlerini paylaştır'));
    expect(role('Bölmeyi kaydet')).toBeDisabled();
    expect(save).not.toHaveBeenCalled();
  });

  it('aynı kalem ve miktardaki ikinci payı kendi etiketiyle seçer',async()=>{
    const lines=[{lineId:'c',quantity:1}];
    const {actor,payGroup}=mount([line('c','Çay',2,7000)],{
      mode:'ITEMS',groups:[1,2].map(n=>({label:'Kişi '+n,lines,amount:3500,paid:false})),
    });
    await actor.click(role('Kişi 2 payını seç'));
    expect(payGroup).toHaveBeenCalledWith(lines,'Kişi 2');
  });
});
