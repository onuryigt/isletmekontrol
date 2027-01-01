type Dict = Map<string, string>;
type Clash = [word: string, keys: string[]];
export const PARTIAL: string[];
export function readLocale(lang: string): Dict;
export function fullLocales(): Dict[];
export function sameWords(partial: Dict, full: Dict[]): Clash[];
export function newClashes(lang: string, full: Dict[], allowed?: Record<string, string[][]>): Clash[];
