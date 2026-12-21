// Türler: src/i18n/i18n.test.ts bu betik kütüphanesini içe aktarır.
export const LANGS: string[];
export const PHASE1_SCOPE: string[];
export const DATA_FILES: string[];
export interface Scan { file: string; keys: string[]; unwrapped: { line: number; text: string }[]; dynamic: number; moduleLevel: number[] }
export function listSources(root: string): string[];
export function scanFile(path: string, text: string): Omit<Scan, 'file'>;
export function scanTree(root: string): Scan[];
export function inScope(file: string, scope?: string[]): boolean;
export function skipped(file: string): boolean;
export function areaOf(file: string): string;
export function readDictionary(path: string): Map<string, string>;
export function placeholders(s: string): string;
