import { expect, it } from 'vitest';

import { fillLink, linkAllowed, tillLinksProblem } from './tillLinks';

const ticket = { id: 'a1', number: 12, tableName: 'Bahçe & 3', total: 15050, paidTotal: 2500, pendingTotal: 0 };

it('yer tutucular kodlanarak dolar, tutar kalan tutardır', () => {
  expect(fillLink('https://a.example/x?no={adisyon}&m={masa}&t={tutar}&k={kimlik}&t2={tutar}', ticket))
    .toBe('https://a.example/x?no=12&m=Bah%C3%A7e%20%26%203&t=125.50&k=a1&t2=125.50');
  expect(fillLink('kurye://ac?m={masa}', { ...ticket, tableName: null })).toBe('kurye://ac?m=');
});

it('yalnız site ve uygulama adresi kullanılır', () => {
  for (const ok of ['https://a.example', 'http://192.168.1.5:8080/x', 'kurye://ac/{kimlik}']) expect(linkAllowed(ok)).toBe(true);
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT://x', 'data://x', 'file:///x', 'https://{masa}.example', 'https://a@b.example', 'https://a.example/{x}', 'a.example', '']) expect(linkAllowed(bad)).toBe(false);
});

it('ad boş, yinelenen ya da adres yanlışsa neden söylenir', () => {
  const url = 'https://a.example';
  expect(tillLinksProblem([{ name: 'Kurye', url }])).toBeNull();
  expect(tillLinksProblem([{ name: ' ', url }])).toMatch(/1 ile 30/);
  expect(tillLinksProblem([{ name: 'Kurye', url }, { name: 'KURYE', url }])).toMatch(/iki kez/);
  expect(tillLinksProblem([{ name: 'Kurye', url: 'kurye' }])).toMatch(/Kurye · .*https/);
});
