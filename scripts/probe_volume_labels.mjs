#!/usr/bin/env node
/**
 * 分卷文案一致性回归（2026-11-02）。
 *
 * 故障背景：`volume_outlines.title` 在卷没被改过名时**本身就是「第N卷」**，
 * 于是各处手拼的结果有三种：
 *   · `'第' + n + '卷' + ' ' + title` ⇒ 「第1卷 第1卷」（重复）
 *   · 只渲染 `title`              ⇒ 改过名的卷变成「黑风淫薮」，卷号丢了
 *   · 只渲染 `'第' + n + '卷'`     ⇒ 卷标题丢了
 * 现在全站统一走 `SC.volumeLabel`（common.js）：`第N卷 卷标题`，
 * 标题停在默认值时退回故事弧线名（arc_name）。
 *
 * 本探针做的事：把**工作区里改过的静态页**（HTML + JS）通过 CDP `Fetch.fulfillRequest`
 * 换进去（1888 上跑的是旧 jar，磁盘改动不重启看不到），然后在真实项目数据上逐页抓卷头文案：
 *   P1 每页都能渲染出卷头（改动没把 Alpine 表达式写坏）
 *   P2 卷头不带重复卷号（「第1卷 第1卷」）
 *   P3 卷头以「第N卷」开头（卷号没丢）
 *   P4 卷头文案与 SC.volumeLabel 的口径逐字一致（含弧线名兜底）
 *   P5 运行期无 JS 异常
 *
 * 用法：
 *   node scripts/probe_volume_labels.mjs
 * 环境变量：
 *   VL_BASE       默认 http://localhost:1888
 *   VL_PID_DEFAULT 默认卷标题的项目（title 还是「第N卷」、靠弧线名兜底）默认 35
 *   VL_PID_CUSTOM  自定义卷标题的项目 默认 34
 *   STORY_BROWSER_PATH
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.VL_BASE || 'http://localhost:1888';
const PID_DEFAULT = Number(process.env.VL_PID_DEFAULT || 35);
const PID_CUSTOM = Number(process.env.VL_PID_CUSTOM || 34);
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9391;
const STATIC_DIR = path.resolve(
    path.dirname(new URL(import.meta.url).pathname), '..', 'src/main/resources/static');

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};
/**
 * 跳过项：依赖「新加的接口字段」的校验，在服务没重启（跑的还是旧 jar）时无法验证。
 * 这里明确标 SKIP 并给出重启提示，而不是让它伪装成 FAIL —— 否则真回归和「没重启」混在一起。
 */
