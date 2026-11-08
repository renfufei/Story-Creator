#!/usr/bin/env node
/**
 * 工作流页卷头「章节范围」+ 创作指导折叠 回归（2026-11-02）。
 *
 * 两个故障：
 *   1. 卷头范围随写作进度缩水。第 1 卷计划 30 章，刚写到第 4 章就显示「(第1-4章)」。
 *      根因：`volume_outlines.chapter_start/end` 会被 `VolumeService.refreshRanges()`
 *      按「已写正文」重算，前端又直接拿它显示。修法：后端 `/projects/{id}/volumes`
 *      额外下发 `plannedStart/plannedEnd/plannedCount`（来自 chapter_outlines），
 *      前端 `volumeRange(vol)` 取「计划 ∪ 实际」。
 *   2. 创作指导区块太长、没有折叠。现在标题旁有「▸/▾ 创作指导 展开|折叠」按钮，
 *      状态记在 localStorage（wfGuidanceCollapsed），点【配置】会自动展开。
 *
 * 探针把磁盘上的静态页 / JS 通过 CDP Fetch 换进页面，接口走真实服务：
 *   W1 各工作流页卷头范围 = 计划区间（(第1-30章) 而不是 (第1-4章)）
 *   W2 卷头徽标分母 = 计划章数（n/30 而不是 n/4）
 *   W3 卷号 + 卷标题仍在（避免回归上一个改动）
 *   G1 默认展开；G2 点一下收起；G3 再点展开；G4 跨页保持；G5 折叠时点【配置】自动展开
 *   P1 无 JS 异常
 *
 * 用法：
 *   node scripts/probe_workflow_vol_range_guidance.mjs
 * 环境变量：
 *   WL_BASE   默认 http://localhost:1888（起临时实例验新接口时指向那个端口）
 *   WL_PID    默认 35（有 4 章正文 + 30 章大纲的项目）
 *   STORY_BROWSER_PATH
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.WL_BASE || 'http://localhost:1888';
const PID = Number(process.env.WL_PID || 35);
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9392;
const STATIC_DIR = path.resolve(
    path.dirname(new URL(import.meta.url).pathname), '..', 'src/main/resources/static');

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

const ROUTES = [
    [/^\/projects\/\d+\/workflow\/(world-building|characters|outline|chapters|polishing|proofreading)$/,
        (m) => `pages/workflow/${m[1]}.html`],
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

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-vol-probe-'));
const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ws, msgId = 0;
const pending = new Map();
const runtimeErrors = [];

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

async function handlePaused(p) {
    const file = localFileFor(p.request.url, p.resourceType);
    if (!file) {
        await send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
        return;
    }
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
    await send('Emulation.setDeviceMetricsOverride',
        { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE + urlPath + '?_probe=' + (++navSeq) });
}

async function waitReady() {
    return waitFor(async () => {
        try {
            return await evalJs(`(() => {
                const host = document.querySelector('[x-data]');
                const d = window.Alpine && host ? Alpine.$data(host) : null;
                return !!(d && d.booting === false);
            })()`);
        } catch (e) { return false; }
    }, 30000);
}

/** 卷头文案（只取带「(第x-y章)」的 accordion 标题，避开别的折叠块） */
const volumeHeads = () => evalJs(`(() => Array.from(document.querySelectorAll('.accordion-button'))
    .map(el => (el.innerText || '').replace(/\\s+/g, ' ').trim())
    .filter(t => /\\(第\\d+/.test(t)))()`);

/** 创作指导区块状态：按钮文案 / aria / 正文是否可见 */
const guidanceState = () => evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').indexOf('创作指导') >= 0);
    if (!btn) return null;
    const row = btn.parentElement;
    const body = row ? row.nextElementSibling : null;
    const caret = btn.querySelector('i.bi');
    return {
        btnText: (btn.innerText || '').replace(/\\s+/g, ' ').trim(),
        aria: btn.getAttribute('aria-expanded'),
        caret: caret ? caret.className : '',
        bodyDisplay: body ? getComputedStyle(body).display : 'missing',
        bodyVisible: !!(body && body.offsetParent !== null && getComputedStyle(body).display !== 'none'),
        editing: !!document.querySelector('textarea[placeholder*="创作指导"]')
            && document.querySelector('textarea[placeholder*="创作指导"]').offsetParent !== null,
    };
})()`);

const clickGuidanceBtn = () => evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').indexOf('创作指导') >= 0);
    if (!btn) return false;
    btn.click();
    return true;
})()`);

