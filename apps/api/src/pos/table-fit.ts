/**
 * Masalar misafire uyuyor mu (saf mantık; docs/sozlesme/masa-uyumu.md): şubenin masaları doluyken hangi boy masada kaç kişi
 * oturduğu ve kaç masayı ikiye bölmenin yer açacağı. Masalar dolmuyorsa boş sandalye kayıp değildir, öneri çıkmaz.
 */
export const SLOT = 5;
/** İş gününün başından sayılan dilimler; gece yarısını geçen masa da sığsın. */
const SLOTS = (36 * 60) / SLOT;
/** Bundan uzun açık kalan adisyon unutulmuştur. */
const LONGEST = (6 * 60) / SLOT;
/** O gün masalarının en az bu kadarı kullanılan bölüm açık sayılır: kışın kapalı bahçe boş masa değildir. */
const AREA_OPEN = 1 / 3;
/** Açık bölümlerdeki masaların bu kadarı doluysa şube doludur. */
const FULL = 0.9;
/** Gün, masalar en az bu kadar dakika doluysa sayılır; öneri için bu kadar gün gerekir. */
const FULL_MINUTES = 30;
export const MIN_FULL_DAYS = 4;
/** Önerilen sayı, dolu günlerin en az bu kadarında işe yaramış olmalı. */
const SURE = 0.75;
/** Masa adisyonlarının en az bu kadarında kişi sayısı girilmiş olmalı; neredeyse hepsi aynıysa sayı alışkanlıkla yazılıyordur. */
const KNOWN = 0.7;
const SAME = 0.9;
const MIN_TICKETS = 50;
const MIN_TABLES = 5;
/** Kişi sayısı masanın bu katına çıkan ve en az iki kişi taşan grup yanına masa çekmiştir. Bir fazla kişi sandalye ekler. */
const JOINED = { times: 1.5, over: 2 };
const spills = (guests: number, seats: number) => guests >= seats * JOINED.times && guests >= seats + JOINED.over;
/** Bölümde bu kadar süre önce ve sonra kimse oturmuyorsa bölüm o saatte kapalıdır: öğlen açılan teras akşam boş masa değildir. */
const AREA_QUIET = 90 / SLOT;
/** O saatte açık sayılan masalar günün masalarının en az bu kadarı olmalı: herkes terastayken boş salon kapalı değildir. */
const OPEN_SHARE = 0.5;

export interface FitTable { id: string; area: string; seats: number }
/** `from`, `to`: iş gününün başından dakika. */
/** `also`: rezervasyonla aynı gruba ayrılan öteki masalar. */
export interface FitTicket { day: string; table: string; from: number; to: number; guests: number | null; also?: string[] | null }

