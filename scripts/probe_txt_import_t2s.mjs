#!/usr/bin/env node
/**
 * 探针：TXT 导入页的「繁体转简体」勾选框（/import/txt）。
 *
 * 需求：文件选择下面多一个「繁体转简体」复选框，**默认不勾**；
 * 勾上时上传接口要收到 traditionalToSimplified=true，第 2 步回显「已转简体 + 认到的编码」。
 *
 * 手法：
 *   1. 文档请求用 Fetch.fulfillRequest 换成本地 txt-import.html（1888 上跑的是 jar 里的旧页面）；
 *   2. /import/txt/upload 与 /split 由探针直接返回假响应 —— 只验证前端行为，
 *      不往真实库里写导入任务，跑多少遍都干净。
 *
 * 覆盖：
 *   P1 复选框存在、文案是「繁体转简体」
 *   P2 默认不勾
 *   P3 不勾时上传带 traditionalToSimplified=false
 *   P4 勾上后上传带 true
 *   P5 响应 simplified=true ⇒ 第 2 步出现「已转简体 · 编码」徽标
 *   P6 不勾时没有该徽标
 *   P7 第 2 步回显「已转简体 · 认到的编码」
 *   P8 勾选状态不写 localStorage（刷新后仍默认不勾）
 *   P9 重新打开页面仍是默认不勾
 *   P11~P13 中途换 TXT 文件：标题 / 作者 / 文件名 必须按新文件名重新解析
 *   P14~P15 第二步也有同名勾选框，与第一步同一份状态
 *   P16~P19 第二步改勾选：先确认 → 按新设置重新上传 + 重新分割，仍停在第 2 步
 *   P20      第二步取消确认：勾选还原、不重新上传
 *
 * 用法：node scripts/probe_txt_import_t2s.mjs
 *      PROBE_LOCAL=0 node scripts/probe_txt_import_t2s.mjs   # 跑 jar 里已打包的页面
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.T2S_BASE || 'http://localhost:1888';
const LOCAL_HTML = process.env.T2S_HTML || path.join(ROOT, 'src/main/resources/static/pages/txt-import.html');
const INTERCEPT = process.env.PROBE_LOCAL !== '0';
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PROBE_CDP_PORT || 9397);

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'txt-t2s-'));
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

// 这个页面的 x-data 挂在 main 里的 div 上（不是 body），所以按 [x-data] 找组件根
const APP = `(() => {
    const el = document.querySelector('[x-data]');
    if (!el) return null;
    if (window.Alpine && window.Alpine.$data) { try { return window.Alpine.$data(el); } catch (e) {} }
    return el._x_dataStack ? el._x_dataStack[0] : null;
})()`;
const READY = `!!(${APP} && ${APP}.booting === false)`;

/** 最近一次上传请求的 multipart 正文 + 页面上的勾选/徽标状态 */
const snap = () => evalJs(`(() => {
    const a = ${APP};
    const box = document.getElementById('t2s-checkbox');
    const box2 = document.getElementById('t2s-checkbox-step2');
    const label = box ? (document.querySelector('label[for="t2s-checkbox"]') || {}).textContent : null;
    const badge = [...document.querySelectorAll('.badge')]
        .map(e => (e.textContent || '').trim())
        .find(t => t.indexOf('已转简体') === 0) || '';
    return {
        hasBox: !!box,
        label: (label || '').trim(),
        checked: box ? box.checked : null,
        // 第二步的同名勾选框：存在性 + 自己的勾选状态（验证两步是同一份真相）
        hasBox2: !!box2,
        checked2: box2 ? box2.checked : null,
        step2Visible: !!(box2 && box2.offsetParent !== null),
        state: a ? a.toSimplified : null,
        step: a ? a.step : null,
        title: a ? a.title : null,
        author: a ? a.author : null,
        fileBaseName: a ? a.fileBaseName : null,
        chapters: a ? (a.chapters || []).length : 0,
        badge,
        modals: document.querySelectorAll('.sc-modal-backdrop').length,
        lsKeys: Object.keys(localStorage).filter(k => /t2s|simplif|繁/i.test(k))
    };
})()`);

/** 造一个 File 塞进 input 并触发 change（等价于用户选文件）；lastModified 递增保证「换了文件」 */
let pickSeq = 0;
const pickFile = (name) => {
    pickSeq += 1;
    return evalJs(`(() => {
        const input = document.querySelector('input[type=file]');
        const dt = new DataTransfer();
        dt.items.add(new File(['第1章 測試\\n繁體內容'], ${JSON.stringify(name)},
            { type: 'text/plain', lastModified: Date.now() + ${pickSeq * 1000} }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`);
};

/** 当前弹出确认框时，点确定或取消 */
const clickModal = (act) => evalJs(`(() => {
    const b = document.querySelector('.sc-modal-backdrop [data-act="${act}"]');
    if (!b) return false;
    b.click();
    return true;
})()`);

const UPLOADS = [];       // 记录上传请求的 postData

