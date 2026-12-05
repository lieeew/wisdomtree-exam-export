// 油猴脚本的无浏览器单测：stub 出最小 DOM，跑一遍「抓包 → 导出」和「解析答案 → 点选」。
// 用法：node test_user_script.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

// ---------------------------------------------------------------- 迷你 DOM

function el(tag, cls, text, kids) {
  const node = {
    tagName: (tag || 'div').toUpperCase(),
    className: cls || '',
    textContent: text || '',
    style: {},
    value: '',
    set innerHTML(v) { this.value = String(v).replace(/<[^>]*>/g, ''); },
    get innerHTML() { return this.value; },
    children: kids || [],
    parent: null,
    clicks: 0,
    listeners: {},
    click() { this.clicks++; (this.listeners.click || []).forEach((f) => f()); },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    matches(sel) {
      sel = sel.trim();
      if (sel.startsWith('.')) return this.className.split(/\s+/).indexOf(sel.slice(1)) >= 0;
      return this.tagName === sel.toUpperCase();
    },
    querySelectorAll(sel) {
      const chains = sel.split(',').map((s) => s.trim().split(/\s+/)).filter((c) => c.length);
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          const hit = chains.some((chain) => {
            if (!child.matches(chain[chain.length - 1])) return false;
            let i = chain.length - 2;
            let p = child.parent;
            while (i >= 0) {
              if (!p || !p.matches(chain[i])) return false;
              i--;
              p = p.parent;
            }
            return true;
          });
          if (hit) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    append(...cs) { cs.forEach((c) => { this.children.push(c); c.parent = this; }); },
    appendChild(c) { this.children.push(c); c.parent = this; return c; },
    remove() {},
    closest(sel) {
      let node = this;
      while (node) {
        if (node.matches(sel)) return node;
        node = node.parent;
      }
      return null;
    },
  };
  node.children.forEach((c) => { c.parent = node; });
  return node;
}

function link(node) {
  node.children.forEach((c) => { c.parent = node; link(c); });
  return node;
}

function option(letter, id, text, checked) {
  const letterEl = el('span', 'mr10', letter + '.');
  const contentEl = el('div', 'node_detail', text);
  const input = el('input', '', '');
  input.value = id;
  input.checked = !!checked;
  const inner = el('div', 'fl ffff', '', [input, letterEl, contentEl]);
  const label = el('div', 'label clearfix', '', [inner]);
  const lab = el('div', 'nodeLab nodeLab12', '', [label]);
  if (checked) letterEl.className = 'mr10 onChecked';
  return lab;
}

function question(num, stem, options) {
  const numSpan = el('span', '', String(num));
  const numBox = el('div', 'subject_num fl', '', [numSpan]);
  const describe = el('div', 'subject_describe', stem);
  const typeBox = el('div', 'subject_type_describe fl', '', [numBox, describe]);
  const nodeBox = el('div', 'subject_node', '', options);
  const stemBox = el('div', 'subject_stem clearfix', '', [typeBox, nodeBox]);
  return el('div', 'examPaper_subject mt20', '', [stemBox]);
}

// ---------------------------------------------------------------- 沙箱

const body = el('body');
const page = el('div', 'wrap', '', [
  question(1, '中国的首都是哪里？', [option('A', '11', '上海'), option('B', '12', '北京'), option('C', '13', '广州')]),
  question(2, '判断：地球是圆的', [option('A', '21', '正确'), option('B', '22', '错误')]),
]);
body.children.push(page);
link(body);

const sent = [];
const sandbox = {
  console,
  setTimeout: (fn) => { fn(); return 0; },   // 测试里不真等
  clearTimeout: () => {},
  TextEncoder,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  Blob: class {},
  URL: {createObjectURL: () => 'blob:x', revokeObjectURL: () => {}},
  navigator: {clipboard: {writeText: async () => {}}},
  localStorage: {getItem: () => null, setItem: () => {}},
  location: {
    href: 'https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList/doexamination/473252/stu1/exam1/1000009484/433',
    hash: '#/webExamList/doexamination/473252/stu1/exam1/1000009484/433',
  },
  document: {
    readyState: 'complete',
    body,
    documentElement: body,
    createElement: () => el('div', '', ''),
    getElementById: (id) => (id === 'xxt-exam-export' ? panel : null),
    addEventListener: () => {},
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  },
  XMLHttpRequest: function () {},
  fetch: async (url, opts) => {
    sent.push({url, body: opts && opts.body});
    return {json: async () => ({status: '200', rt: {}})};
  },
};
let panel = null;
sandbox.window = sandbox;
sandbox.XMLHttpRequest.prototype = {open() {}, send() {}, addEventListener() {}};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'xxt-exam-export.user.js'), 'utf8'), sandbox);

const api = sandbox.window.__xxtExamExportApi;
assert(api, '调试接口没挂上');