export type FitStatus = 'OK' | 'FEW_TABLES' | 'FEW_TICKETS' | 'NO_GUESTS' | 'SAME_GUESTS' | 'NOT_FULL';
export interface FitSize {
  seats: number;
  tables: number;
  /** Masalar doluyken bu boydaki masalarda oturan ortalama kişi ve masanın yarısına sığan grupların payı, yüzde. */
  avgGuests: number;
  halfPct: number;
  /** İkiye bölünürse yer açacak masa sayısı; bölmek işe yaramıyorsa 0. */
  split: number;
}
export interface TableFit {
  status: FitStatus;
  tickets: number;
  guestPct: number;
  fullDays: number;
  /** Dolu günlerde masaların dolu kaldığı ortalama süre, dakika. */
  fullMinutes: number;
  /** Dolulukların en çok olduğu saat (iş gününün başından) ve gün: haftanın günü başına dolu gün sayısı. */
  peakHour: number | null;
  fullDates: string[];
  emptySeatPct: number;
  sizes: FitSize[];
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[(list.length - 1) >> 1];

export function tableFit(all: FitTable[], tickets: FitTicket[]): TableFit {
  const used = new Set(tickets.flatMap((t) => [t.table, ...(t.also ?? [])]));
  // Hiç kullanılmayan masa planda duruyordur, salonda değil.
  const tables = all.filter((t) => t.seats > 0 && used.has(t.id));
  const known = tickets.filter((t) => t.guests);
  const counts = new Map<number, number>();
  for (const t of known) counts.set(t.guests!, (counts.get(t.guests!) ?? 0) + 1);
  const out: TableFit = { status: 'OK', tickets: tickets.length, guestPct: tickets.length ? Math.round((known.length / tickets.length) * 100) : 0, fullDays: 0, fullMinutes: 0, peakHour: null, fullDates: [], emptySeatPct: 0, sizes: [] };
  const stop = (status: FitStatus) => ({ ...out, status });
  if (tables.length < MIN_TABLES) return stop('FEW_TABLES');
  if (tickets.length < MIN_TICKETS) return stop('FEW_TICKETS');
  if (known.length < tickets.length * KNOWN) return stop('NO_GUESTS');
  if (Math.max(...counts.values()) >= known.length * SAME) return stop('SAME_GUESTS');

  const index = new Map(tables.map((t, i) => [t.id, i]));
  const sizes = [...new Set(tables.map((t) => t.seats))].sort((a, b) => a - b);
  const sizeSum = new Map(sizes.map((s) => [s, { guests: 0, n: 0, half: 0, splits: [] as number[] }]));
  const hours = new Array<number>(SLOTS / (60 / SLOT)).fill(0);
  let [seats, seated] = [0, 0];
  const days = new Map<string, FitTicket[]>();
  for (const t of tickets) if (index.has(t.table)) (days.get(t.day) ?? days.set(t.day, []).get(t.day)!).push(t);

  for (const [day, list] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    // Masa x dilim: -1 boş, 0 kişi sayısı bilinmiyor, üstü oturan kişi. Aynı masadaki adisyonlar toplanır.
    const grid = tables.map(() => new Int16Array(SLOTS).fill(-1));
    const joined = tables.map(() => new Uint8Array(SLOTS));
    for (const t of list) {
      const [a, b] = [Math.max(0, Math.round(t.from / SLOT)), Math.min(SLOTS, Math.round(t.to / SLOT))];
      if (b - a > LONGEST) continue;
      const row = grid[index.get(t.table)!];
      for (let s = a; s < b; s++) row[s] = row[s] === 0 || !t.guests ? 0 : Math.max(row[s], 0) + t.guests;
      for (const other of t.also ?? []) {
        const i = index.get(other);
        if (i === undefined) continue;
        // Grubun kişisi ilk masada sayılır; yanındaki yalnız doludur.
        for (let s = a; s < b; s++) {
          grid[i][s] = Math.max(grid[i][s], 0);
          joined[index.get(t.table)!][s] = 1;
        }
      }
    }
    const areas = new Map<string, number[]>();
    tables.forEach((t, i) => (areas.get(t.area) ?? areas.set(t.area, []).get(t.area)!).push(i));
    const sat = new Set(list.flatMap((t) => [t.table, ...(t.also ?? [])]).map((id) => index.get(id)));
    const open = [...areas.values()].filter((ids) => ids.filter((i) => sat.has(i)).length >= ids.length * AREA_OPEN).map((ids) => {
      const busy = Array.from({ length: SLOTS }, (_, s) => ids.filter((i) => grid[i][s] >= 0).length);
      // Kapıdan gelen kalabalık grubun hangi masaları çektiği yazılmaz: aynı bölümdeki boş masalardan o kadarı doludur.
      const pulled = busy.map((n, s) => Math.min(ids.length - n, ids.reduce((sum, i) => sum + (!joined[i][s] && spills(grid[i][s], tables[i].seats) ? Math.ceil(grid[i][s] / tables[i].seats) - 1 : 0), 0)));
      return { ids, taken: busy.map((n, s) => n + pulled[s]), openAt: (s: number) => busy.slice(Math.max(0, s - AREA_QUIET), s + AREA_QUIET + 1).some((n) => n > 0) };
    });
    const dayTables = open.reduce((n, a) => n + a.ids.length, 0);
    const full: { s: number; open: number[] }[] = [];
    for (let s = 0; s < SLOTS; s++) {
      const now = open.filter((a) => a.openAt(s));
      const ids = now.flatMap((a) => a.ids);
      if (ids.length >= Math.max(MIN_TABLES, dayTables * OPEN_SHARE) && now.reduce((n, a) => n + a.taken[s], 0) >= ids.length * FULL) full.push({ s, open: ids });
    }
    if (full.length * SLOT < FULL_MINUTES) continue;

    out.fullDates.push(day);
    out.fullMinutes += full.length * SLOT;
    const halves = new Map(sizes.map((s) => [s, [] as number[]]));
    for (const { s, open: ids } of full) {
      hours[Math.floor((s * SLOT) / 60)] += 1;
      const small = new Map<number, number>();
      for (const i of ids) {
        const guests = grid[i][s];
        if (guests <= 0) continue;
        const size = tables[i].seats;
        const sum = sizeSum.get(size)!;
        sum.guests += guests;
        sum.n += 1;
        seats += size;
        seated += Math.min(guests, size);
        if (guests > Math.floor(size / 2)) continue;
        sum.half += 1;
        small.set(size, (small.get(size) ?? 0) + 1);
      }
      // Boş küçük masa varken büyüğüne oturan grup masayı bölmeden de yerleşirdi.
      const free = ids.filter((i) => grid[i][s] < 0).map((i) => tables[i].seats);
      for (const size of sizes) halves.get(size)!.push(Math.max(0, (small.get(size) ?? 0) - free.filter((f) => f <= size / 2).length));
    }
    // Yarısına sığan iki grup tek masanın iki parçasına oturur: bir masa yer açılır.
    for (const size of sizes) sizeSum.get(size)!.splits.push(Math.floor(median(halves.get(size)!) / 2));
  }

  out.fullDays = out.fullDates.length;
  if (out.fullDays < MIN_FULL_DAYS) return stop('NOT_FULL');
  out.fullMinutes = Math.round(out.fullMinutes / out.fullDays);
  out.peakHour = hours.indexOf(Math.max(...hours));
  out.emptySeatPct = seats ? Math.round((1 - seated / seats) * 100) : 0;
  out.sizes = sizes.map((size) => {
    const s = sizeSum.get(size)!;
    const sorted = s.splits.sort((a, b) => b - a);
    return {
      seats: size,
      tables: tables.filter((t) => t.seats === size).length,
      avgGuests: s.n ? Math.round((s.guests / s.n) * 10) / 10 : 0,
      halfPct: s.n ? Math.round((s.half / s.n) * 100) : 0,
      // Dört kişiliğin altı bölünmez.
      split: size >= 4 ? sorted[Math.ceil(sorted.length * SURE) - 1] : 0,
    };
  });
  return out;
}
