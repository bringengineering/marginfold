// app.html = src/app.template.html + vendor/fflate.cjs + engine.cjs + tabular.cjs + 견본(가상) 인라인.
// 계산 코드는 engine.cjs 한 곳뿐이다(브라우저·CLI·MCP 공유).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => readFileSync(join(root, p), 'utf8');
const safe = s => s.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
const js = s => JSON.stringify(s).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
let t = rd('src/app.template.html');
const put = (mark, val) => { if (!t.includes(mark)) throw Error('마커 없음: ' + mark); t = t.replace(mark, () => val); };
put('/*@@FFLATE@@*/', safe(rd('vendor/fflate.cjs')));
put('/*@@ENGINE@@*/', safe(rd('engine.cjs')));
put('/*@@TABULAR@@*/', safe(rd('tabular.cjs')));
put("/*@@SAMPLE_ORDERS@@*/''", js(rd('samples/견본_주문.csv')));
put("/*@@SAMPLE_SETTLE@@*/''", js(rd('samples/견본_정산_utf8.csv')));
writeFileSync(join(root, 'app.html'), t);
const urls = [...new Set(t.match(/https?:\/\/[^\s"'<>)]+/g) || [])];
console.log(`app.html ${(t.length / 1024).toFixed(0)}KB · 외부 주소 문자열: ${urls.length ? urls.join(', ') : '없음'}`);
