import { BadRequestException } from '@nestjs/common';
import { DEFAULT_PRICING, quote } from '../billing/pricing';
import { MARKET_INTEGRATIONS } from '../modules/market';
import { MODULE_KEYS } from '../modules/modules';
import { assertProductFiles, defaultProductFiles, runProductChecks } from './product-checks';

const tariff = { pricing: DEFAULT_PRICING, revision: 4, updatedAt: null, closed: [] };
const files = defaultProductFiles('GETIR');

it.each([...MODULE_KEYS, ...MARKET_INTEGRATIONS.map(it => it.key)])('catalog check %s uses real definitions', key => {
  const result = runProductChecks(key, defaultProductFiles(key), tariff);
  expect(result.ok).toBe(true);
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
  expect(result.lines).toContainEqual(expect.objectContaining({ code: 'QUOTE', file: 'acceptance.json' }));
});

it('quotes the complete license chain without connecting, charging or treating pilot checks as live tests', () => {
  const total = quote(DEFAULT_PRICING, 30, 'YEARLY', ['POS', 'SALES', 'CHANNELS']).totalKurus;
  const content = JSON.stringify({ branches: 30, period: 'YEARLY', expectedTotalKurus: total });
  const result = runProductChecks('GETIR', [...files, { name: 'zincir.test.json', content }], { ...tariff, closed: ['CHANNELS'] });
  expect(result.ok).toBe(true);
  expect(result.lines.map(l => l.code)).toEqual(expect.arrayContaining(['SALE_CLOSED', 'UNVERIFIED', 'TOTAL_MATCH']));
  expect(result.lines.some(l => l.message.includes(String(total)))).toBe(true);
});

it.each([
  ['{', 'INVALID_JSON'],
  ['{"branches":10,"branches":1,"period":"YEARLY"}', 'INVALID_OBJECT'],
  ['{"branches":501,"period":"YEARLY"}', 'SCENARIO_FIELDS'],
  ['{"branches":1,"period":"YEARLY","unexpected":true}', 'SCENARIO_FIELDS'],
  ['{"branches":30,"period":"YEARLY","expectedTotalKurus":1}', 'TOTAL_MISMATCH'],
])('rejects malformed or failed scenarios %s', (content, code) => {
  const result = runProductChecks('GETIR', [...files, { name: 'ornek.test.json', content }], tariff);
  expect(result.ok).toBe(false);
  expect(result.lines).toContainEqual(expect.objectContaining({ code, file: 'ornek.test.json', level: 'error' }));
});

it('does not trust cross-product files, forged dependency lists or extra commands', () => {
  const content = JSON.stringify({ ...JSON.parse(files[0].content), requires: [], command: 'secretValue' });
  const result = runProductChecks('GETIR', [{ name: 'product.json', content }], tariff);
  expect(result.lines.map(l => l.code)).toEqual(expect.arrayContaining(['DEPENDENCIES', 'MISSING_FILE', 'MANIFEST_FIELDS']));
  expect(JSON.stringify(result)).not.toContain('secretValue');
  expect(runProductChecks('POS', files, tariff).ok).toBe(false);
  expect(() => defaultProductFiles('unknown')).toThrow(BadRequestException);
});

it.each(['../foo.md', '.env', 'app.sh', 'folder/test.md', 'other.json', 'secret.js', 'file.md\0'])('blocks unsafe filename %s', name => {
  expect(() => assertProductFiles([{ name, content: 'test' }])).toThrow(BadRequestException);
});

it.each(['-----BEGIN PRIVATE KEY-----', 'Bearer abc', '{"pass\\u0077ord":"abc"}', 'api_key=abc', 'ŞİFRE: test', 'AIzaabcdefghijklmno', 'postgres://foo:foo@host', 'not\x1b[31m'])('blocks secrets or escape sequences %s', content => {
  expect(() => assertProductFiles([{ name: 'note.md', content }])).toThrow(BadRequestException);
});

it('enforces size in bytes, file count, case-insensitive names and total size', () => {
  const item = { name: 'test.md', content: 'ş'.repeat(8192) };
  const many = (count: number, content: string) => Array.from({ length: count }, (_, i) => ({ name: i + '.md', content }));
  expect(() => assertProductFiles([item])).not.toThrow();
  expect(() => assertProductFiles([item, { ...item, name: 'TEST.md' }])).toThrow(BadRequestException);
  expect(() => assertProductFiles([{ ...item, content: item.content + 'ş' }])).toThrow(BadRequestException);
  expect(() => assertProductFiles(many(17, ''))).toThrow(BadRequestException);
  expect(() => assertProductFiles(many(5, item.content))).toThrow(BadRequestException);
});
