import { DEMO_PASSWORD } from './demo-data';

export interface DemoPasswords {
  owner: string;
  staff: string;
}

export const DEMO_PASSWORD_MIN = 12;

/**
 * Kurulumu yapan kişinin girdiği iki parola: ilk satır hesap sahibi, ikinci
 * satır örnek personel. Depoda yazılı parola internete açık bir kurulumda
 * herkesçe bilinir; burada kabul edilmez. Hata iletisi parolayı içermez.
 */
export function readDemoPasswords(input: string): DemoPasswords {
  const [owner = '', staff = ''] = input.split(/\r?\n/);
  for (const [who, value] of [['Hesap sahibi', owner], ['Personel', staff]]) {
    if (value.length < DEMO_PASSWORD_MIN || value.length > 200) throw new Error(`${who} parolası ${DEMO_PASSWORD_MIN}-200 karakter olmalı.`);
    if (value.toLowerCase().includes(DEMO_PASSWORD.toLowerCase())) throw new Error(`${who} parolası belgelerde yazılı örnek parola olamaz.`);
    if (new Set(value).size < 5) throw new Error(`${who} parolası çok basit.`);
  }
  if (owner === staff) throw new Error('Hesap sahibi ile personel parolası farklı olmalı.');
  return { owner, staff };
}
