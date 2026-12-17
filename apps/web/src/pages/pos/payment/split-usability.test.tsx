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
    expect(payGroup).toHaveBeenCalledWith([{lineId:'p',quantity:1}]);
    expect(save).not.toHaveBeenCalled();
  });
});
