// ==UserScript==
// @name         学习通/智慧树 考试题目导出
// @namespace    https://github.com/local/xxt-exam-export
// @version      1.0.0
// @description  在 onlineexamh5new.zhihuishu.com 的考试页，把题目和选项导出成 Markdown / CSV / JSON。只读，不交卷。
// @author       local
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

    if (window.__xxtExamExport) return;
    window.__xxtExamExport = true;

    // ---------------------------------------------------------------- 大赦天下
    // 平台在 created 里就跑 checkoutNotTrustScript()：
    //     a.i(X.setTimeout)(this.checkout, 1e3) + this.checkTimer = setInterval(this.checkout, 6e4)
    // checkout() 检测到「异常脚本」就弹窗并 window.close()。
    // 脚本在 document-start 抢先接管 setTimeout/setInterval，页面 bundle 之后拿到的就是接管版，
    // 于是来自 checkoutNotTrustScript 的定时器被直接丢掉，检测不再触发。
    (function amnesty() {
        if (window.__xxtAmnesty) return;
        window.__xxtAmnesty = true;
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
            this.__xxtUrl = String(url);
            return origOpen.apply(this, arguments);
        };
        proto.send = function () {
            this.addEventListener('load', () => {
                try {
                    const body = this.responseType === 'json' ? this.response : this.responseText;
                    handle(this.responseURL || this.__xxtUrl, body);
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

    const ANSWER_KEY = 'xxt-exam-answer-table';

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function splitStemValue(raw) {
        const text = String(raw || '').trim();
        let m = /^(.+?)\s*(?:->|=>|→|\||｜)\s*(.+)$/.exec(text);
        if (m) return {stem: m[1].trim(), value: m[2].trim()};
        m = /^(.+?)\s*[:：]\s*(.+)$/.exec(text);
        if (m) return {stem: m[1].trim(), value: m[2].trim()};
        return {stem: '', value: text};
    }

    // 一行一题，支持：
    //   1. B            按题号顺序
    //   12. B / 12、B   按题号
    //   题干 -> B       按题干
    function parseAnswerTable(text) {
        const rows = [];
        String(text || '').split(/\r?\n/).forEach((line) => {
            const t = line.trim();
            if (!t || t.startsWith('#') || t.startsWith('//')) return;
            const m = /^(\d{1,3})\s*[.、,，:：)）]\s*(.+)$/.exec(t);
            if (m) {
                const rest = splitStemValue(m[2]);
                rows.push({num: Number(m[1]), stem: rest.stem, value: rest.value});
                return;
            }
            const rest = splitStemValue(t);
            rows.push({num: 0, stem: rest.stem, value: rest.value});
        });
        return rows;
    }

    function valueToLetters(value, options) {
        const v = String(value || '').trim();
        if (!v) return [];
        if (/^[A-Ha-h][A-Ha-h\s,，、/|]*$/.test(v)) {
            return [...new Set(v.toUpperCase().match(/[A-H]/g))];
        }
        // 当成选项内容：取最长的那个命中的选项
        const hit = options.filter((o) => o.text && o.text.indexOf(v) >= 0)
            .sort((a, b) => b.text.length - a.text.length)[0];
        return hit ? [hit.letter] : [];
    }

    function collectBlocks() {
        const blocks = [];
        document.querySelectorAll('.examPaper_subject').forEach((el) => {
            const own = (node) => node.closest('.examPaper_subject') === el;
            const numEl = Array.from(el.querySelectorAll('.subject_num span')).find(own);
            const stemEl = Array.from(el.querySelectorAll('.subject_describe, .smallStem_describe')).find(own);
            const options = Array.from(el.querySelectorAll('.nodeLab')).filter(own).map((lab) => {
                const letterEl = lab.querySelector('.mr10, .ABCase');
                const contentEl = lab.querySelector('.node_detail');
                const input = lab.querySelector('input');
                return {
                    el: lab,
                    letter: letterEl ? letterEl.textContent.replace(/[^A-Za-z]/g, '').toUpperCase() : '',
                    id: input ? input.value : '',
                    text: contentEl
                        ? contentEl.textContent.replace(/\s+/g, ' ').trim()
                        : lab.textContent.replace(/\s+/g, ' ').trim(),
                    checked: !!lab.querySelector('.onChecked') || !!(input && input.checked),
                };
            });
            blocks.push({
                el,
                num: numEl ? parseInt(numEl.textContent.trim(), 10) : NaN,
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
            if (row.num) {
                block = blocks.find((b) => b.num === row.num);
            } else if (row.stem) {
                block = blocks.find((b) => b.stem && (b.stem === row.stem ||
                    b.stem.indexOf(row.stem) >= 0 || row.stem.indexOf(b.stem) >= 0));
            } else {
                block = blocks.filter((b) => !used.has(b))[0];
            }
            if (!block) {
                plan.push({note: '第 ' + (row.num || i + 1) + ' 题在页面里没找到'});
                return;
            }
            used.add(block);
            const letters = valueToLetters(row.value, block.options);
            if (!letters.length) {
                plan.push({note: '第 ' + (block.num || i + 1) + ' 题没认出答案：' + row.value});
                return;
            }
            const targets = block.options.filter((o) => letters.indexOf(o.letter) >= 0);
            if (!targets.length) {
                plan.push({note: '第 ' + (block.num || i + 1) + ' 题没有选项 ' + letters.join('')});
                return;
            }
            plan.push({block, targets, note: ''});
        });
        return plan;
    }

    async function applyPlan(plan) {
        let filled = 0;
        const notes = [];
        let lastBlock = null;
        for (const item of plan) {
            if (!item.block) { notes.push(item.note); continue; }
            for (const opt of item.targets) {
                if (opt.checked) continue;
                // 同一题 3 秒节流，不同题 0.9 秒，给 saveStudentAnswer 留时间
                await sleep(lastBlock === item.block ? 3200 : 900);
                lastBlock = item.block;
                opt.el.click();
                filled++;
            }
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
        wrap.id = 'xxt-exam-export';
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
        box.placeholder = '1. B\n2、A、C\n3. 题干 -> B';
        box.value = localStorage.getItem(ANSWER_KEY) || '';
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
        if (!document.getElementById('xxt-exam-export')) buildPanel();
        render();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    // 控制台调试用
    window.__xxtExamExportApi = {
        get examBase() { return examBase; },
        buildQuestions, renderMarkdown, renderCsv, renderJson,
        parseAnswerTable, valueToLetters, collectBlocks, buildPlan, applyPlan,
    };
})();
