// Panel dili denetimi (son tur, s-dil). TypeScript sözdizim ağacıyla:
//  - anahtarlar: t('…') / tx('…') çağrılarındaki sabit metinler,
//  - sarılmamış metin: arayüzde görünen Türkçe metin (JSX metni, metin
//    öznitelikleri, Türkçe harf içeren dizgiler) t()/tx() dışında kalmışsa.
// Hem `scripts/i18n-denetim.mjs` betiği hem `src/i18n/i18n.test.ts` kullanır.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

export const LANGS = ['en', 'de', 'fr', 'es', 'ru', 'ar'];

/** Birinci aşamanın kapsamı: bu dosyalarda sarılmamış metin kalmamalı. */
export const PHASE1_SCOPE = [
  'components/',
  'i18n/',
  'pages/auth/',
  'pages/panel/PanelLayout.tsx',
  'pages/panel/PanelNav.tsx',
  'lib/navDescriptions.ts',
  'lib/shellIndex.ts',
];

/** Panelden ayrı dil altyapısı olan ya da çevrilmeyen yerler: sayımda ayrı tutulur. */
// `lib/printRender/`: basılı fişi sunucu çizer; buradaki dosyalar
// `apps/api/src/pos/printing/` dosyalarının birebir kopyasıdır ("elle
// değiştirmeyin", `lib/printRender/sync.test.ts` farkı yakalar). Web tarafında
// t() ya da `// i18n-ignore` eklenemez; fiş dili ayrı iştir (sunucu tarafı).
const SKIP_DIRS = ['pages/pos/', 'pages/site/', 'pages/kiosk/', 'pages/platform/', 'i18n/locales/', 'test/', 'design/', 'lib/printRender/'];

/**
 * `pages/pos/` içinde durup panelde çizilen dosyalar: denetim bunları panel
 * sayfası gibi tarar. Panelden erişilen her `pages/pos/` dosyası bu listede ya
 * da nedeniyle `POS_TERMINAL_FILES` içinde olmalı (`src/i18n/i18n.test.ts`).
 * Terminalle ortak bileşen metnini `useSharedText()` ile alır.
 */
export const POS_PANEL_FILES = [
  'pages/pos/payment/payButtonRun.ts',
  'pages/pos/ApprovalCard.tsx',
  'pages/pos/ApprovalDialog.tsx',
  'pages/pos/ApprovalNotices.tsx',
  'pages/pos/ApprovalPage.tsx',
  'pages/pos/ApprovalSettings.tsx',
  'pages/pos/FiscalTools.tsx',
  'pages/pos/NoteKeyboard.tsx',
  'pages/pos/NoteKeys.tsx',
  'pages/pos/RequesterTable.tsx',
  'pages/pos/approvals.ts',
  'pages/pos/delivery/CallerDevices.tsx', 'pages/pos/delivery/MissedCalls.tsx', 'pages/pos/delivery/CourierLimitAdvice.tsx',
  'pages/pos/delivery/CommissionSettings.tsx',
  'pages/pos/delivery/CourierReport.tsx',
  'pages/pos/delivery/DeliveryDelays.tsx',
  'pages/pos/delivery/DeliveryPanel.tsx',
  'pages/pos/delivery/WideCrop.tsx',
  'pages/pos/delivery/DeliveryZones.tsx',
  'pages/pos/delivery/FeedbackForms.tsx',
  'pages/pos/delivery/FeedbackSeen.tsx',
  'pages/pos/delivery/KioskSettings.tsx',
  'pages/pos/delivery/MenuDraft.tsx',
  'pages/pos/delivery/draftContent.ts',
  'pages/pos/delivery/OrderHistory.tsx',
  'pages/pos/delivery/PanelAddressBook.tsx',
  'pages/pos/delivery/ProductHours.tsx',
  'pages/pos/delivery/QrMenuTools.tsx',
  'pages/pos/delivery/QrReportTools.tsx',
  'pages/pos/delivery/Reconcile.tsx',
  'pages/pos/delivery/Settings.tsx',
  'pages/pos/delivery/Settlement.tsx',
  'pages/pos/delivery/addressFile.ts',
  'pages/pos/delivery/shared.tsx',
  'pages/pos/delivery/statement.ts',
  'pages/pos/delivery/types.ts',
  'pages/pos/drawer/CountSummary.tsx',
  'pages/pos/drawer/ForeignCount.tsx',
  'pages/pos/drawer/SpotKinds.tsx',
  'pages/pos/drawer/DrawerHistory.tsx',
  'pages/pos/drawer/DrawerPulse.tsx',
  'pages/pos/drawer/OpenList.tsx',
  'pages/pos/drawer/Panel.tsx',
  'pages/pos/drawer/countMoney.ts',
  'pages/pos/drawer/PaymentSummary.tsx',
  'pages/pos/drawer/ReopenedDays.tsx',
  'pages/pos/drawer/Report.tsx',
  'pages/pos/drawer/ReportLists.tsx',
  'pages/pos/drawer/reportTicketState.ts',
  'pages/pos/payment/useApproval.tsx',
  'pages/pos/rolePresets.ts',
];