/** 截图存到 /tmp，供人眼复核（SHOT=1 时才拍） */
async function shot(name) {
    if (!process.env.SHOT) return;
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.data) {
        const f = `/tmp/txt-import-t2s-${name}.png`;
        fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
        console.log('   shot -> ' + f);
    }
}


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

    const HTML = INTERCEPT ? fs.readFileSync(LOCAL_HTML) : null;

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
            try {
                if (resourceType === 'Document' && HTML) {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                        body: HTML.toString('base64')
                    });
                } else if (url.includes('/import/txt/upload')) {
                    UPLOADS.push(request.postData || '');
                    const wanted = /name="traditionalToSimplified"[\s\S]*?\r\n\r\ntrue/.test(request.postData || '');
                    const body = JSON.stringify({
                        status: 'ok', jobId: 999001, title: '探针测试', wordCount: 1234,
                        charset: 'Big5-HKSCS', simplified: wanted
                    });
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
                        body: Buffer.from(body).toString('base64')
                    });
                } else if (/\/import\/txt\/\d+\/split/.test(url)) {
                    const body = JSON.stringify({
                        status: 'ok', chapterCount: 1,
                        chapters: [{ number: 1, title: '第一章 測試', wordCount: 1234, preview: '预览内容' }]
                    });
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
                        body: Buffer.from(body).toString('base64')
                    });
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
                { urlPattern: '*import/txt*', requestStage: 'Request' },
                { urlPattern: '*import/txt/upload*', requestStage: 'Request' }
            ]
        });
    }
    console.log('页面：' + BASE + '/import/txt'
        + (INTERCEPT ? '（文档已换成本地 txt-import.html）' : '（用服务里已打包的页面）') + '\n');

    await send('Emulation.setDeviceMetricsOverride', {
        width: Number(process.env.PROBE_WIDTH || 900), height: 900, deviceScaleFactor: 1, mobile: false
    });

    /** 打开页面 → 选文件 → 按需勾选 → 点上传，返回两次快照 */
    async function runUpload(tick) {
        await send('Page.navigate', { url: `${BASE}/import/txt?probe=t2s${tick}` });
        if (!await waitFor(READY, 160, 150)) throw new Error('页面没就绪（booting 没结束）');
        await sleep(200);

        const before = await snap();
        if (tick) {
            // 勾是空的：勾上（用点击，走真实交互路径）
            await evalJs(`document.getElementById('t2s-checkbox').click()`);
            await sleep(120);
        }
        // 选文件：造一个 File 塞进 input，再触发 change（等价于用户选文件）
        await pickFile('測試.txt');
        await sleep(150);
        const picked = await snap();

        await evalJs(`(() => {
            const b = [...document.querySelectorAll('button')]
                .find(x => (x.textContent || '').indexOf('上传并分割') >= 0);
            if (!b) throw new Error('找不到【上传并分割】按钮');
            b.click();
            return true;
        })()`);
        // 等进入第 2 步（假响应回来）
        await waitFor(`(${APP} || {}).step === 2`, 60, 150);
        await sleep(250);
        return { before, picked, after: await snap() };
    }

    /* ---------- 不勾 ---------- */
    const off = await runUpload(0);
    check('P1 文件选择下方有「繁体转简体」复选框', off.before.hasBox && off.before.label === '繁体转简体',
        `label="${off.before.label}"`);
    check('P2 默认不勾选', off.before.checked === false && off.picked.state === false,
        `checked=${off.before.checked} state=${off.picked.state}`);
    check('P3 不勾时上传带 traditionalToSimplified=false',
        UPLOADS.length > 0 && /name="traditionalToSimplified"[\s\S]*?\r\n\r\nfalse/.test(UPLOADS[UPLOADS.length - 1]),
        UPLOADS.length ? 'postData 含 false' : '没抓到上传请求');
    check('P4 不勾时不显示「已转简体」徽标', off.after.badge === '', `badge="${off.after.badge}"`);

    /* ---------- 勾上 ---------- */
    const on = await runUpload(1);
    check('P5 勾上后页面状态为 true', on.picked.checked === true && on.picked.state === true,
        `checked=${on.picked.checked} state=${on.picked.state}`);
    check('P6 勾上时上传带 traditionalToSimplified=true',
        /name="traditionalToSimplified"[\s\S]*?\r\n\r\ntrue/.test(UPLOADS[UPLOADS.length - 1]),
        'postData 含 true');
    check('P7 第 2 步回显「已转简体 · 认到的编码」',
        on.after.step === 2 && on.after.badge.indexOf('已转简体') === 0 && on.after.badge.includes('Big5'),
        `step=${on.after.step} badge="${on.after.badge}"`);
    await shot('step2-converted');
    check('P8 勾选状态不写 localStorage（刷新后仍默认不勾）',
        on.after.lsKeys.length === 0, `keys=${JSON.stringify(on.after.lsKeys)}`);

    /* ---------- 重新打开：应回到默认不勾 ---------- */
    await send('Page.navigate', { url: `${BASE}/import/txt?probe=t2s-reload` });
    await waitFor(READY, 160, 150);
    await sleep(200);
    const reload = await snap();
    await shot('step1-default');
    check('P9 重新打开页面仍是默认不勾', reload.checked === false && reload.state === false,
        `checked=${reload.checked} state=${reload.state}`);

    /* ---------- 换文件：标题 / 作者必须重新解析（原先「输入框非空就不填」会串味） ---------- */
    await send('Page.navigate', { url: `${BASE}/import/txt?probe=t2s-switch` });
    await waitFor(READY, 160, 150);
    await sleep(200);
    await pickFile('《甲书》作者：张三.txt');
    await sleep(200);
    const bookA = await snap();
    await pickFile('《乙书》作者：李四.txt');
    await sleep(200);
    const bookB = await snap();
    check('P11 换文件后标题按新文件名重新解析', bookA.title === '甲书' && bookB.title === '乙书',
        `甲=${bookA.title} 乙=${bookB.title}`);
    check('P12 换文件后作者按新文件名重新解析', bookA.author === '张三' && bookB.author === '李四',
        `甲=${bookA.author} 乙=${bookB.author}`);
    check('P13 换文件后文件名（去后缀）同步刷新', bookB.fileBaseName === '《乙书》作者：李四',
        `fileBaseName="${bookB.fileBaseName}"`);

    /* ---------- 第二步：同名勾选框、两步同一份状态 ---------- */
    await evalJs(`(() => {
        const b = [...document.querySelectorAll('button')]
            .find(x => (x.textContent || '').indexOf('上传并分割') >= 0);
        if (!b) throw new Error('找不到【上传并分割】按钮');
        b.click();
        return true;
    })()`);
    await waitFor(`(${APP} || {}).step === 2`, 60, 150);
    await sleep(250);
    const inStep2 = await snap();
    await shot('step2-shared-checkbox');
    check('P14 第二步也有「繁体转简体」勾选框且可见', inStep2.hasBox2 && inStep2.step2Visible,
        `hasBox2=${inStep2.hasBox2} visible=${inStep2.step2Visible}`);
    check('P15 第 1 步未勾时第二步同样未勾（同一份状态）',
        inStep2.checked === false && inStep2.checked2 === false && inStep2.state === false,
        `step1=${inStep2.checked} step2=${inStep2.checked2} state=${inStep2.state}`);

    /* ---------- 第二步勾上：先确认，再按新设置重新解析 ---------- */
    const beforeToggle = UPLOADS.length;
    await evalJs(`document.getElementById('t2s-checkbox-step2').click()`);
    await waitFor(`document.querySelectorAll('.sc-modal-backdrop').length > 0`, 40, 100);
    check('P16 第二步改勾选先弹确认框（不会悄悄重解析）', (await snap()).modals > 0);
    await clickModal('ok');
    for (let i = 0; i < 80 && UPLOADS.length === beforeToggle; i++) await sleep(150);
    await sleep(400);
    const afterToggle = await snap();
    check('P17 确认后按新设置重新上传（traditionalToSimplified=true）',
        UPLOADS.length > beforeToggle
        && /name="traditionalToSimplified"[\s\S]*?\r\n\r\ntrue/.test(UPLOADS[UPLOADS.length - 1]),
        `请求数 ${beforeToggle}→${UPLOADS.length}`);
    check('P18 重新解析后仍停在第 2 步，且两步勾选都为 true',
        afterToggle.step === 2 && afterToggle.checked === true && afterToggle.checked2 === true
        && afterToggle.state === true,
        `step=${afterToggle.step} step1=${afterToggle.checked} step2=${afterToggle.checked2}`);
    check('P19 重新解析后回显「已转简体 · 认到的编码」',
        afterToggle.badge.indexOf('已转简体') === 0 && afterToggle.chapters > 0,
        `badge="${afterToggle.badge}" 章=${afterToggle.chapters}`);

    /* ---------- 第二步取消确认：勾选必须还原，且不再发上传 ---------- */
    const beforeCancel = UPLOADS.length;
    await evalJs(`document.getElementById('t2s-checkbox-step2').click()`);
    await waitFor(`document.querySelectorAll('.sc-modal-backdrop').length > 0`, 40, 100);
    await clickModal('cancel');
    await sleep(350);
    const cancelled = await snap();
    check('P20 取消确认后勾选还原为已勾、不重新上传',
        cancelled.state === true && cancelled.checked === true && cancelled.checked2 === true
        && UPLOADS.length === beforeCancel,
        `state=${cancelled.state} step1=${cancelled.checked} step2=${cancelled.checked2} 请求数 ${beforeCancel}→${UPLOADS.length}`);

    check('P21 零未捕获异常', pageErrors.length === 0,
        pageErrors.slice(0, 2).join(' | ').slice(0, 160));

} catch (e) {
    // 探针自身抛错也要算失败，不能让 finally 里的 exit 把异常吞掉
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
