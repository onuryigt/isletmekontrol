import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { baseRoutes, my, performerAccess } from '../panel/inspections/fixtures';
import { dayKey } from '../../lib/format';

const session = { token: 'tok', accountId: ACCOUNT_ID };
const branches = [BRANCH_ID, 'branch2'].map((id,i)=>({
  id, name:i ? 'Moda':'Kadıköy', businessId:BUSINESS_ID, businessName:'Deneme',
  requiresLocation:false,radiusM:null, today:'2026-12-13',dates:['2026-12-13','2026-12-12'],
  templates:[{id:'t1',name:'Kapanış',counts:[],items:[{id:'i1',kind:'ITEM',name:'Süt',unit:'lt'}]}],
}));
const me = { open:null,branches,suggestedBranchId:'branch2',upcomingShifts:[],recent:[],breakTypes:[] };

it('gecikme bildirimi için önerilen vardiya şubesini tekrar sormadan kullanır',async()=>{
  const {api}=renderApp('/m/giris-cikis',{...session,routes:{...signedInRoutes(staffAccess()),
    'GET /attendance/me':me,'GET /operational-requests/mine':[],'GET /overtime/mine':[],
    'GET /attendance-corrections':[],'POST /operational-requests':{},
  }});
  await userEvent.click(await screen.findByRole('button',{name:'Gecikeceğimi bildir'}));
  const dialog=within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('combobox')).toHaveTextContent('Moda');
  await userEvent.type(dialog.getByLabelText(/Neden/),'Trafik');
  await userEvent.click(dialog.getByRole('button',{name:'Talebi gönder'}));
  await waitFor(()=>expect(api.find('POST','/operational-requests')[0]?.body).toMatchObject({branchId:'branch2',kind:'LATE_EXCUSE'}));
});

it('sayımda açık kaydın şubesi önceliklidir, iki şubenin ve günün taslağı karışmaz',async()=>{
  const a=staffAccess();
  a.permissions.COUNT_SUBMIT='OWN';
  renderApp('/m/sayim',{...session,routes:{...signedInRoutes(a),
    'GET /counts/my':{branches},'GET /attendance/me':{...me,open:{branchId:BRANCH_ID}},
  }});
  await userEvent.type(await screen.findByLabelText('Süt'),'12');
  expect(screen.getByRole('combobox')).toHaveTextContent('Kadıköy');
  await userEvent.type(screen.getByLabelText('Not (isteğe bağlı)'),'Kadıköy sayımı');
  await userEvent.click(screen.getByRole('button',{name:/Dün/}));
  expect(screen.getByLabelText('Süt')).toHaveValue('');
  await userEvent.click(screen.getByRole('button',{name:/Bugün/}));
  expect(screen.getByLabelText('Süt')).toHaveValue('12');
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(await screen.findByRole('option',{name:/Moda/}));
  expect(screen.getByLabelText('Süt')).toHaveValue('');
  expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('');
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(await screen.findByRole('option',{name:/Kadıköy/}));
  expect(screen.getByLabelText('Süt')).toHaveValue('12');
  expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('Kadıköy sayımı');
});

it('vardiya belirsizse rastgele şubede sayım başlatmaz',async()=>{
  const a=staffAccess();
  a.permissions.COUNT_SUBMIT='OWN';
  renderApp('/m/sayim',{...session,routes:{...signedInRoutes(a),
    'GET /counts/my':{branches},'GET /attendance/me':{...me,suggestedBranchId:'not-authorized'},
  }});
  expect(await screen.findByText('Sayım yapacağınız şubeyi seçin.')).toBeVisible();
  expect(screen.queryByLabelText('Süt')).toBeNull();
});

it('denetim için tek uygun formu ve şubeyi hazırlar, Başlat komutunu bekler',async()=>{
  const {api}=renderApp('/m/denetimler',{...session,routes:{...baseRoutes(performerAccess()),'GET /inspections/my':my()}});
  await userEvent.click(await screen.findByRole('button',{name:'Denetim başlat'}));
  const dialog=within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('button',{name:'Başlat'})).toBeEnabled();
  expect(dialog.getByRole('combobox')).toHaveTextContent('Haftalık hijyen');
  expect(api.find('POST','/inspections')).toHaveLength(0);
});

it('saatlik izinde aynı günün başka saatlerindeki izin için çakışma göstermez',async()=>{
  const day=dayKey(new Date());
  renderApp('/m/izin',{...session,routes:{...signedInRoutes(staffAccess()),
    'GET /leaves/mine':[{id:'l1',type:'ANNUAL',status:'APPROVED',startDate:day,endDate:day,startTime:'12:00',endTime:'14:00',days:1,createdAt:new Date().toISOString()}],
  }});
  expect(await screen.findByText(/Bu tarihlerde zaten/)).toBeVisible();
  await userEvent.click(screen.getByLabelText(/Saatlik izin/));
  expect(screen.queryByText(/Bu tarihlerde zaten/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Bitiş'),{target:{value:'13:00'}});
  expect(screen.getByText(/Bu tarihlerde zaten/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Bitiş'),{target:{value:''}});
  expect(screen.getByRole('button',{name:'Talep gönder'})).toBeDisabled();
});