/** Panelden erişilse de panel diline çevrilmeyen `pages/pos/` dosyaları ve nedeni. */
export const POS_TERMINAL_FILES = {
  'pages/pos/CatalogPane.tsx': 'panelde satış ekranının önizlemesi; kasadaki görünümle aynı kalır',
  'pages/pos/OnScreenKeyboard.tsx': 'terminal klavyesi; NoteKeyboard yalnız terminalde açar',
  'pages/pos/PosShell.tsx': 'terminal kabuğu; FiscalTools yalnız terminal bölümünde kullanır',
  'pages/pos/board/BoardView.tsx': 'numaratör ekranının önizlemesi; cihazdaki görünümle aynı kalır',
  'pages/pos/delivery/GuestFeedbackForm.tsx': 'misafir ekranı; panel yalnız türünü alır',
  'pages/pos/delivery/MobileMenu.tsx': 'taslak ön izlemesi misafirin gördüğü menüyü çizer',
  'pages/pos/display/DisplayStage.tsx': 'müşteri ekranının önizlemesi; cihazdaki görünümle aynı kalır',
  'pages/pos/drawer/ReportPrint.tsx': 'yalnız kasa ekranındaki rapor yazdırır',
  'pages/pos/drawer/ReportLists.types.ts': 'yalnız tür',
  'pages/pos/drawer/types.ts': 'tür ve kasa ekranının tutar denetimi',
  'pages/pos/editNote.ts': 'metin göstermez',
  'pages/pos/floorHooks.ts': 'terminal kancaları',
  'pages/pos/hooks.ts': 'metin göstermez',
  'pages/pos/keyboardPolicy.ts': 'metin göstermez',
  'pages/pos/useHoldRepeat.ts': 'metin göstermez',
  'pages/pos/liveStream.ts': 'metin göstermez',
  'pages/pos/pinRules.ts': 'metin göstermez',
  'pages/pos/pos6Routes.tsx': 'yalnız adresler',
  'pages/pos/posApi.ts': 'terminal istemcisi',
  'pages/pos/terminalLanguage.ts': 'terminal dili; dil adları kendi dilinde yazılır',
  'pages/pos/ui.tsx': 'terminal çizim parçaları',
};

/**
 * Menü verisi dosyaları: modül düzeyindeki metin (menü adı, alt başlık,
 * açıklama) çizimde çevrilir; anahtarları menüden çalışma anında toplanır
 * (`src/i18n/i18n.test.ts`). Bu dosyalarda modül düzeyi sarılmamış sayılmaz.
 */
export const DATA_FILES = ['pages/panel/PanelLayout.tsx', 'lib/navDescriptions.ts', 'lib/modules.ts', 'pages/panel/pos/posNav.tsx'];

