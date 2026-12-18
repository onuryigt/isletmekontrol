import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { fakeApi, reply } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { PosScreen } from './PosScreenPage';
import { createPosDb } from './offline/idb';
import { Snapshots } from './offline/snapshots';

const home = {
  terminal: { accountId:'pizza', id:'t1', businessName:'Pizza Locale', branchName:'Manisa', name:'Telefon tableti', currency:'TRY', timezone:'Europe/Istanbul' },
  staff: [{ membershipId:'m1', initials:'AY', name:'Ayşe Yılmaz', locked:false }],
};
afterEach(()=>{localStorage.clear();sessionStorage.clear();});

function open(route:unknown, account='kiyi', factory=new IDBFactory()) {
  localStorage.setItem(POS_TERMINAL_KEY,'ipt_device');
  const api=fakeApi({'GET /pos/terminal':route});
  render(<ThemeProvider theme={makeTheme('light')}>
    <PosScreen fetchImpl={api.fetchImpl} panelAccountId={account} idbFactory={factory} />
  </ThemeProvider>);
  return api;
}

it.each([reply(409,{code:'POS_ACCOUNT_MISMATCH',message:'Farklı hesap'}),home])('eski personel oturumunu farklı panelde açmaz ve cihaz kaydını korur',async route=>{
  const saved=JSON.stringify({sessionToken:'pss_staff',staff:home.staff[0]});
  sessionStorage.setItem(POS_SESSION_KEY,saved);
  const api=open(route);
  expect(await screen.findByText('Bu kasa başka bir hesaba bağlı')).toBeVisible();
  expect(screen.queryByText(/Pizza Locale|Ayşe Yılmaz/)).toBeNull();
  expect(api.find('GET','/pos/terminal')[0].headers['X-Pos-Account-Id']).toBe('kiyi');
  expect(api.find('GET','/pos/menu/terminal')).toHaveLength(0);
  expect(api.find('POST','/pos/terminal/qr')).toHaveLength(0);
  expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe('ipt_device');
  expect(sessionStorage.getItem(POS_SESSION_KEY)).toBe(saved);
});

it('eşleşen hesapta PIN ekranını açar',async()=>{
  open(home,'pizza');
  expect(await screen.findByText('Pizza Locale')).toBeVisible();
});

it.each(['pizza',undefined])('çevrimdışıyken yabancı veya doğrulanamayan eski kaydı göstermez',async accountId=>{
  const factory = new IDBFactory();
  const snapshots = new Snapshots(createPosDb(factory));
  await snapshots.save('home',{...home,terminal:{...home.terminal,accountId}});
  open(()=>{throw new TypeError('offline');},'kiyi',factory);
  expect(await screen.findByText(accountId?'Bu kasa başka bir hesaba bağlı':'Kasa hesabı doğrulanamadı')).toBeVisible();
  expect(screen.queryByText(/Pizza Locale|Ayşe Yılmaz/)).toBeNull();
});

it('aynı hesaptaki çevrimdışı kasanın kayıtlı PIN ekranını korur',async()=>{
  const factory = new IDBFactory();
  const snapshots = new Snapshots(createPosDb(factory));
  await snapshots.save('home',home);
  open(()=>{throw new TypeError('offline');},'pizza',factory);
  expect(await screen.findByText('Pizza Locale')).toBeVisible();
});