const clickConfigBtn = () => evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button'))
        .find(b => (b.innerText || '').trim() === '配置');
    if (!btn) return false;
    btn.click();
    return true;
})()`);

/* ---------------- 主流程 ---------------- */
try {
    await connect();

    /* ===== 1. 章节写作页：卷头范围 + 徽标 ===== */
    await goto(`/projects/${PID}/workflow/chapters`);
    await waitReady();
    await waitFor(async () => (await volumeHeads()).length > 0, 20000);
    let heads = await volumeHeads();
    console.log('  卷头样例:', heads.slice(0, 3));

    check('W1 第1卷范围显示计划区间（第1-30章，不是第1-4章）',
        heads[0] && heads[0].includes('(第1-30章)'), heads[0] || 'NO HEAD');
    check('W1 第2卷范围显示计划区间（第31-60章）',
        heads[1] && heads[1].includes('(第31-60章)'), heads[1] || 'NO HEAD');
    const badRange = heads.filter(t => /\(第1-4章\)/.test(t));
    check('W1 没有任何卷头退化成「(第1-4章)」', badRange.length === 0, badRange.join(' | '));
    check('W3 卷头仍带卷号 + 卷标题', heads[0] && /^第1卷\s+\S/.test(heads[0]), heads[0] || '');

    const badge = await evalJs(`(() => {
        const el = document.querySelector('#chapterVolAccordion .badge');
        if (!el) {
            const b = Array.from(document.querySelectorAll('.accordion-button .badge')).find(x => /已写/.test(x.innerText));
            return b ? b.innerText.trim() : '';
        }
        return el.innerText.trim();
    })()`);
    check('W2 徽标分母是计划章数（n/30 已写）', /^[0-9]+\/30 已写$/.test(badge), badge || 'EMPTY');

    /* ===== 2. 创作指导折叠 ===== */
    let g = await guidanceState();
    check('G1 默认展开：正文可见、按钮写「折叠」、caret 朝下',
        g && g.bodyVisible && g.btnText.includes('折叠') && g.caret.includes('bi-caret-down-fill'),
        g ? JSON.stringify({ btn: g.btnText, caret: g.caret, visible: g.bodyVisible }) : 'NO BTN');

    await clickGuidanceBtn();
    await sleep(250);
    g = await guidanceState();
    check('G2 点一下收起：正文隐藏、按钮写「展开」、caret 朝右、aria=false',
        g && !g.bodyVisible && g.btnText.includes('展开') && g.caret.includes('bi-caret-right-fill')
            && g.aria === 'false',
        g ? JSON.stringify({ btn: g.btnText, caret: g.caret, visible: g.bodyVisible, aria: g.aria }) : 'NO BTN');

    await clickGuidanceBtn();
    await sleep(250);
    g = await guidanceState();
    check('G3 再点一下展开：正文回来、按钮写「折叠」、aria=true',
        g && g.bodyVisible && g.btnText.includes('折叠') && g.aria === 'true',
        g ? JSON.stringify({ btn: g.btnText, visible: g.bodyVisible, aria: g.aria }) : 'NO BTN');

    // 折叠 → 换页，验证 localStorage 记住
    await clickGuidanceBtn();
    await sleep(200);
    await goto(`/projects/${PID}/workflow/outline`);
    await waitReady();
    await waitFor(async () => (await volumeHeads()).length > 0, 20000);
    g = await guidanceState();
    check('G4 折叠状态跨页保持（大纲页仍是收起）',
        g && !g.bodyVisible && g.btnText.includes('展开'),
        g ? JSON.stringify({ btn: g.btnText, visible: g.bodyVisible }) : 'NO BTN');

    // 折叠时点【配置】应自动展开并进入编辑态
    await clickConfigBtn();
    await sleep(350);
    g = await guidanceState();
    check('G5 收起时点【配置】自动展开并进入编辑态',
        g && g.bodyVisible && g.editing,
        g ? JSON.stringify({ visible: g.bodyVisible, editing: g.editing }) : 'NO BTN');

    // 收尾：恢复展开，别把探针状态留给下次
    await evalJs(`(() => { try { localStorage.setItem('wfGuidanceCollapsed','false'); } catch(e){} })()`);

    /* ===== 3. 其余工作流页的卷头范围 ===== */
    for (const step of ['polishing', 'proofreading', 'outline']) {
        await goto(`/projects/${PID}/workflow/${step}`);
        await waitReady();
        await waitFor(async () => (await volumeHeads()).length > 0, 25000);
        const h = await volumeHeads();
        check(`W1 ${step} 页卷头范围 = 计划区间`, h[0] && h[0].includes('(第1-30章)'), h[0] || 'NO HEAD');
    }

    check('P1 全流程无 JS 异常', runtimeErrors.length === 0,
        runtimeErrors.slice(0, 2).join(' | '));
} catch (e) {
    check('探针执行未抛异常', false, String(e && e.message || e));
} finally {
    try { await send('Fetch.disable'); } catch (e) {}
    try { chrome.kill(); } catch (e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {}
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} 通过` + (failed.length ? `，${failed.length} 项失败` : ''));
    process.exit(failed.length ? 1 : 0);
}
