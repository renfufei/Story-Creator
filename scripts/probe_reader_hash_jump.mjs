#!/usr/bin/env node
/**
 * 探针：阅读页 hash 直达（/projects/{id}/read#chapter-7）。
 *
 * 问题：正文是异步铺进来的。浏览器解析 HTML 时 #chapter-7 还不存在，
 * 原生 hash 跳转当场落空，页面停在页首 —— 加载越慢越明显。
 * 要求：页面打开后若没真正跳成，加载完成要自动滚到对应章节。
 *
 * 关键手法：拦截 /api/projects/{id}/read-data 并**人为延迟 1.2s**，
 * 稳定复现「原生跳转已发生、内容还没到」的时序，不靠碰运气。
 *
 * 覆盖：
 *   S1 慢加载 + #chapter-7  ⇒ 加载完成后第 7 章标题贴住视口顶部
 *   S2 快加载 + #chapter-7  ⇒ 同样到位（不因原生跳转成功就双重滚动）
 *   S3 无 hash              ⇒ 停在页首，不乱跳
 *   S4 #chapter-999（不存在）⇒ 不报错、不乱滚、重试有上限
 *   S5 跳完手动滚回顶部     ⇒ 8s 内不再被拉回去（只补一次）
 *   S6 零未捕获异常
 *
 * 1888 上跑的是 jar 里的旧页面 ⇒ 默认用 Fetch.fulfillRequest 把文档换成本地文件。
 * 想跑已打包的页面：PROBE_LOCAL=0。
 * 想跑反向对照（旧代码应当 S1/S2 失败）：READER_HTML=/tmp/reader.head.html EXPECT_JUMP=0
 * 想看「跳完到稳定」之间布局怎么变：HJ_DEBUG=1
 *
 * 用法：node scripts/probe_reader_hash_jump.mjs
 *      HJ_PID=1 HJ_CHAPTER=7 node scripts/probe_reader_hash_jump.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.READER_BASE || 'http://localhost:1888';
const PID = Number(process.env.HJ_PID || 1);
const CHAPTER = Number(process.env.HJ_CHAPTER || 7);
const LOCAL_HTML = process.env.READER_HTML
    || path.join(ROOT, 'src/main/resources/static/pages/reader.html');
const INTERCEPT = process.env.PROBE_LOCAL !== '0';
const EXPECT_JUMP = process.env.EXPECT_JUMP !== '0';   // 0 = 反向对照（预期跳不过去）
const SLOW_MS = Number(process.env.HJ_SLOW_MS || 1200);
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PROBE_CDP_PORT || 9396);

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-hash-jump-'));
const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, msgId = 0;
const pending = new Map();
const pageErrors = [];
const send = (method, params = {}) => {
    const id = ++msgId;
    return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
    });
};
async function evalJs(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
        throw new Error('页面 JS 异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
}
async function waitFor(expr, tries = 100, gap = 150) {
    for (let i = 0; i < tries; i++) {
        try { if (await evalJs(expr)) return true; } catch (e) { /* 导航中 */ }
        await sleep(gap);
    }
    return false;
}

const APP = `(document.body._x_dataStack && document.body._x_dataStack[0])`;
const READY = `!!(${APP} && ${APP}.booting === false && ${APP}.chapters && ${APP}.chapters.length)`;

/** 第 N 章标题的位置、当前滚动量、以及页面自报的「补跳过了」标记 */
const state = (no) => evalJs(`(() => {
    const a = ${APP};
    const el = document.getElementById('chapter-' + ${no});
    const TOC = '.toc-link';
    return {
        noApp: !a,
        booting: a ? a.booting : null,
        chapters: a ? a.chapters.length : 0,
        jumpDone: a ? !!a._hashJumpDone : null,
        scrollY: Math.round(window.scrollY),
        top: el ? Math.round(el.getBoundingClientRect().top) : null,
        cursor: (document.querySelector('#chapter-' + ${no}) || {}).id || '',
        nav: a ? { prev: a.navChapter.prev, next: a.navChapter.next } : null,
        hash: location.hash,
        // 页面里是否真的出现了这一章的正文（防止「标题在但内容空」也算过）
        contentLen: (() => {
            const h = document.getElementById('chapter-' + ${no});
            if (!h) return 0;
            const box = h.parentElement && h.parentElement.nextElementSibling;
            return box ? (box.textContent || '').trim().length : 0;
        })()
    };
})()`);

/** 等「滚动稳定」：滚动量连续 3 次采样不变才算停 */
async function settle(maxTries = 40, gap = 100) {
    let last = -1, still = 0;
    for (let i = 0; i < maxTries; i++) {
        const y = await evalJs('Math.round(window.scrollY)');
        if (y === last) { if (++still >= 3) return y; } else { still = 0; last = y; }
        await sleep(gap);
    }
    return last;
}

