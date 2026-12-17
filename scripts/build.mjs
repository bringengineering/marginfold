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
// 링크 표기일 뿐 요청을 만들지 않는 것: canonical 주소, SVG 이름공간. 이 둘 외의 외부 주소가 생기면 여기에 나타난다.
const ALLOWED = [/^https:\/\/bringengineering\.github\.io\/marginfold\/app\.html$/, /^http:\/\/www\.w3\.org\/2000\/svg$/];
const extra = urls.filter(u => !ALLOWED.some(r => r.test(u)));
console.log(`app.html ${(t.length / 1024).toFixed(0)}KB · 외부 주소 문자열: ${extra.length ? extra.join(', ') : '없음(canonical·SVG 이름공간 제외)'}`);
