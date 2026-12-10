#!/usr/bin/env node
// 검색 로봇용 정적 사본 검사
// index.html 안에 미리 넣어 둔 #gameList · #contentList · #faq 의 HTML이
// 페이지 아래쪽 <script>의 render()가 한국어로 그리는 결과와 같은지 비교한다.
//
// 실행: 저장소 루트에서  node _tools/check-static-copy.js  (파일을 직접 줄 수도 있음: node _tools/check-static-copy.js index.html)
// 결과: 0 = 같음(통과) / 1 = 다름(어느 항목이 다른지 출력) / 2 = 검사 자체를 못 함(스크립트 실행 실패 등)
// 의존성 없음(Node만 있으면 됨). `_`로 시작하는 폴더라 GitHub Pages(Jekyll)가 사이트에 올리지 않는다.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TARGETS = [
  { id: 'gameList', name: '게임 카드' },
  { id: 'contentList', name: '그 밖에 만든 것' },
  { id: 'faq', name: 'FAQ' },
];
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
// 따옴표 안의 '<'·'>'(예: onerror="...'<div ...>'...")를 태그로 착각하지 않게 속성값을 통째로 건너뛴다.
const TAG_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

function fail(msg) {
  console.error('[검사 불가] ' + msg);
  process.exit(2);
}

function tags(html, from = 0) {
  const re = new RegExp(TAG_RE.source, 'g');
  re.lastIndex = from;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    out.push({ close: m[1] === '/', name: m[2].toLowerCase(), start: m.index, end: re.lastIndex, raw: m[0] });
  }
  return out;
}

// id가 붙은 요소의 안쪽 HTML(정적 사본)을 꺼낸다. 같은 이름의 태그만 세어 짝을 찾는다.
function staticInner(html, id, limit) {
  const list = tags(html.slice(0, limit));
  const open = list.find(t => !t.close && new RegExp(`\\bid\\s*=\\s*["']${id}["']`).test(t.raw));
  if (!open) fail(`index.html에서 id="${id}" 요소를 못 찾음`);
  let depth = 1;
  for (const t of tags(html.slice(0, limit), open.end)) {
    if (t.name !== open.name || VOID.has(t.name)) continue;
    depth += t.close ? -1 : 1;
    if (depth === 0) return html.slice(open.end, t.start);
  }
  fail(`id="${id}" 요소의 닫는 </${open.name}>를 못 찾음`);
}

// 컨테이너 안의 맨 위 단계 요소(카드 1장, FAQ 1개 …)로 나눈다.
function topItems(inner) {
  const items = [];
  let depth = 0, start = -1;
  for (const t of tags(inner)) {
    if (VOID.has(t.name) || t.raw.endsWith('/>')) {
      if (depth === 0) items.push(inner.slice(t.start, t.end));
      continue;
    }
    if (!t.close) {
      if (depth === 0) start = t.start;
      depth++;
    } else {
      depth--;
      if (depth === 0 && start >= 0) { items.push(inner.slice(start, t.end)); start = -1; }
      if (depth < 0) depth = 0;
    }
  }
  return items;
}

const norm = s => s.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
const text = s => s.replace(TAG_RE, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// 사람이 알아볼 이름: 게임은 제목(h3), FAQ는 질문(summary), 그 밖은 글자 앞부분
function label(item) {
  const m = item.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || item.match(/<summary[^>]*>([\s\S]*?)<\/summary>/);
  const t = text(m ? m[1] : item);
  return t.length > 40 ? t.slice(0, 40) + '…' : t;
}

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const cut = s => JSON.stringify(s.slice(Math.max(0, i - 30), i + 50));
  return `  ${i}번째 글자부터 다름\n    사본  : ${cut(a)}\n    render: ${cut(b)}`;
}

