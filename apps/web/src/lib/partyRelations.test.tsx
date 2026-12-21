import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { InstallmentEditor } from '../pages/panel/finance/PartyPlansTab';
import { addDays, addMonths, kurusInput, parseKurus, splitInstallments } from './partyRelations';

describe('cari ilişkileri yardımcıları', () => {
  it('eşit taksit: kuruş artığı son taksitte, aylık vadeler ay sonuna çekilir', () => {
    expect(splitInstallments(100000, 3, '2027-01-31', 'MONTH')).toEqual([
      { dueDate: '2027-01-31', amount: 33333 },
      { dueDate: '2027-02-28', amount: 33333 },
      { dueDate: '2027-03-31', amount: 33334 },
    ]);
    expect(splitInstallments(1000, 2, '2027-01-01', 'WEEK').map((i) => i.dueDate)).toEqual(['2027-01-01', '2027-01-08']);
  });

  it('geçersiz girdide boş liste döner', () => {
    expect(splitInstallments(0, 3, '2027-01-01', 'MONTH')).toEqual([]);
    expect(splitInstallments(100, 0, '2027-01-01', 'MONTH')).toEqual([]);
    expect(splitInstallments(100, 3, '', 'MONTH')).toEqual([]);
  });

  it('gün ve ay ekleme', () => {
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  });

  it('tutar metni ile kuruş arasında gidip gelir', () => {
    expect(parseKurus('1.234,56')).toBe(123456);
    expect(parseKurus('1234.5')).toBe(123450);
    expect(parseKurus('')).toBeNull();
    expect(parseKurus('abc')).toBeNull();
    expect(kurusInput(123456)).toBe('1234,56');
    expect(kurusInput(5000)).toBe('50');
  });
});

describe('taksit düzenleyici', () => {
  const rows = [
    { dueDate: '2027-01-10', amount: '300' },
    { dueDate: '2027-02-10', amount: '600' },
  ];

  it('toplam tutmazsa farkı gösterir ve son taksite yazar', () => {
    const onChange = vi.fn();
    render(<InstallmentEditor rows={rows} total={100000} onChange={onChange} />);
    expect(screen.getByRole('status').textContent).toContain('fark');
    fireEvent.click(screen.getByRole('button', { name: 'Farkı son taksite yaz' }));
    expect(onChange).toHaveBeenCalledWith([rows[0], { dueDate: '2027-02-10', amount: '700' }]);
  });

  it('toplam tutunca düzeltme düğmesi çıkmaz; taksit silinebilir', () => {
    const onChange = vi.fn();
    render(<InstallmentEditor rows={rows} total={90000} onChange={onChange} />);
    expect(screen.getByRole('status').textContent).toContain('toplam tutuyor');
    expect(screen.queryByRole('button', { name: 'Farkı son taksite yaz' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1. taksiti sil' }));
    expect(onChange).toHaveBeenCalledWith([rows[1]]);
    expect(screen.getByLabelText('2. taksit tutarı')).toBeTruthy();
  });
});
