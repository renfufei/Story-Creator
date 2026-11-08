#!/usr/bin/env node
/**
 * 探针：阅读页「系统朗读」（2026-11-02）。
 *
 * 需求来源：/projects/{id}/read 的【收听】里增加「系统朗读」（本机语音引擎，类似单词匹配那套），
 * 并要求按句朗读 + 当前句高亮 + 自动滚动 + 读完自动下一章 + 句间 0.1s + 出错 0.3s 后跳过继续。
 *
 * 无头 Chrome 没有系统音色，也发不出声音 ⇒ 这里在页面启动前注入一个 SpeechSynthesis 桩：
 *   · getVoices() 固定给两枚中文音色（Meijia / Sinji）
 *   · speak() 记录 {文本, 音色, 语速, 开始/结束时间}；60ms 后回调 onend
 *   · 第 2 句故意回调 onerror = 验证「出错这一句跳过、0.3s 后继续下一句」
 * 断言全部基于「页面自己的状态 + 桩记录的时间戳」，不看声音。
 *
 * 覆盖：
 *   A 结构：引擎胶囊 / 默认引擎 / 切系统朗读后的音色与语速 / 切回服务端
 *   B 逐句：正在读、高亮文本与朗读文本一致、句间 ≈0.1s、出错跳过 ≈0.3s
 *   C 滚动：读到靠后的句子时页面确实往下滚了
 *   D 暂停 / 继续
 *   E 停止：状态归零、高亮清除
 *   F 自动下一章：本章读完自动接下一章
 *   G 零未捕获异常
 *
 * 1888 上跑的是旧 jar（reader.html 还没进包）⇒ 默认用 Fetch.fulfillRequest 把
 * 文档换成本地文件，接口照旧打服务。PROBE_LOCAL=0 可关掉（跑已打包的页面）。
 *
 * 用法：node scripts/probe_reader_sys_tts.mjs
 *      SYS_PID=35 node scripts/probe_reader_sys_tts.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.READER_BASE || 'http://localhost:1888';
const PID = Number(process.env.SYS_PID || 1);
const LOCAL_HTML = path.join(ROOT, 'src/main/resources/static/pages/reader.html');
const INTERCEPT = process.env.PROBE_LOCAL !== '0';
const CHROME = process.env.STORY_BROWSER_PATH
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PROBE_CDP_PORT || 9395);

const results = [];
const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};

/* ---------------- 语音合成桩 ---------------- */
const STUB = `
(() => {
  window.__spk = [];
  let seq = 0;
  const voices = [
    { name: 'Meijia', lang: 'zh-CN', localService: true },
    { name: 'Sinji', lang: 'zh-HK', localService: true }
  ];
  const synth = {
    speaking: false, paused: false, pending: false,
    getVoices() { return voices; },
    addEventListener() {}, removeEventListener() {},
    speak(u) {
      seq++;
      const rec = { i: seq, text: String(u.text || ''), voice: (u.voice && u.voice.name) || '',
                    lang: u.lang || '', rate: u.rate, t0: Date.now(), t1: 0, err: '' };
      window.__spk.push(rec);
      synth.speaking = true;
      // 第 2 句必然失败：验证「出错跳过」
      const fail = seq === 2;
      setTimeout(() => {
        rec.t1 = Date.now();
        synth.speaking = false;
        if (fail) {
          rec.err = 'synthesis-failed';
          if (u.onerror) u.onerror({ error: 'synthesis-failed' });
        } else if (u.onend) {
          u.onend();
        }
      }, 60);
    },
    cancel() { synth.speaking = false; },
    pause() { synth.paused = true; },
    resume() { synth.paused = false; }
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true, writable: true });
  window.SpeechSynthesisUtterance = function (text) {
    this.text = text; this.voice = null; this.lang = ''; this.rate = 1; this.pitch = 1;
    this.onend = null; this.onerror = null;
  };
})();
`;

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-sys-tts-'));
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

/* 页面里的 Alpine 组件（body x-data="readerApp()"） */
const APP = `(document.body._x_dataStack && document.body._x_dataStack[0])`;
const state = async () => evalJs(`(() => {
    const a = ${APP};
    if (!a) return { noApp: true };
    return Object.assign(a.sysDebug(), {
        playing: a.tts.playing,
        nextChapter: a.tts.nextChapter,
        playlist: a.playlist.isActive,
        spk: (window.__spk || []).length,
        scrollY: Math.round(window.scrollY),
        highlights: document.querySelectorAll('.tts-sent-active').length,
        voices: (a.sys.voices || []).map(v => v.name),
        engineButtons: [...document.querySelectorAll('.tts-engine button')].map(b => b.textContent.trim())
    });
})()`);
const spk = async () => evalJs(`(window.__spk || []).map(r => ({ i: r.i, text: r.text, voice: r.voice, rate: r.rate, t0: r.t0, t1: r.t1, err: r.err }))`);
/* 只在 SHOT=1 时截图，用来人眼确认「高亮那一句长什么样」 */
const shot = async (name) => {
    if (!process.env.SHOT) return;
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (!r.data) return;
    const f = `/tmp/reader-sys-${name}.png`;
    fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
    console.log('   shot -> ' + f);
};

