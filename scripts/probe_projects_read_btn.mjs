#!/usr/bin/env node
/**
 * 探针：/projects 项目卡片上的【全文阅读】按钮。
 *
 * 需求：卡片右下角【项目详情】旁边加一个【全文阅读】，带书本图标，点了进 /projects/{id}/read。
 *
 * 关键风险（所以必须用真实鼠标坐标点）：
 *   整卡点击是靠【项目详情】上的 Bootstrap stretched-link 透明覆盖层实现的，
 *   覆盖层 z-index:1 会盖住同层的第二个链接 —— 只验 DOM 存在是假通过，
 *   必须 elementFromPoint + Input.dispatchMouseEvent 真点一下，看落到哪个页面。
 *
 * 手法：文档（/projects）、样式（/css/app.css）、接口（/api/projects）、
 *      以及跳转目标页全部由 Fetch.fulfillRequest 接管 —— 用本地文件测新样式，
 *      不碰真实库，跑多少遍都干净。
 *
 * 覆盖：
 *   P1  有章节的卡片有两个链接：/projects/{id} 与 /projects/{id}/read
 *   P2  【全文阅读】文案 + bi-book 图标
 *   P3  两个胶囊在同一个卡片页脚里（【项目详情】旁边）
 *   P4  卡片内没有嵌套 <a>（a 套 a 会让浏览器提前闭合外层）
 *   P5  胶囊不再带下划线（改成 <a> 后 BS5 默认会加）
 *   P6  空项目（0 章）不显示【全文阅读】
 *   P7  命中测试：全文阅读所在坐标的最上层元素就是它（没被覆盖层挡住）
 *   P8  真点【全文阅读】→ 落到 /projects/{id}/read
 *   P9  真点卡片标题区 → 仍是 /projects/{id}（整卡点击没被破坏）
 *   P10 窄屏 400px：页脚不横向溢出
 *   P11 零未捕获异常
 *
 * 用法：node scripts/probe_projects_read_btn.mjs
 *      PROBE_LOCAL=0 node scripts/probe_projects_read_btn.mjs   # 用 jar 里已打包的页面和样式
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.PROBE_BASE || 'http://localhost:1888';
const LOCAL = process.env.PROBE_LOCAL !== '0';
const LOCAL_HTML = path.join(ROOT, 'src/main/resources/static/pages/dashboard.html');
const LOCAL_CSS = path.join(ROOT, 'src/main/resources/static/css/app.css');
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PROBE_CDP_PORT || 9398);
const WIDTH = Number(process.env.PROBE_WIDTH || 1100);

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-btn-'));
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

const PROJECTS = [
    {
        id: 901, title: '探针项目甲', description: '用于验证卡片按钮的第一本测试书',
        genre: '玄幻', status: '创作中', statusCode: 'IN_PROGRESS', currentStep: '章节写作',
        chapterCount: 12, wordCountText: '3.2万', updatedAt: '2026-12-01T10:00:00'
    },
    {
        id: 902, title: '探针项目乙', description: '第二本，用来看多卡片的排版',
        genre: '都市', status: '未开始', statusCode: 'NOT_STARTED', currentStep: '世界构建',
        chapterCount: 0, wordCountText: '0', updatedAt: '2026-11-28T09:30:00'
    }
];

/** 跳转目标页的替身：把落点写进 body，点完读它就知道进的是详情还是阅读 */
const stubPage = (landed, p) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${landed}</title></head><body data-landed="${landed}" data-project="${p}">
<h1>${landed}</h1></body></html>`;

const READ_CHIP = '.sc-card-cta-alt';

/** 卡片一次性快照：链接、图标、嵌套、下划线、页脚排版 */
const cardSnap = () => evalJs(`(() => {
    const card = document.querySelector('.project-card');
    if (!card) return null;
    const links = [...card.querySelectorAll('a')];
    const read = card.querySelector('${READ_CHIP}');
    const detail = card.querySelector('a.stretched-link');
    const foot = card.querySelector('.card-footer');
    const cs = read ? getComputedStyle(read) : null;
    return {
        hrefs: links.map(a => a.getAttribute('href')),
        nested: card.querySelectorAll('a a').length,
        readText: read ? (read.textContent || '').replace(/\\s+/g, ' ').trim() : null,
        readIcon: read && read.querySelector('i') ? read.querySelector('i').className : null,
        readUnderline: cs ? cs.textDecorationLine : null,
        readZ: cs ? cs.zIndex : null,
        readPos: cs ? cs.position : null,
        // 两个胶囊是否同一个页脚容器里的兄弟
        sameFoot: !!(read && detail && foot && foot.contains(read) && foot.contains(detail)),
        readInFoot: !!(read && foot && foot.contains(read)),
        cards: document.querySelectorAll('.project-card').length,
        // 逐卡：章节数与是否有【全文阅读】——空项目（0 章）不该有
        perCard: [...document.querySelectorAll('.project-card')].map(c => ({
            title: ((c.querySelector('.card-title') || {}).textContent || '').trim(),
            read: !!c.querySelector('${READ_CHIP}'),
            readHref: (c.querySelector('${READ_CHIP}') || {}).getAttribute
                ? c.querySelector('${READ_CHIP}').getAttribute('href') : null,
            detailHref: (c.querySelector('a.stretched-link') || {}).getAttribute
                ? c.querySelector('a.stretched-link').getAttribute('href') : null
        })),
        // 窄屏防溢出：页脚内容宽度不该超出卡片
        overflow: foot ? (foot.scrollWidth - foot.clientWidth) : 0
    };
})()`);

/** 元素中心坐标 + 该点最上层元素是谁 */
const hitInfo = (selector) => evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const top = document.elementFromPoint(x, y);
    return {
        x, y,
        topTag: top ? top.tagName : null,
        topClass: top ? top.className : null,
        topHref: top && top.closest ? (top.closest('a') || {}).getAttribute?.('href') || null : null,
        // 命中点是不是这个胶囊本身（或其内部图标/文字）
        hitsRead: !!(top && el.contains(top)),
        rect: { w: Math.round(r.width), h: Math.round(r.height) }
    };
})()`);