// render()를 가짜 DOM 위에서 한국어로 실행한다.
function renderKo(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (!scripts.length) fail('<script> 블록이 없음');
  const last = scripts[scripts.length - 1];
  const els = {};
  const el = id => els[id] || (els[id] = {
    id, innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {}, focus() {}, blur() {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; },
  });
  const document = {
    getElementById: el, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, createElement: () => el('_tmp'),
    documentElement: { lang: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {} } },
  };
  const ctx = {
    document, navigator: { language: 'ko' },
    localStorage: { getItem: k => (k === 'dyo_lang' ? 'ko' : null), setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, addEventListener() {}, scrollTo() {}, console,
    location: { search: '', hash: '', href: 'https://dyodyodyo.com/' },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  try {
    vm.runInContext(last[1], ctx, { filename: 'index.html <script>' });
  } catch (e) {
    fail('render() 스크립트 실행 실패: ' + e.message + '\n  (가짜 DOM에 없는 기능을 쓰게 됐다면 이 검사 스크립트의 renderKo()에 추가)');
  }
  return { els, scriptStart: last.index };
}

const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'index.html'));
if (!fs.existsSync(file)) fail('파일 없음: ' + file);
const html = fs.readFileSync(file, 'utf8');
const { els, scriptStart } = renderKo(html);

let problems = 0;
for (const { id, name } of TARGETS) {
  const rendered = els[id] && els[id].innerHTML;
  if (!rendered) fail(`render()가 #${id}를 그리지 않음`);
  const a = topItems(staticInner(html, id, scriptStart)).map(norm);
  const b = topItems(rendered).map(norm);
  const diffs = [];
  // 1) 이름(제목·질문)이 같은 것끼리 짝지음 → 하나가 빠지거나 끼어도 뒤 항목이 줄줄이 틀리게 나오지 않게
  const used = new Set(), pairs = [], loneB = [];
  b.forEach((item, j) => {
    const i = a.findIndex((x, k) => !used.has(k) && label(x) === label(item));
    if (i >= 0) { used.add(i); pairs.push([i, j]); } else loneB.push(j);
  });
  const loneA = a.map((_, i) => i).filter(i => !used.has(i));
  // 2) 이름이 안 맞는 것끼리는 순서대로 짝지음(이름을 바꾼 경우), 남는 것은 빠짐/남음
  while (loneA.length && loneB.length) pairs.push([loneA.shift(), loneB.shift()]);
  for (const [i, j] of pairs.sort((p, q) => p[1] - q[1])) {
    if (a[i] === b[j]) continue;
    const la = label(a[i]), lb = label(b[j]);
    diffs.push(`- 「${lb}」${la !== lb ? ` (사본은 「${la}」)` : ''}: 내용이 다름\n${firstDiff(a[i], b[j])}`);
  }
  loneB.forEach(j => diffs.push(`- 「${label(b[j])}」: 사본에 없음 (render ${j + 1}번째에만 있음 → 사본에 넣어야 함)`));
  loneA.forEach(i => diffs.push(`- 「${label(a[i])}」: render에 없음 (사본 ${i + 1}번째에만 있음 → 사본에서 지워야 함)`));
  // 3) 내용은 다 같은데 순서만 다른 경우
  if (!diffs.length && pairs.some(([i, j]) => i !== j)) {
    diffs.push(`- 순서가 다름\n    사본  : ${a.map(label).join(' / ')}\n    render: ${b.map(label).join(' / ')}`);
  }
  if (diffs.length) {
    problems += diffs.length;
    console.log(`✗ ${name} (#${id}): 사본 ${a.length}개 / render ${b.length}개, ${diffs.length}곳 다름`);
    diffs.forEach(d => console.log('  ' + d.replace(/\n/g, '\n  ')));
  } else {
    console.log(`✓ ${name} (#${id}): ${a.length}개 모두 같음`);
  }
}

if (problems) {
  console.log(`\n실패: 정적 사본이 render() 한국어 결과와 ${problems}곳 다릅니다. 사본을 render() 결과로 다시 채운 뒤 다시 검사하세요.`);
  process.exit(1);
}
console.log('\n통과: 정적 사본이 render() 한국어 결과와 같습니다.');