const skip = (name, extra = '') => {
    results.push({ name, ok: true, skipped: true, extra });
    console.log(`SKIP  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

/* ---------------- 文案口径的测试预言（与 common.js 保持同一规则） ---------------- */
const SEP = /^[\s:：·・\-—－|｜]+/;
function oracleLabel(vol) {
    const n = parseInt(vol.volumeNumber, 10);
    const base = n > 0 ? '第' + n + '卷' : '';
    for (const raw of [vol.title, vol.volumeTitle, vol.arcName]) {
        let s = (raw === null || raw === undefined) ? '' : String(raw).trim();
        if (!s) continue;
        s = s.replace(/^第\s*\d+\s*卷/, '').replace(SEP, '').replace(SEP, '').trim();
        if (s) return base ? base + ' ' + s : s;
    }
    return base;
}

/* ---------------- 路由 → 本地页面文件（对应 StaticPageController） ---------------- */
const ROUTES = [
    [/^\/projects\/\d+\/workflow\/(world-building|characters|outline|chapters|polishing|proofreading)$/,
        (m) => `pages/workflow/${m[1]}.html`],
    [/^\/projects\/\d+\/volumes\/manage$/, () => 'pages/volumes.html'],
    [/^\/projects\/\d+\/read$/, () => 'pages/reader.html'],
    [/^\/projects\/\d+\/expansion$/, () => 'pages/expansion.html'],
    [/^\/projects\/\d+\/inspect$/, () => 'pages/inspect.html'],
    [/^\/projects\/\d+\/inspect\/chapters\/\d+$/, () => 'pages/inspect-chapter.html'],
    [/^\/projects\/\d+\/side-stories$/, () => 'pages/side-story-list.html'],
    [/^\/projects\/\d+\/side-stories\/\d+$/, () => 'pages/side-story.html'],
    [/^\/tts-export$/, () => 'pages/tts-export.html'],
    [/^\/prompts\/explore$/, () => 'pages/prompt-explore.html'],
    [/^\/projects$/, () => 'pages/dashboard.html'],
];

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8' };

function localFileFor(urlStr, resourceType) {
    let p;
    try { p = new URL(urlStr).pathname; } catch (e) { return null; }
    if (p.startsWith('/js/') || p.startsWith('/pages/') || p.startsWith('/css/')) {
        const f = path.join(STATIC_DIR, p);
        return fs.existsSync(f) ? f : null;
    }
    if (resourceType === 'Document') {
        for (const [re, map] of ROUTES) {
            const m = p.match(re);
            if (m) {
                const f = path.join(STATIC_DIR, map(m));
                return fs.existsSync(f) ? f : null;
            }
        }
    }
    return null;
}

/* ---------------- CDP 脚手架 ---------------- */
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vol-label-probe-'));
const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ws, msgId = 0;
const pending = new Map();
const runtimeErrors = [];
const servedFromDisk = new Set();

function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
    });
}

async function evalJs(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
        throw new Error('页面 JS 异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
}

async function waitFor(fn, timeout = 20000, step = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
        if (await fn()) return true;
        await sleep(step);
    }
    return false;
}

/** 拦截请求：命中本地文件的用磁盘内容替换，其余放行到真实服务 */
async function handlePaused(p) {
    const file = localFileFor(p.request.url, p.resourceType);
    if (!file) {
        await send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
        return;
    }
    servedFromDisk.add(p.request.url);
    const body = fs.readFileSync(file).toString('base64');
    await send('Fetch.fulfillRequest', {
        requestId: p.requestId,
        responseCode: 200,
        responseHeaders: [
            { name: 'Content-Type', value: MIME[path.extname(file)] || 'application/octet-stream' },
            { name: 'Cache-Control', value: 'no-store' },
        ],
        body,
    }).catch(() => {});
}

function connect() {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const tick = async () => {
            try {
                const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
                const page = list.find(t => t.type === 'page');
                if (!page) throw new Error('no page');
                ws = new WebSocket(page.webSocketDebuggerUrl);
                ws.onmessage = (ev) => {
                    const msg = JSON.parse(ev.data);
                    if (msg.id && pending.has(msg.id)) {
                        const { res, rej } = pending.get(msg.id);
                        pending.delete(msg.id);
                        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
                    } else if (msg.method === 'Fetch.requestPaused') {
                        handlePaused(msg.params);
                    } else if (msg.method === 'Runtime.exceptionThrown') {
                        runtimeErrors.push(msg.params.exceptionDetails?.exception?.description
                            || msg.params.exceptionDetails?.text || 'unknown');
                    }
                };
                ws.onopen = async () => {
                    await send('Runtime.enable');
                    await send('Page.enable');
                    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
                    resolve();
                };
            } catch (e) {
                if (Date.now() - t0 > 20000) return reject(e);
                setTimeout(tick, 200);
            }
        };
        tick();
    });
}

let navSeq = 0;
async function goto(urlPath) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE + urlPath + '?_probe=' + (++navSeq) });
}

/** 等页面把数据铺完：优先看 Alpine 的 booting，其次等目标元素出现 */
async function waitReady(selector) {
    return waitFor(async () => {
        try {
            return await evalJs(`(() => {
                const el = document.querySelector(${JSON.stringify(selector)});
                if (!el) return false;
                const host = document.querySelector('[x-data]');
                const d = window.Alpine && host ? Alpine.$data(host) : null;
                // booting 恒为 true（没有这个字段）时，只要元素出来就算就绪
                return d && d.booting === true ? false : true;
            })()`);
        } catch (e) { return false; }
    }, 25000);
}

const texts = (selector) => `(() => Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
    .map(el => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim())
    .filter(Boolean))()`;

/** 卷头区域的截图（内部核对用，不进仓库产物） */
const SHOT_DIR = '/tmp/vol-label-shots';
async function shotElement(selector, name, maxHeight = 620) {
    try {
        const box = await evalJs(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return null;
            el.scrollIntoView({ block: 'start' });
            const r = el.getBoundingClientRect();
            return { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(r.width, 1200),
                     h: Math.min(r.height, ${maxHeight}) };
        })()`);
        if (!box || box.h < 10) return false;
        const r = await send('Page.captureScreenshot', {
            format: 'png', clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 },
        });
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        fs.writeFileSync(path.join(SHOT_DIR, name + '.png'), Buffer.from(r.data, 'base64'));
        return true;
    } catch (e) { return false; }
}