async function clickAt(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/** 打开项目列表（拦截文档 + 接口 + 样式） */
async function openList(tag) {
    await send('Page.navigate', { url: `${BASE}/projects?probe=${tag}` });
    const ok = await waitFor(`document.querySelectorAll('.project-card').length >= 2`, 120, 150);
    if (!ok) throw new Error('项目卡片没渲染出来');
    await sleep(150);
}

let wsUrl = null;
try {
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

    const HTML = LOCAL ? fs.readFileSync(LOCAL_HTML) : null;
    const CSS = LOCAL ? fs.readFileSync(LOCAL_CSS) : null;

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
            const url = request?.url || '';
            const u = (() => { try { return new URL(url); } catch (e) { return null; } })();
            const p = u ? u.pathname : '';
            try {
                if (p === '/api/projects') {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
                        body: Buffer.from(JSON.stringify(PROJECTS)).toString('base64')
                    });
                } else if (p === '/projects' && resourceType === 'Document' && HTML) {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                        body: HTML.toString('base64')
                    });
                } else if (p === '/css/app.css' && CSS) {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/css; charset=utf-8' }],
                        body: CSS.toString('base64')
                    });
                } else if (resourceType === 'Document' && /^\/projects\/\d+(\/read)?$/.test(p)) {
                    // 跳转目标：详情 /projects/{id}，阅读 /projects/{id}/read
                    const id = p.match(/\/projects\/(\d+)/)[1];
                    const landed = p.endsWith('/read') ? 'READ' : 'DETAIL';
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                        body: Buffer.from(stubPage(landed, id)).toString('base64')
                    });
                } else {
                    await send('Fetch.continueRequest', { requestId });
                }
            } catch (e) { /* 请求已失效 */ }
        }
    };

    await send('Page.enable');
    await send('Runtime.enable');
    if (LOCAL) {
        await send('Fetch.enable', {
            patterns: [
                { urlPattern: '*/api/projects*', requestStage: 'Request' },
                { urlPattern: '*/projects*', requestStage: 'Request' },
                { urlPattern: '*/css/app.css*', requestStage: 'Request' }
            ]
        });
    }
    console.log('页面：' + BASE + '/projects'
        + (LOCAL ? '（文档与 app.css 已换成本地文件）' : '（用服务里已打包的页面和样式）') + '\n');

    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 900, deviceScaleFactor: 1, mobile: false });

    /* ---------- 结构 ---------- */
    await openList('struct');
    const snap = await cardSnap();
    check('P1 有章节的卡片有 项目详情 + 全文阅读 两个链接',
        snap && snap.hrefs.includes('/projects/901') && snap.hrefs.includes('/projects/901/read'),
        `hrefs=${JSON.stringify(snap && snap.hrefs)}`);
    check('P2 全文阅读文案 + 书本图标',
        snap && snap.readText === '全文阅读' && /(^|\s)bi-book(\s|$)/.test(snap.readIcon || ''),
        `text="${snap && snap.readText}" icon="${snap && snap.readIcon}"`);
    check('P3 两个胶囊同在卡片页脚（项目详情旁边）', snap && snap.sameFoot, `sameFoot=${snap && snap.sameFoot}`);
    check('P4 卡片内没有嵌套 <a>（a 套 a 会闭合外层）', snap && snap.nested === 0, `嵌套数=${snap && snap.nested}`);
    check('P5 胶囊没有下划线（<a> 在 BS5 默认有）', snap && snap.readUnderline === 'none',
        `decoration=${snap && snap.readUnderline}`);
    console.log(`   胶囊样式：position=${snap && snap.readPos} z-index=${snap && snap.readZ}`);

    // 甲（12 章）必须有；乙（0 章空项目）必须没有 —— 空书点进阅读页只有「暂无章节内容」
    const perCard = (snap && snap.perCard) || [];
    const withChapters = perCard.filter((c) => c.read).map((c) => c.title);
    const emptyOnes = perCard.filter((c) => !c.read).map((c) => c.title);
    check('P6 空项目（0 章）不显示【全文阅读】，有章节的仍显示',
        withChapters.length === 1 && withChapters[0] === '探针项目甲'
        && emptyOnes.length === 1 && emptyOnes[0] === '探针项目乙',
        `有按钮=${JSON.stringify(withChapters)} 无按钮=${JSON.stringify(emptyOnes)}`);

    /* ---------- 命中测试 + 真点 ---------- */
    const readHit = await hitInfo(READ_CHIP);
    check('P7 全文阅读所在坐标的最上层元素就是自己（没被整卡覆盖层挡住）',
        readHit && readHit.hitsRead && readHit.topHref === '/projects/901/read',
        `顶层=${readHit && readHit.topTag}.${readHit && readHit.topClass} href=${readHit && readHit.topHref}`);

    await clickAt(readHit.x, readHit.y);
    const landedRead = await waitFor(`document.body && document.body.dataset.landed === 'READ'`, 80, 150);
    const readPath = landedRead ? await evalJs(`location.pathname`) : null;
    check('P8 真点【全文阅读】→ 落到 /projects/901/read',
        landedRead && readPath === '/projects/901/read',
        `landed=${landedRead} path=${readPath}`);

    /* ---------- 整卡点击仍进详情 ---------- */
    await openList('detail-click');
    const titleHit = await hitInfo('.project-card .card-title');
    await clickAt(titleHit.x, titleHit.y);
    const landedDetail = await waitFor(`document.body && document.body.dataset.landed === 'DETAIL'`, 80, 150);
    const detailPath = landedDetail ? await evalJs(`location.pathname`) : null;
    check('P9 真点卡片标题区 → 仍是 /projects/901（整卡点击没被破坏）',
        landedDetail && detailPath === '/projects/901',
        `landed=${landedDetail} path=${detailPath}`);

    /* ---------- 窄屏排版 ---------- */
    await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 1000, deviceScaleFactor: 1, mobile: false });
    await openList('narrow');
    const narrow = await cardSnap();
    check('P10 窄屏 400px 页脚不横向溢出', narrow && narrow.overflow <= 1, `overflow=${narrow && narrow.overflow}px`);

    if (process.env.SHOT) {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        if (r.data) {
            fs.writeFileSync('/tmp/projects-read-btn-narrow.png', Buffer.from(r.data, 'base64'));
            console.log('   shot -> /tmp/projects-read-btn-narrow.png');
        }
        await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 900, deviceScaleFactor: 1, mobile: false });
        await openList('shot');
        const r2 = await send('Page.captureScreenshot', { format: 'png' });
        if (r2.data) {
            fs.writeFileSync('/tmp/projects-read-btn.png', Buffer.from(r2.data, 'base64'));
            console.log('   shot -> /tmp/projects-read-btn.png');
        }
    }

    check('P11 零未捕获异常', pageErrors.length === 0,
        pageErrors.slice(0, 2).join(' | ').slice(0, 160));

} catch (e) {
    console.error('探针自身异常: ' + (e && e.stack ? e.stack : e));
    results.push({ name: '探针自身异常', ok: false, extra: String(e && e.message || e) });
} finally {
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed} 项`
        + (failed ? `，失败 ${failed} 项` : '，全部通过'));
    chrome.kill('SIGKILL');
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* ignore */ }
    process.exit(failed ? 1 : 0);
}