async function openPage(url) {
    await send('Page.navigate', { url });
    const ok = await waitFor(READY, 160, 150);
    if (!ok) throw new Error('页面没就绪（正文没铺下来）：' + url);
    const y = await settle();
    await sleep(250);           // 留出 $nextTick + 重试窗口
    const y2 = await settle();
    return { ok, y, y2 };
}

const HTML = INTERCEPT ? fs.readFileSync(LOCAL_HTML) : null;
const pageUrl = (hash) => `${BASE}/projects/${PID}/read?probe=hj${hash ? '&h=' + hash : ''}#${hash || ''}`;

try {
    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
        try {
            const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
            const p = list.find((t) => t.type === 'page');
            if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
        } catch (e) { /* 还没起来 */ }
        await sleep(200);
    }
    if (!wsUrl) throw new Error('连不上无头 Chrome 的 CDP');
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let slowLeft = 0;           // 接下来几次 read-data 请求要人为延迟
    ws.onmessage = async (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pending.has(m.id)) {
            const { res, rej } = pending.get(m.id);
            pending.delete(m.id);
            m.error ? rej(new Error(m.error.message)) : res(m.result);
            return;
        }
        if (m.method === 'Runtime.exceptionThrown') {
            pageErrors.push(m.params.exceptionDetails?.exception?.description
                || m.params.exceptionDetails?.text);
        }
        if (m.method === 'Fetch.requestPaused') {
            const { requestId, request, resourceType } = m.params;
            try {
                const isDoc = resourceType === 'Document';
                const isData = (request?.url || '').includes('/read-data');
                if (isDoc && HTML) {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                        body: HTML.toString('base64')
                    });
                } else if (isData && slowLeft > 0) {
                    // 关键一步：把「正文」拖慢，复现原生 hash 跳转落空的时序
                    slowLeft--;
                    await sleep(SLOW_MS);
                    await send('Fetch.continueRequest', { requestId });
                } else {
                    await send('Fetch.continueRequest', { requestId });
                }
            } catch (e) { /* 请求已失效 */ }
        }
    };

    await send('Page.enable');
    await send('Runtime.enable');
    if (INTERCEPT) {
        await send('Fetch.enable', {
            patterns: [
                { urlPattern: '*projects/*/read*', requestStage: 'Request' },
                { urlPattern: '*read-data*', requestStage: 'Request' }
            ]
        });
    }
    console.log('页面：' + BASE + '/projects/' + PID + '/read'
        + (INTERCEPT ? '（文档已换成本地 reader.html）' : '（用服务里已打包的页面）'));
    console.log('慢加载模拟：read-data 延迟 ' + SLOW_MS + 'ms\n');

    await send('Emulation.setDeviceMetricsOverride', {
        width: 900, height: 800, deviceScaleFactor: 1, mobile: false
    });

    /* ---------- S1 慢加载 + hash ---------- */
    slowLeft = 1;
    await openPage(pageUrl('chapter-' + CHAPTER));
    if (process.env.HJ_DEBUG) {
        // 时间线：看清「跳完到稳定」之间到底是什么在改高度
        const tl = [];
        for (let i = 0; i < 26; i++) {
            tl.push(await evalJs(`(() => {
                const a = ${APP};
                const el = document.getElementById('chapter-${CHAPTER}');
                const h = s => { const e = document.querySelector(s); return e ? e.offsetHeight : -1; };
                return {
                    y: Math.round(window.scrollY),
                    top: el ? Math.round(el.getBoundingClientRect().top) : null,
                    skel: h('.reader-skeleton'), tb: h('.tts-toolbar'),
                    resume: h('.tts-resume'), body: document.body.scrollHeight,
                    n: a._hashJumpNo, took: a._hashUserTook
                };
            })()`));
            await sleep(100);
        }
        console.log('\n--- 时间线（每 100ms）---');
        tl.forEach((r, i) => console.log(String(i * 100).padStart(5) + 'ms', JSON.stringify(r)));
        console.log('');
    }
    let s = await state(CHAPTER);
    const jumped = s.top !== null && Math.abs(s.top) <= 40;
    check('S1 慢加载后仍然落到第 ' + CHAPTER + ' 章（不再停在页首）',
        EXPECT_JUMP ? jumped : !jumped,
        `top=${s.top} scrollY=${s.scrollY} jumpDone=${s.jumpDone}`);
    check('S1b 该章正文确实渲染出来了（不是只滚到空位）', s.contentLen > 100, `contentLen=${s.contentLen}`);
    if (EXPECT_JUMP) {
        check('S1c 页面自己记下「已经补跳过」', s.jumpDone === true, `jumpDone=${s.jumpDone}`);
        check('S1d 翻章按钮当前章就是第 ' + CHAPTER + ' 章（上一章=' + (CHAPTER - 1) + '）',
            s.nav && s.nav.prev === CHAPTER - 1, `nav=${JSON.stringify(s.nav)}`);
        check('S1e 确实滚过了前 6 章（不是碰巧停在页首附近）', s.scrollY > 800, `scrollY=${s.scrollY}`);
    }

    if (process.env.SHOT) {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        if (r.data) {
            const f = '/tmp/reader-hash-jump.png';
            fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
            console.log('   shot -> ' + f);
        }
    }

    /* ---------- S2 快加载 + hash ---------- */
    slowLeft = 0;
    await openPage(pageUrl('chapter-' + CHAPTER));
    s = await state(CHAPTER);
    check('S2 快加载同样落到第 ' + CHAPTER + ' 章',
        EXPECT_JUMP ? (s.top !== null && Math.abs(s.top) <= 40) : true,
        `top=${s.top} jumpDone=${s.jumpDone}`);

    /* ---------- S3 无 hash ---------- */
    slowLeft = 1;
    await openPage(pageUrl(''));
    s = await state(CHAPTER);
    check('S3 没有 hash 时停在页首（不主动乱跳）', s.scrollY <= 4, `scrollY=${s.scrollY}`);
    check('S3b 没有 hash 时立即记为已处理（不空等重试）', s.jumpDone === true, `jumpDone=${s.jumpDone}`);

    /* ---------- S4 hash 指向不存在的章 ---------- */
    slowLeft = 1;
    const before = pageErrors.length;
    await openPage(pageUrl('chapter-999'));
    await sleep(1200);          // 越过 6 次 ×120ms 的重试窗口
    s = await state(999);
    check('S4 不存在的章号不会乱滚', s.scrollY <= 4, `scrollY=${s.scrollY}`);
    check('S4b 重试到上限就收手（没有留下未捕获异常）',
        pageErrors.length === before, `newErrors=${pageErrors.length - before}`);
    check('S4c 目标章不存在时不算「已跳过」，保留后续机会', s.jumpDone === false, `jumpDone=${s.jumpDone}`);

    /* ---------- S5 跳完不再抢滚动位置 ---------- */
    slowLeft = 0;
    await openPage(pageUrl('chapter-' + CHAPTER));
    await evalJs('window.scrollTo({ top: 0, behavior: "auto" })');
    await sleep(900);
    const yAfter = await settle();
    check('S5 跳完之后位置被别人改（拖滚动条等），不会被再拉回第 ' + CHAPTER + ' 章',
        yAfter <= 4, `scrollY=${yAfter}`);

    /* S5b 校正窗口还没关时用户就动手 ⇒ 立即撒手 */
    slowLeft = 1;
    await openPage(pageUrl('chapter-' + CHAPTER));
    await evalJs(`(() => {
        window.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, bubbles: true }));
        window.scrollTo({ top: 0, behavior: 'auto' });
        return true;
    })()`);
    if (process.env.HJ_DEBUG) {
        for (let i = 0; i < 8; i++) {
            console.log('  s5b', i * 200 + 'ms', JSON.stringify(await evalJs(`(() => {
                const a = ${APP};
                const el = document.getElementById('chapter-${CHAPTER}');
                return { y: Math.round(window.scrollY), top: el ? Math.round(el.getBoundingClientRect().top) : null,
                         n: a._hashJumpNo, took: a._hashUserTook, self: a._hashSelfScroll };
            })()`)));
            await sleep(200);
        }
    }
    await sleep(1600);          // 越过整段校正窗口（约 1.4s）
    const yWheel = await settle();
    check('S5b 校正窗口内用户滚轮往上翻，不会被扳回章节位置', yWheel <= 4, `scrollY=${yWheel}`);

    /* ---------- S6 异常 ---------- */
    const realErrors = pageErrors.filter(e => e && !/ResizeObserver|favicon/i.test(e));
    check('S6 全程零未捕获异常', realErrors.length === 0,
        realErrors.slice(0, 2).join(' | ').slice(0, 120));

    const failed = results.filter(r => !r.ok).length;
    console.log(`\n${failed === 0 ? '全部通过' : '有失败'}：${results.length - failed}/${results.length}`);
    process.exitCode = failed === 0 ? 0 : 1;
} finally {
    try { chrome.kill(); } catch (e) { /* 已退出 */ }
    try { ws && ws.close(); } catch (e) { /* 已断开 */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* 目录占用 */ }
}
