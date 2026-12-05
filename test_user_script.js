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

// 模拟组件 handleClickCheck：单选互斥、多选开关，并同步 .onChecked 与 input.checked
function option(letter, id, text, checked, type, group) {
  const letterEl = el('span', 'mr10', letter + '.');
  const contentEl = el('div', 'node_detail', text);
  const input = el('input', '', '');
  input.value = id;
  input.type = type || 'radio';
  input.checked = !!checked;
  const inner = el('div', 'fl ffff', '', [input, letterEl, contentEl]);
  const label = el('div', 'label clearfix', '', [inner]);
  const lab = el('div', 'nodeLab nodeLab12', '', [label]);
  const opt = {
    el: lab, input, letterEl, contentEl,
    setChecked(v) {
      input.checked = v;
      letterEl.className = v ? 'mr10 onChecked' : 'mr10';
      contentEl.className = v ? 'node_detail onChecked' : 'node_detail';
    },
  };
  lab.click = function () {
    if ((type || 'radio') === 'radio') {
      (opt.group || group || []).forEach((o) => o.setChecked(false));
      opt.setChecked(true);
    } else {
      opt.setChecked(!input.checked);
    }
    lab.clicks++;
  };
  if (checked) opt.setChecked(true);
  return opt;
}

function question(num, stem, optionSpecs, type) {
  const opts = optionSpecs.map((spec) => option(spec[0], spec[1], spec[2], spec[3], spec[4], null));
  opts.forEach((o) => { o.group = opts; });
  const numSpan = el('span', '', String(num));
  const numBox = el('div', 'subject_num fl', '', [numSpan]);
  const describe = el('div', 'subject_describe', stem);
  const typeSpan = el('span', 'subject_type', '【' + (type || '单选题') + '】 (2分)');
  const typeAnnex = el('div', 'subject_type_annex', '', [typeSpan]);
  const typeBox = el('div', 'subject_type_describe fl', '', [numBox, typeAnnex, describe]);
  const nodeBox = el('div', 'subject_node', '', opts.map((o) => o.el));
  const stemBox = el('div', 'subject_stem clearfix', '', [typeBox, nodeBox]);
  const block = el('div', 'examPaper_subject mt20', '', [stemBox]);
  block.options = opts;
  return block;
}

// ---------------------------------------------------------------- 沙箱