const TR_CHARS = /[çğıöşüÇĞİÖŞÜâÂ]/;
const TEXT_ATTRS = new Set(['label', 'title', 'placeholder', 'helperText', 'aria-label', 'alt', 'tooltip', 'emptyText', 'description', 'subheader', 'primary', 'secondary', 'message', 'confirmLabel', 'cancelLabel', 'heading', 'hint', 'caption', 'text']);
// Görünmeyen değerler: stil, adres, sınıf, kimlik, test ve veri öznitelikleri.
const NON_TEXT_ATTRS = /^(keywords|sx|className|to|href|src|id|key|name|type|variant|color|size|component|role|data-.*|aria-(controls|labelledby|describedby|haspopup|current|expanded)|autoComplete|inputMode|pattern|method|rel|target|edge|anchor|placement|align|direction|justifyContent|alignItems|value|defaultValue|mode|icon|htmlFor|form|lang|dir|severity|orientation|fontWeight|position|loading)$/;

export function listSources(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); continue; }
      if (!/\.(ts|tsx)$/.test(name) || /\.(test|spec)\.tsx?$/.test(name) || name.endsWith('.d.ts')) continue;
      out.push(relative(root, p).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const isWrapCall = (n) => ts.isCallExpression(n) && ((ts.isIdentifier(n.expression) && (n.expression.text === 't' || n.expression.text === 'tx' || n.expression.text === 'translate'))
  || (ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === 't')));