const clickEngine = async (label) => {
    const ok = await evalJs(`(() => {
        const b = [...document.querySelectorAll('.tts-engine button')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
        if (!b) return false;
        b.click();
        return true;
    })()`);
    await sleep(250);
    return ok;
};

const HTML = INTERCEPT ? fs.readFileSync(LOCAL_HTML) : null;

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
            const { requestId, resourceType } = m.params;
            try {
                if (resourceType === 'Document' && HTML) {
                    await send('Fetch.fulfillRequest', {
                        requestId, responseCode: 200,
                        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
                        body: HTML.toString('base64')
                    });
                } else {
                    await send('Fetch.continueRequest', { requestId });
                }
            } catch (e) { /* 请求已失效 */ }
        }
    };
    await send('Page.enable');
    await send('Runtime.enable');
    // 桩必须在页面脚本之前注入，否则 readerApp() 里的 supported 已经是 false
    await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    if (INTERCEPT) {
        await send('Fetch.enable', {
            patterns: [{ urlPattern: '*projects/*/read*', requestStage: 'Request' }]
        });
    }

    console.log('页面：' + BASE + '/projects/' + PID + '/read'
        + (INTERCEPT ? '（文档已换成本地 reader.html）' : '（用服务里已打包的页面）') + '\n');

    await send('Emulation.setDeviceMetricsOverride', {
        width: 900, height: 800, deviceScaleFactor: 1, mobile: false
    });
    await send('Page.navigate', { url: `${BASE}/projects/${PID}/read?probe=1` });
    const ready = await waitFor(`!!(${APP} && ${APP}.chapters && ${APP}.chapters.length)`, 150, 200);
    if (!ready) throw new Error('页面没就绪（正文没铺下来）');
    await sleep(400);

    /* ---------------- A 结构 ---------------- */
    let s = await state();
    check('A0 页面里拿到了 readerApp 组件', !s.noApp);
    check('A1 引擎胶囊存在（服务端语音 / 系统朗读）',
        (s.engineButtons || []).join('/') === '服务端语音/系统朗读', (s.engineButtons || []).join('/'));
    const hasServerCfg = await evalJs(`(${APP}.tts.configs.length > 0)`);
    check('A2 有服务端配置时默认走服务端引擎',
        !hasServerCfg || s.engine === 'server', `cfg=${hasServerCfg} engine=${s.engine}`);
    check('A3 系统音色被识别出来（桩给了 2 个）',
        (s.voices || []).length >= 2, (s.voices || []).join(','));

    const switched = await clickEngine('系统朗读');
    s = await state();
    check('A4 能切到系统朗读', switched && s.engine === 'system', `engine=${s.engine}`);
    check('A5 切过去后自动选中了可用音色（不是空下拉）',
        !!s.voice && (s.voices || []).includes(s.voice), s.voice);
    const sysRows = await evalJs(`(() => {
        const open = ${APP}.ttsOpen;
        ${APP}.ttsOpen = true;
        return true;
    })()`);
    await sleep(200);
    const sysRowLabels = await evalJs(`(() => {
        const vis = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
        return [...document.querySelectorAll('.tts-detail .tts-row')].filter(vis)
            .map(r => (r.querySelector('.tts-label') || {}).textContent || '').map(t => t.trim()).filter(Boolean);
    })()`);
    check('A6 系统朗读下只露「引擎 / 音色 / 语速」三行（段落是服务端切块用的）',
        sysRowLabels.includes('引擎') && sysRowLabels.includes('音色')
        && sysRowLabels.includes('语速') && !sysRowLabels.includes('段落'),
        sysRowLabels.join('/'));

    /* ---------------- B 逐句朗读 ---------------- */
    await evalJs(`(() => {
        const btn = document.querySelector('.tts-chapter-actions .btn-outline-primary');
        if (btn) btn.click();
        return !!btn;
    })()`);
    const started = await waitFor(`(${APP}.sys.speaking === true && ${APP}.sys.index >= 0)`, 40, 100);
    s = await state();
    check('B1 点章节【播放】就开始按句朗读（走系统引擎）',
        started && s.speaking && s.chapter === 1, `speaking=${s.speaking} ch=${s.chapter}`);
    check('B2 本章句子被切出来了（>20 句）', s.total > 20, `total=${s.total}`);

    await sleep(700);
    s = await state();
    let records = await spk();
    check('B3 连续读了多句', records.length >= 3, `n=${records.length}`);
    check('B4 读到的那一句就是页面上高亮的那一句',
        s.highlights === 1 && !!s.highlighted && s.highlighted === records[records.length - 1].text,
        `hl="${String(s.highlighted).slice(0, 20)}" say="${String(records[records.length - 1].text).slice(0, 20)}"`);
    await shot('playing');
    check('B5 朗读用的是选中的系统音色',
        records.every(r => r.voice === s.voice), records.map(r => r.voice).join(','));

    // 句间间隔：下一句的开始 - 上一句的结束 ≈ 100ms
    const gaps = [];
    for (let i = 1; i < records.length; i++) gaps.push(records[i].t0 - records[i - 1].t1);
    const normal = gaps.filter((g, i) => records[i].err === '' && records[i + 1].err === '');
    check('B6 正常句之间间隔 ≈0.1s（80~400ms）',
        normal.length > 0 && normal.every(g => g >= 80 && g <= 400), gaps.join(','));

    // 第 2 句被桩判失败：应跳过、并在 ~0.3s 后继续
    const errRec = records.find(r => r.err);
    const errGap = errRec ? (records[records.indexOf(errRec) + 1] || {}).t0 - errRec.t1 : null;
    check('B7 单句失败不影响整章（失败句之后还在读）',
        !!errRec && records.length > records.indexOf(errRec) + 1,
        `err@${errRec ? errRec.i : '-'} n=${records.length}`);
    check('B8 出错后间隔 ≈0.3s 再继续（250~700ms）',
        errGap !== null && errGap >= 250 && errGap <= 700, `gap=${errGap}`);

    /* ---------------- C 自动滚动 ---------------- */
    const y0 = (await state()).scrollY;
    await waitFor(`(${APP}.sys.index >= 8)`, 100, 120);
    const y1 = (await state()).scrollY;
    check('C1 读到靠后的句子时页面自动向下滚', y1 > y0, `y0=${y0} y1=${y1}`);

    /* ---------------- D 暂停 / 继续 ---------------- */
    await evalJs(`${APP}.pauseChapter()`);
    await sleep(120);
    const nPause = (await spk()).length;
    await sleep(700);
    const nPause2 = (await spk()).length;
    check('D1 暂停后不再开口（句间空档也不会漏读）', nPause2 === nPause, `${nPause} -> ${nPause2}`);

    await evalJs(`${APP}.resumeChapter()`);
    await sleep(600);
    const nResume = (await spk()).length;
    check('D2 继续后恢复朗读', nResume > nPause2, `${nPause2} -> ${nResume}`);

    /* ---------------- E 停止 ---------------- */
    await evalJs(`${APP}.stopChapter()`);
    await sleep(250);
    s = await state();
    check('E1 停止后状态归零（speaking=false / playing=null）',
        s.speaking === false && s.playing === null, `speaking=${s.speaking} playing=${s.playing}`);
    check('E2 停止后高亮被清掉', s.highlights === 0, `hl=${s.highlights}`);
    const nStop = (await spk()).length;
    await sleep(500);
    check('E3 停止后不再有新的朗读', (await spk()).length === nStop, `${nStop}`);

    /* ---------------- F 读完自动下一章 ---------------- */
    await evalJs(`${APP}.playChapter(1)`);
    await waitFor(`(${APP}.sys.speaking === true)`, 40, 100);
    // 直接跳到本章最后一句，省掉把整章念完的 30 秒
    await evalJs(`(() => { const a = ${APP}; a.sysSpeakAt(a.sys.session, a.sys.total - 1); return true; })()`);
    const advanced = await waitFor(`(${APP}.sys.chapter === 2)`, 40, 150);
    s = await state();
    check('F1 一章读完自动接下一章（chapter 1 → 2）', advanced, `ch=${s.chapter}`);
    check('F2 自动翻章后仍在朗读状态', s.speaking === true && s.playing === 2,
        `speaking=${s.speaking} playing=${s.playing}`);
    await evalJs(`${APP}.stopChapter()`);
    await sleep(200);

    /* ---------------- G 零异常 ---------------- */
    check('G1 全程零未捕获 JS 异常', pageErrors.length === 0,
        pageErrors.slice(0, 2).join(' | ').slice(0, 200));

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} 通过`);
    if (failed.length) {
        console.log('失败项：');
        for (const f of failed) console.log('  - ' + f.name + (f.extra ? '  [' + f.extra + ']' : ''));
    }
    chrome.kill();
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {}
    process.exit(failed.length ? 1 : 0);
} catch (e) {
    console.error('探针中断：' + (e && e.message));
    chrome.kill();
    process.exit(2);
}