const body = el('body');
const page = el('div', 'wrap', '', [
  question(1, '中国的首都是哪里？', [['A', '11', '上海'], ['B', '12', '北京'], ['C', '13', '广州', true]], '单选题'),
  question(2, '红烧肉怎么做？', [['A', '41', '文火'], ['B', '42', '武火'], ['C', '43', '旺火', true], ['D', '44', '微火']], '单选题'),
  question(3, '下列哪些是直辖市？', [['A', '31', '北京', false, 'checkbox'], ['B', '32', '上海', true, 'checkbox'],
    ['C', '33', '重庆', false, 'checkbox'], ['D', '34', '天津', false, 'checkbox']], '多选题'),
  question(4, '判断：地球是圆的', [['A', '21', '正确'], ['B', '22', '错误']], '判断题'),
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
    getElementById: (id) => (id === 'wisdomtree-exam-export' ? panel : null),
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
vm.runInContext(fs.readFileSync(path.join(__dirname, 'wisdomtree-exam-export.user.js'), 'utf8'), sandbox);

const api = sandbox.window.__wisdomtreeExamExportApi;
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
const collectBlocks = () => blocks;
assert.strictEqual(blocks.length, 4, '页面题目块数不对');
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

// ---- 真实答案表格式（小节 + 题号 + 字母 + 说明）----
const table = [
  '单选',
  '1. B  早:中:晚 = 3:4:3',
  '2. D  文火',
  '多选',
  '3. ACD  减少外出就餐；多蒸煮少油炸',
  '判断（字母按你这份卷子的选项顺序）',
  '4. B  错',
].join('\n');
const trows = api.parseAnswerTable(table);
assert.strictEqual(trows.length, 4, '表头被当成答案行了');
assert.strictEqual(trows[0].letters, 'B', '第 1 行字母不对');
assert.strictEqual(trows[0].note, '早:中:晚 = 3:4:3', '说明文字没保留');
assert.strictEqual(trows[0].section, '单选');
assert.strictEqual(trows[0].indexInSection, 1);
assert.strictEqual(trows[1].letters, 'D');
assert.strictEqual(trows[1].section, '单选');
assert.strictEqual(trows[1].indexInSection, 2);
assert.strictEqual(trows[2].letters, 'ACD', '多选字母不对');
assert.strictEqual(trows[2].section, '多选');
assert.strictEqual(trows[2].indexInSection, 1);
assert.strictEqual(trows[3].letters, 'B');
assert.strictEqual(trows[3].section, '判断');
assert.strictEqual(trows[3].indexInSection, 1);

const missRows = api.parseAnswerTable('多选\n1. ABE  说明');
const missPlan = api.buildPlan(missRows, collectBlocks());
assert.ok(missPlan[0].note.indexOf('没有选项 E') >= 0, '缺选项时没提示');

const tplan = api.buildPlan(trows, collectBlocks());
assert.strictEqual(tplan.filter((p) => !p.block).length, 0, '有题没匹配上');
assert.strictEqual(tplan[0].block.num, 1, '单选第 1 题没对上');
assert.strictEqual(tplan[1].block.num, 2, '单选第 2 题没对上');
assert.strictEqual(tplan[2].block.num, 3, '多选题没对上');
assert.strictEqual(tplan[3].block.num, 4, '判断题没对上');
assert.strictEqual(tplan[2].targets.map((o) => o.letter).join(''), 'ACD', '多选目标选项不对');

// ---- 先取消旧的，再选新的 ----
const isChecked = (opt) => !!opt.el.querySelector('.onChecked') || !!opt.input.checked;
const forceCheck = (opt, v) => {
  opt.input.checked = v;
  const letter = opt.el.querySelector('.mr10');
  if (letter) letter.className = v ? 'mr10 onChecked' : 'mr10';
};

(async () => {
  // 1) 基础点选
  const result = await api.applyPlan(plan);
  assert.strictEqual(result.filled, 2, '点选数量不对');
  assert.strictEqual(result.notes.length, 0, '不该有报错');
  assert.strictEqual(blocks[0].options[1].el.clicks, 1, 'B 选项没点上');
  assert.strictEqual(blocks[1].options[0].el.clicks, 1, 'A 选项没点上');
  assert.strictEqual(blocks[0].options[0].el.clicks, 0, '点错选项');

  // 2) 多选题（第 3 题）预置勾了 B，答案表说选 A、C → B 要被取消
  const multiRows = api.parseAnswerTable('多选\n1. AC');
  const multiPlan = api.buildPlan(multiRows, collectBlocks());
  const multiBlock = multiPlan[0].block;
  assert.strictEqual(multiBlock.num, 3, '多选题没对上');
  const before = multiBlock.options.filter((o) => isChecked(o)).map((o) => o.letter);
  assert.strictEqual(JSON.stringify(before), '["B"]', '预置状态不对');
  const mr = await api.applyPlan(multiPlan);
  assert.strictEqual(mr.filled, 2, '应点两个选项');
  const after = multiBlock.options.filter((o) => isChecked(o)).map((o) => o.letter);
  assert.strictEqual(JSON.stringify(after), '["A","C"]', '旧选项没取消或没选上新的');
  assert.ok(mr.notes.join(' ').indexOf('已取消旧选项 B') >= 0, '没提示取消了旧选项');

  // 3) 判断题（第 4 题）预置勾了 B，答案表说 A → 单选互斥，点 A 自动顶掉 B
  const judgeBlock = blocks[3];
  forceCheck(judgeBlock.options[1], true);
  const judgeRows = api.parseAnswerTable('判断\n1. A');
  const judgePlan = api.buildPlan(judgeRows, collectBlocks());
  assert.strictEqual(judgePlan[0].block.num, 4, '判断题没对上');
  await api.applyPlan(judgePlan);
  const ja = judgeBlock.options.filter((o) => isChecked(o)).map((o) => o.letter);
  assert.strictEqual(JSON.stringify(ja), '["A"]', '单选没替换成新答案');

  // 大赦天下：来自 checkoutNotTrustScript 的定时器被丢弃，其它照常
  function checkoutNotTrustScript() { return sandbox.window.setTimeout(() => {}, 10); }
  function normalCaller() { return sandbox.window.setTimeout(() => {}, 10); }
  assert.strictEqual(checkoutNotTrustScript(), undefined, '检测用的定时器没有被丢弃');
  assert.notStrictEqual(normalCaller(), undefined, '普通定时器被误伤');
  assert.strictEqual(sandbox.window.__wisdomtreeAmnesty, true, '大赦补丁没装上');

  console.log('--- Markdown ---\n' + md);
  console.log('全部断言通过 ✔');
})().catch((e) => { console.error(e); process.exit(1); });