// ---------------------------------------------------------------- 抓包 → 导出

const PAPER = {
  rt: {
    examBase: {
      workExamParts: [{
        questionCount: 2,
        questionDtos: [
          {id: 1, name: '<p>中国的首都是哪里？</p>', questionType: {id: 1}, questionScore: '2',
            questionOptions: [{id: 11, content: '上海'}, {id: 12, content: '北京'}, {id: 13, content: '广州'}]},
          {id: 2, name: '<p>判断：地球是圆的</p>', questionType: {id: 14}, questionScore: '1',
            questionOptions: [{id: 21, content: '正确'}, {id: 22, content: '错误'}]},
        ],
      }],
    },
  },
};
const listeners = {};
const fake = Object.create(sandbox.XMLHttpRequest.prototype);
fake.addEventListener = (type, fn) => { listeners[type] = fn; };
fake.responseURL = 'https://taurusexam-api.zhihuishu.com/taurusExam/gateway/t/v1/student/doExam';
fake.responseType = '';
fake.responseText = JSON.stringify(PAPER);
sandbox.XMLHttpRequest.prototype.send.call(fake);
listeners.load.call(fake);

const qs = api.buildQuestions();
assert.strictEqual(qs.length, 2, '题目数不对');
assert.strictEqual(qs[0].stem, '中国的首都是哪里？');
assert.strictEqual(qs[0].options[1].text, '北京');
assert.strictEqual(qs[1].type, '判断题');

const md = api.renderMarkdown(qs);
assert(md.includes('## 1. 单选题（2 分）'), 'Markdown 标题不对');
assert(md.includes('中国的首都是哪里？'), 'Markdown 里没有题干');
assert(md.includes('- **B.** 北京'), 'Markdown 里没有选项');
assert(api.renderCsv(qs).includes('"北京"'), 'CSV 里没有选项');
assert.strictEqual(JSON.parse(api.renderJson(qs)).count, 2, 'JSON 题数不对');

// ---------------------------------------------------------------- 自动填答案

const rows = api.parseAnswerTable('1. B\n2、A');
assert.strictEqual(rows.length, 2, '答案行数不对');
assert.strictEqual(rows[0].num, 1);
assert.strictEqual(rows[0].value, 'B');
assert.strictEqual(rows[1].num, 2);
assert.strictEqual(rows[1].value, 'A');

const byStem = api.parseAnswerTable('中国的首都是哪里？ -> 北京');
assert.strictEqual(byStem[0].stem, '中国的首都是哪里？');
assert.strictEqual(byStem[0].value, '北京');

const blocks = api.collectBlocks();
assert.strictEqual(blocks.length, 2, '页面题目块数不对');
assert.strictEqual(blocks[0].num, 1);
assert.strictEqual(blocks[0].stem, '中国的首都是哪里？');
assert.strictEqual(JSON.stringify(blocks[0].options.map((o) => o.letter)), '["A","B","C"]');
assert.strictEqual(blocks[0].options[1].text, '北京');
assert.strictEqual(blocks[0].options[1].id, '12');

assert.strictEqual(JSON.stringify(api.valueToLetters('B', blocks[0].options)), '["B"]');
assert.strictEqual(JSON.stringify(api.valueToLetters('A,C', blocks[0].options)), '["A","C"]');
assert.strictEqual(JSON.stringify(api.valueToLetters('北京', blocks[0].options)), '["B"]');

const plan = api.buildPlan(api.parseAnswerTable('1. B\n2. A'), blocks);
assert.strictEqual(plan.length, 2);
assert.strictEqual(plan[0].targets[0].letter, 'B');
assert.strictEqual(plan[1].targets[0].letter, 'A');

(async () => {
  const result = await api.applyPlan(plan);
  assert.strictEqual(result.filled, 2, '点选数量不对');
  assert.strictEqual(result.notes.length, 0, '不该有报错');
  assert.strictEqual(blocks[0].options[1].el.clicks, 1, 'B 选项没点上');
  assert.strictEqual(blocks[1].options[0].el.clicks, 1, 'A 选项没点上');
  assert.strictEqual(blocks[0].options[0].el.clicks, 0, '点错选项');

  // 大赦天下：来自 checkoutNotTrustScript 的定时器被丢弃，其它照常
  function checkoutNotTrustScript() { return sandbox.window.setTimeout(() => {}, 10); }
  function normalCaller() { return sandbox.window.setTimeout(() => {}, 10); }
  assert.strictEqual(checkoutNotTrustScript(), undefined, '检测用的定时器没有被丢弃');
  assert.notStrictEqual(normalCaller(), undefined, '普通定时器被误伤');
  assert.strictEqual(sandbox.window.__xxtAmnesty, true, '大赦补丁没装上');

  console.log('--- Markdown ---\n' + md);
  console.log('全部断言通过 ✔');
})().catch((e) => { console.error(e); process.exit(1); });
