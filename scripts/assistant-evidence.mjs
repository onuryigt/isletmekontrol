// Offline. Read the saved public landing page and our own files as text.
// Never execute an input script or include its contents in the output.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const [rea, landing, ...own] = process.argv.slice(2);
if (!rea || !landing) throw new Error('Pass rea-agents directory, public landing HTML and any local TS sources.');
const parser = await import(pathToFileURL(resolve(rea, 'dist/domain/javascript/javascriptSourceParser.js')));
const topics = {
  assistant: /asistan|assistant/iu,
  menu: /menü|menu|katalog|catalog/iu,
  sales: /satış|ciro|sales|revenue/iu,
  staff: /personel|çalışan|vardiya|employee|staff|shift/iu,
  notice: /bildirim|uyarı|notification|alert/iu,
  mail: /e-?posta|mail/iu,
};
function inspect(name, sources) {
  let parsed = 0, nodes = 0;
  const matches = Object.fromEntries(Object.keys(topics).map(key => [key, 0]));
  for (const script of sources) {
    const tree = parser.parseCapturedJavaScriptSource(script, 'JavaScript');
    if (!tree) continue;
    parsed++;
    const stack = [tree.program];
    while (stack.length) {
      const node = stack.pop();
      if (!node?.type) continue;
      nodes++;
      const value = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
      if (value) for (const [key, pattern] of Object.entries(topics)) if (pattern.test(value)) matches[key]++;
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) stack.push(...child.filter(x => x?.type));
        else if (child?.type) stack.push(child);
      }
    }
  }
  console.log(JSON.stringify({ name, scripts: sources.length, parsed, nodes, matches }));
  if (!parsed) process.exitCode = 1;
}
const html = readFileSync(landing, 'utf8');
const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(m => !/json|\bsrc\s*=/i.test(m[1]) && m[2].trim()).map(m => m[2]);
inspect('public-landing', inline);
for (const fileName of own) {
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  });
  inspect(fileName, [outputText]);
}