/** 卷头一条都没渲染出来时的诊断：页面在哪个状态、正文开头是什么 */const diagnose = async (selector) => {
    try {
        return await evalJs(`(() => {
            const host = document.querySelector('[x-data]');
            const d = window.Alpine && host ? Alpine.$data(host) : null;
            const count = (k) => (d && Array.isArray(d[k]) ? d[k].length : -1);
            return {
                sel: ${JSON.stringify(selector)},
                hit: document.querySelectorAll(${JSON.stringify(selector)}).length,
                booting: d ? d.booting : 'no-alpine',
                groupedVolumes: count('groupedVolumes'),
                volumeGroups: count('volumeGroups'),
                body: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 120),
            };
        })()`);
    } catch (e) {
        return { err: String(e.message || e).slice(0, 120) };
    }
};

/* ---------------- 逐页校验 ---------------- */
const PAGES = [
    { name: '大纲页', path: (pid) => `/projects/${pid}/workflow/outline`, sel: '#outlineAccordion .accordion-button' },
    { name: '分章写作页', path: (pid) => `/projects/${pid}/workflow/chapters`, sel: '.accordion-button' },
    { name: '润色页', path: (pid) => `/projects/${pid}/workflow/polishing`, sel: '.accordion-button' },
    { name: '校对页', path: (pid) => `/projects/${pid}/workflow/proofreading`, sel: '.accordion-button' },
    { name: '分卷管理页', path: (pid) => `/projects/${pid}/volumes/manage`, sel: '.vol-card .card-header', shot: 'volumes' },
    // 这三个页面的卷标题来自本次新增/补充的接口字段，旧 jar 上还拿不到 → 需要重启才能验证
    { name: '全文阅读页', path: (pid) => `/projects/${pid}/read`, sel: '.toc-volume-header', needsArc: true },
    // 扩写页只列「有章节的卷」（groupedVolumes 里 0 章的卷整组丢掉），
    // 写作刚开始时只有第 1 卷有内容 ⇒ 不能要求每卷的文案都出现，改为反向校验口径
    { name: '扩写页', path: (pid) => `/projects/${pid}/expansion`, sel: '.volume-group .fw-bold', partial: true },
    { name: '透视页', path: (pid) => `/projects/${pid}/inspect`, sel: '#volumeArcsCollapse .fw-semibold', needsArc: true },
    { name: '番外列表页', path: (pid) => `/projects/${pid}/side-stories`, sel: 'select option' },
];

