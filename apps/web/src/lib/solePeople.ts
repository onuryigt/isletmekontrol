/** Yedeği olmayan işler: `GET /shifts/sole-people` (docs/sozlesme/yedegi-olmayan-isler.md). */
import { useAccountQuery } from './queries';

export interface SoleJob {
  kind: 'STATION' | 'OPEN' | 'CLOSE';
  station: { id: string; name: string } | null;
  person: { membershipId: string; name: string };
  days: number;
  personDays: number;
  /** Önümüzdeki 30 gündeki ilk tam gün izin. */
  leave: { from: string; to: string; pending: boolean; /** O günlere işi yapacak başka biri yazılmış. */ covered?: boolean } | null;
  backup: { membershipId: string; name: string; days: number } | null;
}

export const useSolePeople = (branchId: string) =>
  useAccountQuery<{ items: SoleJob[] }>('shifts', `/shifts/sole-people?branchId=${branchId}`, !!branchId, ['sole-people', branchId]);
