// 시험용 최소 xlsx 생성(정산 시트, 맨 위에 제목·안내 2줄 + 머리글). fflate 사용 — 가상 데이터.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const f = require('../vendor/fflate.cjs'), T = require('../tabular.cjs');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rows = T.parseCsvText(T.decodeCsvBytes(readFileSync(join(root, 'samples/견본_정산_utf8.csv'))));
const all = [['정산 내역 (가상 견본)'], ['조회기간: 2026-12-01 ~ 2026-12-31'], ...rows];
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const col = i => String.fromCharCode(65 + i);
const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
  all.map((r, ri) => `<row r="${ri + 1}">` + r.map((c, ci) => (/^\d+$/.test(c) && ci === 1)
    ? `<c r="${col(ci)}${ri + 1}"><v>${c}</v></c>`
    : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>';
const enc = s => new TextEncoder().encode(s);
const zip = f.zipSync({
  '[Content_Types].xml': enc('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
  '_rels/.rels': enc('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
  'xl/workbook.xml': enc('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="정산" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels': enc('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/worksheets/sheet1.xml': enc(sheet),
});
writeFileSync(join(root, 'samples/견본_정산_제목줄포함.xlsx'), zip);
console.log('xlsx', zip.length, 'bytes');