async function probeProject(pid, vols, tag, arcReady) {
    console.log(`\n—— 项目 P${pid}（${tag}）：${vols.length} 卷 ——`);
    for (const page of PAGES) {
        const before = runtimeErrors.length;
        try {
            await goto(page.path(pid));
            const ok = await waitReady(page.sel);
            const list = ok ? await evalJs(texts(page.sel)) : [];
            // 只保留真正像卷头的行（下拉框里还有「不关联」「-- 选择 --」等选项）
            const labels = list.filter(t => /第\s*\d+\s*卷/.test(t) && t.length <= 120);

            if (!labels.length) {
                /* 一条都没有：分两种情况
                   · 这个项目在这一页确实没有可展示的章节（扩写页会把 0 章的卷整组丢掉）⇒ SKIP
                   · 其余情况就是渲染坏了 ⇒ FAIL，并带上诊断 */
                const diag = await diagnose(page.sel);
                if (diag && diag.groupedVolumes === 0) {
                    skip(`${page.name} 渲染出卷头`, '该项目在这一页没有可展示的章节，卷头本就不渲染');
                    skip(`${page.name} 无重复卷号`, '同上');
                    skip(`${page.name} 卷号没丢`, '同上');
                    skip(`${page.name} 文案与统一口径一致`, '同上');
                    check(`${page.name} 无 JS 异常`, runtimeErrors.length === before,
                        runtimeErrors.slice(before).slice(0, 1).join(' | ') || '');
                    continue;
                }
                check(`${page.name} 渲染出卷头`, false, '诊断: ' + JSON.stringify(diag));
            } else {
                check(`${page.name} 渲染出卷头`, true, `${labels.length} 条`);
                if (page.shot) await shotElement(page.sel, `P${pid}-${page.shot}`);
            }

            const dupes = labels.filter(t => /第\s*(\d+)\s*卷\s*(?:[^\d]{0,4})?第\s*\1\s*卷/.test(t));
            check(`${page.name} 无重复卷号`, dupes.length === 0,
                dupes.slice(0, 2).join(' | ') || '');

            const noNum = labels.filter(t => !/^第\s*\d+\s*卷/.test(t));
            check(`${page.name} 卷号没丢`, noNum.length === 0, noNum.slice(0, 2).join(' | ') || '');

            // 与口径逐字比对：拿每卷的期望文案去页面上找
            if (page.needsArc && !arcReady) {
                skip(`${page.name} 文案与统一口径一致`, '接口还没下发 arcName（需 mvn package 后重启服务再跑）');
            } else {
                const expect = vols.map(oracleLabel);
                if (page.partial) {
                    // 只校验「渲染出来的每一条都对」：本页可以少显示（0 章的卷不渲染），但不许显示错
                    const wrong = labels.filter(t => !expect.some(e => t.indexOf(e) === 0));
                    check(`${page.name} 文案与统一口径一致`, wrong.length === 0,
                        wrong.length ? '不符: ' + wrong.slice(0, 2).join(' / ') : `如「${labels[0]}」`);
                } else {
                    const missing = expect.filter(e => !labels.some(t => t.indexOf(e) === 0));
                    check(`${page.name} 文案与统一口径一致`, missing.length === 0,
                        missing.length ? '缺: ' + missing.slice(0, 2).join(' / ') : `如「${labels[0]}」`);
                }
            }

            check(`${page.name} 无 JS 异常`, runtimeErrors.length === before,
                runtimeErrors.slice(before).slice(0, 1).join(' | ') || '');
        } catch (e) {
            check(`${page.name} 探测异常`, false, String(e.message || e).slice(0, 160));
        }
    }
}

/* ==================== 主流程 ==================== */
(async () => {
    let exitCode = 0;
    try {
        const volsDefault = await (await fetch(`${BASE}/projects/${PID_DEFAULT}/volumes`)).json();
        const volsCustom = await (await fetch(`${BASE}/projects/${PID_CUSTOM}/volumes`)).json();
        // 本次给阅读页 / 透视页补了 arcName 字段：没重启服务的话接口里还没有它
        const readData = await (await fetch(`${BASE}/api/projects/${PID_DEFAULT}/read-data`)).json();
        const arcReady = Array.isArray(readData.volumes)
            && readData.volumes.some(v => Object.prototype.hasOwnProperty.call(v, 'arcName'));
        if (!arcReady) {
            console.log('提示：接口尚未下发 arcName（服务还是旧 jar），依赖它的页面本轮记 SKIP。');
        }

        await connect();

        await probeProject(PID_DEFAULT, volsDefault, '卷标题还是默认的「第N卷」，靠弧线名兜底', arcReady);
        await probeProject(PID_CUSTOM, volsCustom, '卷标题是自定义的', arcReady);

        // 拦截是否真的生效 —— 否则测的还是 jar 里的旧页面
        check('磁盘上的改动确实被换进页面', servedFromDisk.size >= 5,
            Array.from(servedFromDisk).slice(0, 3).join(' , '));

        const failed = results.filter(r => !r.ok);
        const skipped = results.filter(r => r.skipped);
        console.log(`\n${results.length - failed.length - skipped.length}/${results.length - skipped.length} 通过`
            + (skipped.length ? `，${skipped.length} 项跳过` : ''));
        if (failed.length) {
            exitCode = 1;
            console.log('失败项：\n' + failed.map(f => ' - ' + f.name + (f.extra ? ' [' + f.extra + ']' : '')).join('\n'));
        }
        if (skipped.length) {
            console.log('跳过项（重启服务后可验）：\n'
                + skipped.map(f => ' - ' + f.name + (f.extra ? ' [' + f.extra + ']' : '')).join('\n'));
        }
    } catch (e) {
        console.error('探针崩溃：', e);
        exitCode = 1;
    } finally {
        try { ws && ws.close(); } catch (e) { /* ignore */ }
        chrome.kill('SIGKILL');
        // Chrome 还在写缓存目录，删不掉是常态 —— 失败不影响结论
        try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* ignore */ }
        process.exit(exitCode);
    }
})();