function inFunction(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

/** `NAV_KEYWORDS` gibi görünmeyen arama sözcüğü tabloları. */
const IGNORED_CONSTS = new Set(['NAV_KEYWORDS']);
function inIgnoredBlock(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && IGNORED_CONSTS.has(p.name.text)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

function insideWrap(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (isWrapCall(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

function attrName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p.name.getText();
    if (ts.isPropertyAssignment(p)) return 'prop:' + (p.name.getText().replace(/['"]/g, ''));
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isFunctionLike(p) || ts.isSourceFile(p)) return null;
  }
  return null;
}

function ignored(src, node) {
  const line = src.getLineAndCharacterOfPosition(node.getStart(src)).line;
  const lines = src.text.split('\n');
  return /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore-next-line/.test(lines[line - 1] ?? '');
}

/** Bir dizgi kullanıcıya görünen metin mi? Kaba ama tutarlı kural. */
function looksVisible(text, attr) {
  const s = text.trim();
  if (!s || !/\p{L}/u.test(s)) return false;
  if (/^(https?:|\/|\.\/|#|@|[a-z]+:\/\/)/.test(s)) return false;
  if (attr && NON_TEXT_ATTRS.test(attr.replace(/^prop:/, ''))) return false;
  if (TR_CHARS.test(s)) return true;
  if (attr && TEXT_ATTRS.has(attr.replace(/^prop:/, ''))) return /\s/.test(s) || /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]+$/.test(s);
  return false;
}

/*
 * Geniş kip (`--genis`): Türkçe harf (ç ğ ı ö ş ü) içermeyen metinleri de sayar
 * ("Kapat", "Gider ekle", `Row k="Tutar"`, `{açık ? 'Kapat' : 'Aç'}`).
 * Ölçüt, yanlış alarmı düşük tutmak için yalnız metnin GİDECEĞİ YERE bakar:
 *  1. JSX'in çocuğu olarak çizilen dizgi/şablon (`<b>{'Kapat'}</b>`,
 *     `{x ? 'Açık' : 'Kapalı'}`, `{ad || 'Adsız'}`) ve
 *  2. kullanıcıya görünen bir özniteliğe ya da nesne alanına giden değer
 *     (`TEXT_ATTRS` + projede sık geçen `WIDE_ATTRS`).
 *  Başka yerdeki (işlev argümanı, değişken, dönüş değeri) Türkçe harfsiz dizgi
 *  sayılmaz; o yerleri birinci kural (Türkçe harf) zaten yakalar.
 * Değer kuralı: harf içermeli; adres, yol, kimlik biçimleri (camelCase,
 * snake_case, kebab-case, BÜYÜK_SABİT, nokta.ayrımlı), rakamla başlayan
 * (ölçü, stil), tarih biçim dizgisi (`dd.MM.yyyy`, `HH:mm`) ve tek harf dışarıda.
 * Kalan: boşluk içeren söz öbeği, büyük harfle başlayan tek sözcük; JSX
 * çocuğunda ayrıca en az üç harfli küçük harfli sözcük ("adet").
 * 3. `tx()` ile işaretlenmiş modül düzeyi sabitin (dosyada tanımlı ya da adıyla
 *    içe aktarılmış) `t()` olmadan çizildiği yer: `{DURUM[x]}`, `label={TUR.a}`,
 *    `{BASLIK}`. Dizi üstünde `.map((o) => o.label)` gibi dolaylı kullanım
 *    izlenmez (yanlış alarm riski).
 */
const WIDE_ATTRS = new Set(['subtitle', 'allLabel', 'k', 'note', 'empty', 'noOptionsText', 'titleAccess', 'legend', 'loadingText', 'intro',
  'submitLabel', 'openText', 'closeText', 'clearText', 'linkText', 'labelRowsPerPage', 'noun', 'emptyLabel', 'actionLabel', 'header', 'headerName',
  'okText', 'sub', 'unit', 'summary', 'detail', 'aria-valuetext', 'getOptionLabel', 'tooltipTitle', 'buttonLabel', 'emptyTitle', 'emptyMessage']);

const isTextAttr = (attr) => !!attr && (TEXT_ATTRS.has(attr.replace(/^prop:/, '')) || WIDE_ATTRS.has(attr.replace(/^prop:/, '')));

function looksVisibleWide(text, where) {
  const s = text.trim();
  if (!s || !/\p{L}/u.test(s) || s.length < 2) return false;
  if (/^(https?:|\/|\.\/|#|@|[a-z]+:\/\/|mailto:|tel:)/.test(s)) return false;
  if (where !== 'child' && where && NON_TEXT_ATTRS.test(where.replace(/^prop:/, ''))) return false;
  if (TR_CHARS.test(s)) return true;
  if (where !== 'child' && !isTextAttr(where)) return false;
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(s)) return false; // camelCase
  if (/^[A-Za-z0-9]+([_.-][A-Za-z0-9]+)+$/.test(s) && !/^[A-ZÇĞİÖŞÜ][a-z]+-[A-Za-z]/.test(s)) return false; // snake_case, kebab-case, nokta.ayrımlı
  if (/^[A-Z0-9_]+$/.test(s)) return false; // SABİT, kısaltma (KDV, PDF)
  if (/^\d/.test(s)) return false; // ölçü, stil, sayı
  if (/^[dDMyYHhmsSaA.:/ ,-]+$/.test(s)) return false; // tarih/saat biçimi
  if (/\s/.test(s)) return /\p{L}{2,}/u.test(s);
  if (/^[A-ZÇĞİÖŞÜ][a-zçğıöşü]+[.:!?…]?$/.test(s)) return true;
  return where === 'child' && /^[a-zçğıöşü]{3,}[.:!?…]?$/.test(s);
}

/*
 * Öznitelik kuralı (her iki kipte): görünen metin özniteliğine doğrudan yazılan
 * düz dizgi (`label="KDV"`, `placeholder="adet"`, `title={'E-posta'}`) Türkçe
 * harf içermese de, tek sözcük ya da kısaltma olsa da sayılır. Yalnız dilden
 * bağımsız değerler dışarıda: tek parça adres/yol, harfsiz değerler, rakamlı ve
 * küçük harfsiz örnek kodlar ve aşağıdaki kısaltma/birim listesi (her dilde aynı okunur).
 */
export const PLAIN_ATTRS = new Set(['label', 'placeholder', 'title', 'aria-label', 'helperText', 'alt']);
export const LANGUAGE_NEUTRAL = new Set(['API', 'CSV', 'IBAN', 'QR', 'POS', 'PDF', 'XLSX', 'XML', 'JSON', 'SMS', 'URL', 'ID', 'PIN', 'SKU', 'GTIN', 'EAN', 'HTTPS', 'HTTP', 'IP', 'USB', 'NFC', 'OK', 'TL', '₺', '°C', '°F']);

function plainAttrVisible(s) {
  const v = s.trim();
  if (!/\p{L}/u.test(v)) return false;
  // Tek parça adres/yol; "https://… ya da /menu" gibi söz içeren örnek sayılır.
  if (!/\s/.test(v) && /^(https?:|\/|\.\/|#|@|[a-z]+:\/\/|mailto:|tel:|[A-Za-z]:\\)/.test(v)) return false;
  if (LANGUAGE_NEUTRAL.has(v)) return false;
  // Intl/date-fns biçim dizgisi ("dd.MM.yyyy", "HH:mm"); "GG.AA.YYYY" gibi Türkçe kısaltmalı ipucu sayılır.
  if (/^(d{1,4}|M{1,4}|y{2,4}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|a)([.:/ ,-]+(d{1,4}|M{1,4}|y{2,4}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|a))*$/.test(v)) return false;
  // Rakamlı, küçük harfsiz örnek kod ya da numara ("EGT-2027-XXXXXXXX").
  if (/\d/.test(v) && !/\p{Ll}/u.test(v)) return false;
  return true;
}

/** Doğrudan bir JSX özniteliğinin değeri olan dizginin öznitelik adı (`label="…"`, `label={'…'}`). */
function directAttrOf(node) {
  const p = node.parent;
  if (ts.isJsxAttribute(p)) return p.name.getText();
  if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) return p.parent.name.getText();
  return null;
}

/**
 * Dizginin gideceği yer: JSX çocuğu ('child'), JSX özniteliği (adı) ya da
 * nesne alanı ('prop:ad'). Koşul, `||`, `??`, `&&` ve parantez üstünden yürür.
 */
function destinationOf(node) {
  let cur = node;
  for (let p = node.parent; p; cur = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p)) continue;
    if (ts.isConditionalExpression(p)) { if (p.condition === cur) return null; continue; }
    if (ts.isBinaryExpression(p) && /^(\|\||\?\?|&&)$/.test(p.operatorToken.getText())) { if (p.left === cur && p.operatorToken.getText() === '&&') return null; continue; }
    if (ts.isJsxExpression(p)) {
      if (ts.isJsxAttribute(p.parent)) return p.parent.name.getText();
      if (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent)) return 'child';
      return null;
    }
    if (ts.isJsxAttribute(p)) return p.name.getText();
    if (ts.isPropertyAssignment(p)) return p.initializer === cur ? 'prop:' + p.name.getText().replace(/['"]/g, '') : null;
    return null;
  }
  return null;
}

/** Dosyanın modül düzeyinde `tx()` içeren sabitleri. */
export function txConstantsOf(path, text) {
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = new Set();
  const hasTx = (n) => {
    let found = false;
    const v = (m) => { if (found) return; if (ts.isCallExpression(m) && ts.isIdentifier(m.expression) && m.expression.text === 'tx') found = true; else ts.forEachChild(m, v); };
    v(n);
    return found;
  };
  for (const st of src.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer && hasTx(d.initializer)) out.add(d.name.text);
  }
  return out;
}

/**
 * Bir dosyayı tarar: anahtarlar ve sarılmamış metinler.
 * `opts.wide`: geniş kip (yukarıdaki ölçüt). `opts.txNames`: bütün ağaçtaki
 * `tx()` sabitlerinin adları (içe aktarılanları tanımak için).
 * @returns {{ keys: string[], unwrapped: { line: number, text: string }[], dynamic: number }}
 */
export function scanFile(path, text, opts = {}) {
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const keys = [];
  const unwrapped = [];
  let dynamic = 0;
  const moduleLevel = [];
  const dataFile = DATA_FILES.includes(path);
  const wide = !!opts.wide;
  const visible = (node, s) => looksVisible(s, attrName(node)) || (wide && looksVisibleWide(s, destinationOf(node)));
  // Geniş kipte: bu dosyada görünen tx() sabitleri (yerel ya da adıyla içe aktarılmış).
  const txNames = new Set();
  if (wide) {
    for (const n of txConstantsOf(path, text)) txNames.add(n);
    for (const st of src.statements) {
      const nb = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (opts.txNames?.has((el.propertyName ?? el.name).text)) txNames.add(el.name.text);
    }
  }
  const rootName = (e) => {
    while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) e = e.expression;
    return ts.isIdentifier(e) ? e.text : null;
  };
  const flag = (node, s) => {
    if (ignored(src, node) || inIgnoredBlock(node)) return;
    if (dataFile && !inFunction(node)) return;
    unwrapped.push({ line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1, text: s.trim().replace(/\s+/g, ' ').slice(0, 90) });
  };
  const visit = (node) => {
    if (isWrapCall(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : '';
      if (callee === 't' && !inFunction(node)) moduleLevel.push(src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1);
      const a = node.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) keys.push(a.text);
      else if (a) dynamic += 1;
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxText(node)) {
      const s = node.text;
      if (/\p{L}/u.test(s) && !insideWrap(node)) flag(node, s);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      const isKey = (ts.isPropertyAssignment(p) && p.name === node) || ts.isLiteralTypeNode(p) || ts.isElementAccessExpression(p)
        || (ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText()))
        || ts.isCaseClause(p) || (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && /^(get|set|has|includes|startsWith|endsWith|getItem|setItem|removeItem|querySelector|addEventListener|removeEventListener|toLocaleUpperCase|toLocaleLowerCase|toLocaleString|toLocaleDateString|toLocaleTimeString|localeCompare|split|join|replace|test|match|padStart|padEnd)$/.test(p.expression.name.text));
      const direct = directAttrOf(node);
      if (!isKey && !insideWrap(node) && (visible(node, node.text) || (direct && PLAIN_ATTRS.has(direct) && plainAttrVisible(node.text)))) flag(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…');
      if (!insideWrap(node) && visible(node, parts)) flag(node, parts);
      // İçteki ifadelere yine in.
    } else if (wide && txNames.size && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isIdentifier(node))) {
      // tx() sabitinin t() olmadan çizildiği yer. Erişim zincirinin en dışı sayılır.
      const p = node.parent;
      const inner = (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === node;
      const name = ts.isIdentifier(node) ? node.text : rootName(node);
      if (!inner && name && txNames.has(name) && !(ts.isPropertyAccessExpression(p) && p.name === node) && !insideWrap(node)) {
        const where = destinationOf(node);
        if (where === 'child' || isTextAttr(where)) flag(node, `‹tx sabiti› ${node.getText(src)}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return { keys, unwrapped, dynamic, moduleLevel };
}

export const inScope = (file, scope = PHASE1_SCOPE) => scope.some((s) => (s.endsWith('/') ? file.startsWith(s) : file === s));
export const skipped = (file) => SKIP_DIRS.some((d) => file.startsWith(d)) && !POS_PANEL_FILES.includes(file);

/** Sayfa alanı: pages/panel/<alan>/…, components, lib … */
export function areaOf(file) {
  const m = file.match(/^pages\/panel\/([^/]+)\//);
  if (m) return 'panel/' + m[1];
  if (file.startsWith('pages/panel/')) return 'panel (kök dosyalar)';
  const n = file.match(/^pages\/([^/]+)\//);
  if (n) return n[1];
  return file.split('/')[0];
}

/** Ağaçtaki bütün modül düzeyi `tx()` sabitlerinin adları (geniş kip için). */
export function txConstantsOfTree(root) {
  const names = new Set();
  for (const f of listSources(root)) {
    if (skipped(f)) continue;
    for (const n of txConstantsOf(f, readFileSync(join(root, f), 'utf8'))) names.add(n);
  }
  return names;
}

/** @param {{ wide?: boolean }} [opts] geniş kip: bkz. `looksVisibleWide`. */
export function scanTree(root, opts = {}) {
  const files = listSources(root);
  const txNames = opts.wide ? txConstantsOfTree(root) : undefined;
  const result = [];
  for (const f of files) {
    if (skipped(f)) continue;
    const r = scanFile(f, readFileSync(join(root, f), 'utf8'), { wide: opts.wide, txNames });
    result.push({ file: f, ...r });
  }
  return result;
}

/**
 * Bağlamlı anahtar `Metin|bağlam` (bkz. `src/i18n/index.tsx` `splitContext`;
 * kural aynı olmalı). Sözlükte bağlamlı anahtar AYRI bir anahtardır: kendi
 * çevirisini ister (denetim, eksik listesi ve test tam anahtara bakar);
 * bağlamsız anahtarın çevirisine düşüş yalnız çalışma anında olur. Bu yüzden
 * `'İptal'` ile `'İptal|sayı'` farklı çevrilebilir, çelişki sayılmaz.
 */
const CONTEXT_RE = /^(.*\S)\|([a-zçğıöşü][a-zçğıöşü0-9-]{0,23})$/su;
export function splitContext(key) {
  const m = CONTEXT_RE.exec(key);
  return m ? { text: m[1], context: m[2] } : { text: key };
}

/** Dil dosyasındaki anahtar → çeviri eşlemini okur (TS nesne sabiti). */
export function readDictionary(path) {
  const text = readFileSync(path, 'utf8');
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const dict = new Map();
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name) || ts.isNoSubstitutionTemplateLiteral(node.name))
      && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      dict.set(node.name.text, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return dict;
}

export const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

/**
 * Sözlük parçaları: `src/i18n/locales/<dil>/<alan>.ts`. Her alan ekibi kendi
 * parçasına yazar; çalışma anında seçilen dilin bütün parçaları birleşir.
 * Çevrilecek (henüz çevirisi yazılmamış) anahtarlar `src/i18n/cevrilecek/<alan>.json`.
 */
export const localesDir = (src) => join(src, 'i18n', 'locales');
export const pendingDir = (src) => join(src, 'i18n', 'cevrilecek');

/** Bir dilin parça adları (dosya adı, uzantısız), sıralı. */
export function partsOf(src, lang) {
  const dir = join(localesDir(src), lang);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^[a-z0-9-]+\.ts$/.test(f)).map((f) => f.replace(/\.ts$/, '')).sort();
}

/**
 * İki parçadaki çeviri aynı mı? Yalnız karşılaştırmada bölünmez boşluk
 * (U+00A0, dar U+202F) düz boşlukla eşit sayılır: Fransızcada `kabuk.ts` iki
 * noktadan önce düz boşluk, bazı alan parçaları bölünmez boşluk kullanır;
 * ikisi de doğru görünür, çelişki değildir. Çeviriler değiştirilmez.
 */
export const sameTranslation = (a, b) => a === b || (a ?? '').replace(/[\u00a0\u202f]/g, ' ') === (b ?? '').replace(/[\u00a0\u202f]/g, ' ');

/**
 * Bir dilin bütün parçalarını okur ve birleştirir.
 * @returns {{ merged: Map<string,string>, parts: Map<string, Map<string,string>>, conflicts: { key: string, parts: string[] }[] }}
 * `conflicts`: aynı anahtar iki parçada farklı çevrilmiş.
 */
export function readLanguage(src, lang) {
  const parts = new Map();
  for (const name of partsOf(src, lang)) parts.set(name, readDictionary(join(localesDir(src), lang, `${name}.ts`)));
  const merged = new Map();
  const owner = new Map();
  const conflicts = new Map();
  for (const [name, dict] of parts) {
    for (const [k, v] of dict) {
      if (merged.has(k) && !sameTranslation(merged.get(k), v)) {
        const c = conflicts.get(k) ?? new Set([owner.get(k)]);
        c.add(name);
        conflicts.set(k, c);
        continue;
      }
      if (!merged.has(k)) { merged.set(k, v); owner.set(k, name); }
    }
  }
  return { merged, parts, conflicts: [...conflicts].map(([key, ps]) => ({ key, parts: [...ps] })) };
}

/** Çevrilecekler listesi (yoksa boş). */
export function readPending(src, area) {
  const f = join(pendingDir(src), `${area}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
}

/** Sözlük parçasını TS dosyası olarak yazar (anahtarlar sıralı, tek tırnaklı). */
export function renderPart(lang, area, dict) {
  const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  const keys = [...dict.keys()].sort((a, b) => a.localeCompare(b, 'tr'));
  const body = keys.map((k) => `  ${q(k)}: ${q(dict.get(k))},`).join('\n');
  return `// Panel dili: ${lang} sözlüğü, "${area}" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; \`node scripts/i18n-parca.mjs\` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
${body}
};

export default dict;
`;
}
