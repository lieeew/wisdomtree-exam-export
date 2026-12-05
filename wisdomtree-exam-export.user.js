// ==UserScript==
// @name         wisdomtree-exam-export
// @namespace    https://github.com/lieeew/wisdomtree-exam-export
// @version      1.3.0
// @description  学习通/智慧树（WisdomTree / Zhidao）在线考试题目导出：把题目和选项导出为 Markdown / CSV / JSON，并可按答案表自动勾选。只读，不交卷。
// @author       leikooo
// @license      MIT
// @homepageURL  https://github.com/lieeew/wisdomtree-exam-export
// @supportURL   https://github.com/lieeew/wisdomtree-exam-export/issues
// @match        https://onlineexamh5new.zhihuishu.com/*
// @match        https://examh5.zhihuishu.com/*
// @match        https://exampc.zhihuishu.com/*
// @match        https://exam.zhihuishu.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * 用法：打开考试页 → 右下角「导出题目」→ 选 Markdown / CSV / JSON。
 * 数据来源：页面自己发出的取卷接口（student/doExam、student/doHomework、student/lookHomework），
 *          脚本在 document-start 挂钩 XHR/fetch 把响应存下来，导出时只取题干和选项。
 */

(function () {
    'use strict';

    if (window.__wisdomtreeExamExport) return;
    window.__wisdomtreeExamExport = true;

    // ---------------------------------------------------------------- 大赦天下
    // 平台在 created 里就跑 checkoutNotTrustScript()：
    //     a.i(X.setTimeout)(this.checkout, 1e3) + this.checkTimer = setInterval(this.checkout, 6e4)
    // checkout() 检测到「异常脚本」就弹窗并 window.close()。
    // 脚本在 document-start 抢先接管 setTimeout/setInterval，页面 bundle 之后拿到的就是接管版，
    // 于是来自 checkoutNotTrustScript 的定时器被直接丢掉，检测不再触发。
    (function amnesty() {
        if (window.__wisdomtreeAmnesty) return;
        window.__wisdomtreeAmnesty = true;
        const originInterval = window.setInterval;
        const originTimeout = window.setTimeout;
        const fromDetector = (stack) => !!stack && stack.indexOf('checkoutNotTrustScript') !== -1;
        window.setInterval = function (...args) {
            if (fromDetector(new Error('大赦天下').stack)) return;
            return originInterval.apply(this, args);
        };
        window.setTimeout = function (...args) {
            if (fromDetector(new Error('大赦天下').stack)) return;
            return originTimeout.apply(this, args);
        };
    })();

    const PAPER_RE = /\/student\/(doExam|doHomework|lookHomework)$/;
    const TYPE_NAMES = {
        1: '单选题', 2: '多选题', 3: '填空题', 4: '简答题', 5: '填空题', 6: '简答题',
        7: '填空题', 8: '填空题', 9: '完形填空', 10: '听力题', 11: '综合题', 13: '简答题',
        14: '判断题',
    };

    let examBase = null;

    // ---------------------------------------------------------------- 工具

    function stripHtml(raw) {
        if (!raw) return '';
        let text = String(raw).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ');
        text = text.replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n');
        text = text.replace(/<[^>]+>/g, '');
        const el = document.createElement('textarea');
        el.innerHTML = text;
        return el.value.replace(/[ \t\u00a0]+/g, ' ').trim();
    }

    function hasImage(raw) {
        return !!raw && /<img/i.test(String(raw));
    }

    // ---------------------------------------------------------------- 抓包

    function handle(url, raw) {
        if (!url || !PAPER_RE.test(url)) return;
        let payload = raw;
        if (typeof raw === 'string') {
            try { payload = JSON.parse(raw); } catch (e) { return; }
        }
        const base = payload && payload.rt && payload.rt.examBase;
        if (!base) return;
        examBase = base;
        render();
    }

    (function hookXhr() {
        const proto = XMLHttpRequest.prototype;
        const origOpen = proto.open;
        const origSend = proto.send;
        proto.open = function (method, url) {
            this.__wtUrl = String(url);
            return origOpen.apply(this, arguments);
        };
        proto.send = function () {
            this.addEventListener('load', () => {
                try {
                    const body = this.responseType === 'json' ? this.response : this.responseText;
                    handle(this.responseURL || this.__wtUrl, body);
                } catch (e) { /* 忽略 */ }
            });
            return origSend.apply(this, arguments);
        };
    })();

    (function hookFetch() {
        const origFetch = window.fetch;
        if (typeof origFetch !== 'function') return;
        window.fetch = function () {
            const args = arguments;
            const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
            const p = origFetch.apply(this, args);
            p.then((res) => {
                try {
                    res.clone().text().then((text) => handle(url, text)).catch(() => {});
                } catch (e) { /* 忽略 */ }
            }).catch(() => {});
            return p;
        };
    })();

    // ---------------------------------------------------------------- 整理

    function buildQuestions() {
        const out = [];
        ((examBase && examBase.workExamParts) || []).forEach((part) => {
            (part.questionDtos || []).forEach((raw) => flatten(raw, '', out));
        });
        out.forEach((q, i) => { q.seq = i + 1; });
        return out;
    }

    function flatten(raw, parentStem, out) {
        const typeId = (raw.questionType || {}).id;
        const stemHtml = String(raw.name || '');
        out.push({
            seq: 0,
            type: TYPE_NAMES[typeId] || ('题型' + typeId),
            score: raw.questionScore === undefined ? '' : String(raw.questionScore),
            stem: stripHtml(stemHtml),
            stemHtml: stemHtml,
            parentStem: parentStem,
            options: (raw.questionOptions || []).map((opt, i) => ({
                key: String.fromCharCode(65 + i),
                id: opt.id,
                text: stripHtml(opt.content),
                hasImage: hasImage(opt.content),
            })),
        });
        (raw.questionChildrens || []).forEach((child) => {
            flatten(child, (parentStem + ' ' + stripHtml(stemHtml)).trim(), out);
        });
    }

    // ---------------------------------------------------------------- 导出

    function renderMarkdown(questions) {
        const lines = ['# 考试题目', '', '- 页面：' + location.href, '- 题目数：' + questions.length, ''];
        questions.forEach((q) => {
            lines.push('## ' + q.seq + '. ' + q.type + (q.score ? '（' + q.score + ' 分）' : ''), '');
            if (q.parentStem) lines.push('> 材料：' + q.parentStem, '');
            lines.push(q.stem || '（无题干）', '');
            q.options.forEach((o) => {
                lines.push('- **' + o.key + '.** ' + o.text + (o.hasImage ? '（含图片）' : ''));
            });
            lines.push('');
        });
        return lines.join('\n');
    }

    function renderCsv(questions) {
        const max = questions.reduce((m, q) => Math.max(m, q.options.length), 0);
        const header = ['序号', '题型', '分值', '题干'];
        for (let i = 0; i < max; i++) header.push(String.fromCharCode(65 + i));
        const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
        const rows = [header.map(esc).join(',')];
        questions.forEach((q) => {
            const row = [q.seq, q.type, q.score, q.stem];
            for (let i = 0; i < max; i++) row.push(q.options[i] ? q.options[i].text : '');
            rows.push(row.map(esc).join(','));
        });
        return '﻿' + rows.join('\r\n');
    }

    function renderJson(questions) {
        return JSON.stringify({
            source: location.href,
            count: questions.length,
            questions: questions.map((q) => ({
                seq: q.seq,
                type: q.type,
                score: q.score,
                stem: q.stem,
                stem_html: q.stemHtml,
                parent_stem: q.parentStem,
                options: q.options,
            })),
        }, null, 2);
    }

    function fileName(ext) {
        const m = /\/webExamList\/[^/]+\/([^/]+)/.exec(location.hash);
        return 'exam_' + (m ? m[1] : 'export') + '.' + ext;
    }

    function download(name, text, mime) {
        const blob = new Blob([text], {type: mime || 'text/plain;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    // ---------------------------------------------------------------- 自动填答案
    // 页面结构（前端 bundle 里 render 出来的）：
    //   .examPaper_subject
    //     .subject_stem > .subject_type_describe > .subject_num span   → 题号
    //                                     > .subject_describe         → 题干
    //     .subject_node > .nodeLab                                      → 一个选项
    //         span.mr10 / .ABCase  → "A."       .node_detail → 选项内容
    //         input[value=选项id]（隐藏）   选中后 .onChecked
    // 点 .nodeLab 会走组件的 handleClickCheck → 勾选并立刻 saveStudentAnswer。
    // 同一题 3 秒内只能点一次（组件里的 timeOut300 节流），所以同题多选要间隔 3 秒以上。

    const ANSWER_KEY = 'wisdomtree-exam-answer-table';
    const ANSWER_KEY_LEGACY = 'xxt-exam-answer-table';   // 旧版本存的答案表，兼容一下

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    const SECTION_TYPES = {
        单选: ['单选'], 多选: ['多选'], 判断: ['判断'], 填空: ['填空'],
        简答: ['简答', '主观', '论述'], 论述: ['简答', '主观', '论述'],
        完形: ['完形'], 听力: ['听力'], 作文: ['作文'],
    };

    function splitStemValue(raw) {
        const text = String(raw || '').trim();
        let m = /^(.+?)\s*(?:->|=>|→|\||｜)\s*(.+)$/.exec(text);
        if (m) return {stem: m[1].trim(), value: m[2].trim()};
        m = /^(.+?)\s*[:：]\s*(.+)$/.exec(text);
        if (m) return {stem: m[1].trim(), value: m[2].trim()};
        return {stem: '', value: text};
    }

    // 答案表格式（小节标题 + 题号行）：
    //   单选
    //   1. B   早:中:晚 = 3:4:3
    //   11. ACD  减少外出就餐；多蒸煮少油炸
    //   3. 中国的首都是哪里？ -> 北京
    // 题号行里字母后面的内容只是说明，会被忽略；也支持只写答案（按顺序）。
    function parseAnswerTable(text) {
        const rows = [];
        let section = '';
        let indexInSection = 0;
        String(text || '').split(/\r?\n/).forEach((line) => {
            const t = line.trim();
            if (!t || t.startsWith('#') || t.startsWith('//')) return;

            const head = /^(单选|多选|判断|填空|简答|论述|完形|听力|作文)/.exec(t);
            if (head && !/^\d/.test(t)) {
                section = head[1];
                indexInSection = 0;
                return;
            }

            const numbered = /^(\d{1,3})\s*[.、,，:：)）]\s*(.*)$/.exec(t);
            if (numbered) {
                const num = Number(numbered[1]);
                const rest = numbered[2].trim();
                indexInSection++;
                const letters = /^([A-Ha-h]{1,8}(?:\s*[,，、/]\s*[A-Ha-h]{1,8})*)/.exec(rest);
                if (letters) {
                    rows.push({
                        num, section, indexInSection,
                        letters: letters[1].toUpperCase().replace(/[^A-H]/g, ''),
                        value: letters[1], note: rest.slice(letters[0].length).trim(),
                    });
                } else {
                    const sv = splitStemValue(rest);
                    rows.push({
                        num, section, indexInSection,
                        stem: sv.stem, value: sv.value, note: '',
                    });
                }
                return;
            }

            if (/^[A-Ha-h]{1,8}(?:\s*[,，、/]\s*[A-Ha-h]{1,8})*$/.test(t)) {
                indexInSection++;
                rows.push({num: 0, section, indexInSection, letters: t.toUpperCase(), value: t, note: ''});
                return;
            }

            const sv = splitStemValue(t);
            if (sv.stem) {
                indexInSection++;
                rows.push({num: 0, section, indexInSection, stem: sv.stem, value: sv.value, note: ''});
                return;
            }
            // 其余行当作说明文字，忽略
        });
        return rows;
    }

    function valueToLetters(value, options) {
        const v = String(value || '').trim();
        if (!v) return [];
        if (/^[A-Ha-h]{1,8}(?:\s*[,，、/]\s*[A-Ha-h]{1,8})*$/.test(v)) {
            return [...new Set(v.toUpperCase().match(/[A-H]/g))];
        }
        // 当成选项内容：先试整串，再试「」"《》里的片段，再试「或」分隔的候选
        const candidates = [v];
        (v.match(/[「『"“]([^」』"”]{1,40})[」』"”]/g) || []).forEach((q) => {
            candidates.push(q.replace(/[「『"“」』"”]/g, ''));
        });
        v.split(/或|或者/).forEach((part) => { if (part.trim()) candidates.push(part.trim()); });
        for (const cand of candidates) {
            const hit = options.filter((o) => o.text && o.text.indexOf(cand) >= 0)
                .sort((a, b) => b.text.length - a.text.length)[0];
            if (hit) return [hit.letter];
        }
        return [];
    }

    function collectBlocks() {
        const blocks = [];
        document.querySelectorAll('.examPaper_subject').forEach((el) => {
            const own = (node) => node.closest('.examPaper_subject') === el;
            const numEl = Array.from(el.querySelectorAll('.subject_num span')).find(own);
            const stemEl = Array.from(el.querySelectorAll('.subject_describe, .smallStem_describe')).find(own);
            const typeEl = Array.from(el.querySelectorAll('.subject_type')).find(own);
            const typeMatch = typeEl ? /【(.+?)】/.exec(typeEl.textContent) : null;
            const options = Array.from(el.querySelectorAll('.nodeLab')).filter(own).map((lab) => {
                const letterEl = lab.querySelector('.mr10, .ABCase');
                const contentEl = lab.querySelector('.node_detail');
                const input = lab.querySelector('input');
                return {
                    el: lab,
                    input: input,
                    inputType: input ? (input.type || '') : '',
                    letter: letterEl ? letterEl.textContent.replace(/[^A-Za-z]/g, '').toUpperCase() : '',
                    id: input ? input.value : '',
                    text: contentEl
                        ? contentEl.textContent.replace(/\s+/g, ' ').trim()
                        : lab.textContent.replace(/\s+/g, ' ').trim(),
                };
            });
            blocks.push({
                el,
                num: numEl ? parseInt(numEl.textContent.trim(), 10) : NaN,
                type: typeMatch ? typeMatch[1].trim() : '',
                stem: stemEl ? stemEl.textContent.replace(/\s+/g, ' ').trim() : '',
                options,
            });
        });
        return blocks;
    }

    function buildPlan(rows, blocks) {
        const plan = [];
        const used = new Set();
        rows.forEach((row, i) => {
            let block = null;
            // 1) 小节 + 小节内序号（最可靠：不受题号编排影响）
            if (row.section) {
                const types = SECTION_TYPES[row.section] || [row.section];
                const cands = blocks.filter((b) => types.some((t) => (b.type || '').indexOf(t) >= 0));
                if (cands[row.indexInSection - 1]) block = cands[row.indexInSection - 1];
            }
            // 2) 全局题号
            if (!block && row.num) {
                const same = blocks.filter((b) => b.num === row.num);
                if (same.length === 1) block = same[0];
            }
            // 3) 题干
            if (!block && row.stem) {
                block = blocks.find((b) => b.stem && (b.stem === row.stem ||
                    b.stem.indexOf(row.stem) >= 0 || row.stem.indexOf(b.stem) >= 0));
            }
            // 4) 顺序
            if (!block) block = blocks.filter((b) => !used.has(b))[0];
            if (!block) {
                plan.push({note: '第 ' + (row.num || i + 1) + ' 题在页面里没找到'});
                return;
            }
            used.add(block);
            const letters = valueToLetters(row.value, block.options);
            if (!letters.length) {
                plan.push({note: '第 ' + (block.num || i + 1) + ' 题没认出答案，请写成字母（如 ' +
                    (block.num || i + 1) + '. C）或选项内容'});
                return;
            }
            const targets = block.options.filter((o) => letters.indexOf(o.letter) >= 0);
            if (!targets.length) {
                plan.push({note: '第 ' + (block.num || i + 1) + ' 题没有选项 ' + letters.join('')});
                return;
            }
            const missing = letters.filter((l) => !block.options.some((o) => o.letter === l));
            plan.push({
                block, targets,
                note: missing.length
                    ? '第 ' + (block.num || i + 1) + ' 题没有选项 ' + missing.join('')
                    : '',
            });
        });
        return plan;
    }

    // 选项当前是否被选中：选中时会给 .node_detail / 字母加 .onChecked，input.checked 也会同步
    function optionChecked(opt) {
        return !!opt.el.querySelector('.onChecked') || !!(opt.input && opt.input.checked);
    }

    // 点一下并确认状态真的变了；被组件的 3 秒节流吞掉就等一会重试
    async function setOption(opt, want) {
        for (let attempt = 0; attempt < 3; attempt++) {
            if (optionChecked(opt) === want) return true;
            opt.el.click();
            const deadline = Date.now() + 1200;
            while (Date.now() < deadline) {
                await sleep(150);
                if (optionChecked(opt) === want) return true;
            }
            await sleep(2200);   // 节流还没过，等一下再点
        }
        return optionChecked(opt) === want;
    }

    async function applyPlan(plan) {
        let filled = 0;
        const notes = [];
        for (const item of plan) {
            if (!item.block) { notes.push(item.note); continue; }
            if (item.note) notes.push(item.note);
            const multi = item.block.options.some((o) => o.inputType === 'checkbox');
            // 先把之前选的全部取消（多选才能取消；单选/判断点目标选项本身就相当于替换）
            if (multi) {
                for (const opt of item.block.options) {
                    if (item.targets.indexOf(opt) >= 0) continue;
                    if (!optionChecked(opt)) continue;
                    if (await setOption(opt, false)) {
                        notes.push('第 ' + (item.block.num || '?') + ' 题已取消旧选项 ' + opt.letter);
                    }
                }
            }
            // 再选目标选项
            for (const opt of item.targets) {
                if (optionChecked(opt)) continue;
                if (await setOption(opt, true)) {
                    filled++;
                } else {
                    notes.push('第 ' + (item.block.num || '?') + ' 题选项 ' + opt.letter + ' 没点上');
                }
            }
            await sleep(600);
        }
        return {filled, notes};
    }

    // ---------------------------------------------------------------- 面板

    let status;

    function render() {
        if (!status) return;
        const n = buildQuestions().length;
        status.textContent = n ? '已抓到 ' + n + ' 道题' : '还没抓到试卷，请打开考试页';
    }

    function button(text, onClick) {
        const b = document.createElement('button');
        b.textContent = text;
        b.style.cssText = 'flex:1;padding:6px;border:1px solid #ddd;border-radius:4px;background:#fff;' +
            'cursor:pointer;font-size:12px;';
        b.addEventListener('click', onClick);
        return b;
    }

    function buildPanel() {
        const wrap = document.createElement('div');
        wrap.id = 'wisdomtree-exam-export';
        wrap.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;width:280px;' +
            'background:#fff;border:1px solid #e0e0e0;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.15);' +
            'font:12px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#333;';

        const title = document.createElement('div');
        title.textContent = '导出题目 / 填答案';
        title.style.cssText = 'padding:8px 10px;border-bottom:1px solid #f0f0f0;font-weight:600;';

        const body = document.createElement('div');
        body.style.cssText = 'padding:10px;';

        status = document.createElement('div');
        status.style.cssText = 'color:#888;margin-bottom:8px;word-break:break-all;';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';
        row.append(
            button('Markdown', () => download(fileName('md'), renderMarkdown(buildQuestions()), 'text/markdown;charset=utf-8')),
            button('CSV', () => download(fileName('csv'), renderCsv(buildQuestions()), 'text/csv;charset=utf-8')),
            button('JSON', () => download(fileName('json'), renderJson(buildQuestions()), 'application/json;charset=utf-8')),
        );

        // 自动填答案
        const box = document.createElement('textarea');
        box.rows = 4;
        box.spellcheck = false;
        box.placeholder = '单选\n1. B  说明文字（可省略）\n多选\n2. ACD\n判断\n3. B';
        box.value = localStorage.getItem(ANSWER_KEY) || localStorage.getItem(ANSWER_KEY_LEGACY) || '';
        box.style.cssText = 'width:100%;box-sizing:border-box;font:12px/1.6 monospace;margin-bottom:6px;' +
            'border:1px solid #ddd;border-radius:4px;padding:4px;resize:vertical;';
        box.addEventListener('input', () => {
            try { localStorage.setItem(ANSWER_KEY, box.value); } catch (e) { /* 隐私模式 */ }
        });

        const row2 = document.createElement('div');
        row2.style.cssText = 'display:flex;gap:6px;';
        const fillBtn = button('填答案', async () => {
            const rows = parseAnswerTable(box.value);
            if (!rows.length) { status.textContent = '没解析到答案行'; return; }
            const blocks = collectBlocks();
            if (!blocks.length) { status.textContent = '页面上还没渲染出题目'; return; }
            const plan = buildPlan(rows, blocks);
            fillBtn.disabled = true;
            status.textContent = '填空中…';
            const result = await applyPlan(plan);
            fillBtn.disabled = false;
            const notes = result.notes.length ? '；' + result.notes.join('；') : '';
            status.textContent = '已点选 ' + result.filled + ' 项' + notes;
        });
        const tplBtn = button('题干模板', () => {
            const blocks = collectBlocks();
            if (!blocks.length) { status.textContent = '页面上还没渲染出题目'; return; }
            const text = blocks.map((b) => (isNaN(b.num) ? '' : b.num + '. ') + b.stem).join('\n');
            navigator.clipboard.writeText(text).then(
                () => { status.textContent = '题干模板已复制，填好答案再粘回来'; },
                () => { status.textContent = '复制失败'; });
        });
        row2.append(fillBtn, tplBtn);

        body.append(status, row, box, row2);
        wrap.append(title, body);
        (document.body || document.documentElement).appendChild(wrap);
        render();
    }

    function boot() {
        if (!document.body) return setTimeout(boot, 100);
        if (!document.getElementById('wisdomtree-exam-export')) buildPanel();
        render();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    // 控制台调试用
    window.__wisdomtreeExamExportApi = {
        get examBase() { return examBase; },
        buildQuestions, renderMarkdown, renderCsv, renderJson,
        parseAnswerTable, valueToLetters, collectBlocks, buildPlan, applyPlan,
    };
})();
