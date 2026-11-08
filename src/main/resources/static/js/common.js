/**
 * Story-Creator 前端公共库（无框架依赖，配合 Bootstrap 5 使用）
 *
 * 提供：
 *   SC.api      —— Ajax 客户端（GET/POST/PUT/DELETE，自动 JSON 编解码与错误提示）
 *   SC.fmt      —— 格式化工具（时间、字数、字数区间）
 *   SC.volumeLabel —— 分卷展示文案（第N卷 卷标题），全站唯一口径，别再各写一份拼接
 *   SC.escape   —— HTML 转义（所有动态文本渲染前必须调用，防 XSS / 破版）
 *   SC.toast    —— 轻提示
 *   SC.confirm  —— 确认对话框（Promise）
 *   SC.skeleton —— 加载骨架 / 空状态 / 错误态
 *   SC.qs       —— 简易 DOM 查询
 *   SC.params   —— URL 查询参数
 *
 * 约定：
 *   1) 每个静态页先引 /js/common.js，再引 /js/nav.js，最后写页面自身的脚本。
 *   2) 所有后端请求走 /api/**，返回 JSON。
 *   3) 「无项目」灵感统一用 SC.NO_PROJECT_ID 判定，别在页面里写裸 0。
 */
(function (global) {
    'use strict';

    var SC = global.SC || (global.SC = {});

    /* ============================ 领域常量 ============================ */

    /**
     * 「未归属任何项目」的哨兵 project_id。
     *
     * <p>灵感允许不挂项目：「所有灵感」页可以直接新建一条还没归到任何项目里的灵感，
     * 后端用 0 表示（InspirationApiController.NO_PROJECT_ID，表上已去掉外键，见 V69 迁移）。
     * 列表 / 详情 / 编辑三处都要按它决定文案与链接，所以常量放公共库里，别各写一份裸 0。
     */
    SC.NO_PROJECT_ID = 0;

    /** 无项目灵感的展示名（与后端 AllInspirationsApiController.NO_PROJECT_TITLE 保持一致） */
    SC.NO_PROJECT_LABEL = '未归属项目';

    /** projectId 是否代表「没有项目」 */
    SC.isNoProject = function (pid) {
        return pid !== null && pid !== undefined && String(pid) === String(SC.NO_PROJECT_ID);
    };

    /* ============================ DOM 小工具 ============================ */

    SC.qs = function (sel, root) { return (root || document).querySelector(sel); };
    SC.qsa = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

    SC.params = function () {
        var out = {};
        var search = global.location.search || '';
        if (search.charAt(0) === '?') search = search.substring(1);
        if (!search) return out;
        search.split('&').forEach(function (kv) {
            if (!kv) return;
            var i = kv.indexOf('=');
            var k = i < 0 ? kv : kv.substring(0, i);
            var v = i < 0 ? '' : kv.substring(i + 1);
            out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
        });
        return out;
    };

    /* ============================ 格式化 ============================ */

    var HTML_ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

    /** HTML 转义，渲染任何后端文本前都要调用 */
    SC.escape = function (s) {
        if (s === null || s === undefined) return '';
        return String(s).replace(/[&<>"']/g, function (c) { return HTML_ESCAPE[c]; });
    };

    /** 保留换行的转义（用于 pre-wrap 容器） */
    SC.escapeNl = function (s) { return SC.escape(s).replace(/\n/g, '<br>'); };

    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };

    SC.fmt = {
        /** 后端 LocalDateTime / Instant 字符串 -> yyyy-MM-dd HH:mm */
        datetime: function (v) {
            if (!v) return '';
            var d = new Date(typeof v === 'string' && !/[TZ]/.test(v) ? v.replace(' ', 'T') : v);
            if (isNaN(d.getTime())) return String(v);
            return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
                ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        },
        date: function (v) {
            var s = SC.fmt.datetime(v);
            return s ? s.substring(0, 10) : '';
        },
        /** 超过 1 万显示「x.x万」 */
        words: function (n) {
            n = Number(n) || 0;
            if (n >= 10000) {
                var wan = n / 10000;
                return (n % 10000 === 0 ? Math.round(wan) : wan.toFixed(1)) + '万';
            }
            return String(n);
        },
        /** 文本摘要 */
        abbreviate: function (s, len) {
            s = (s === null || s === undefined) ? '' : String(s);
            len = len || 80;
            return s.length > len ? s.substring(0, len) + '…' : s;
        }
    };

    /* ============================ 分卷文案 ============================ */

    /**
     * 分卷展示文案的**唯一口径**：`第N卷 卷标题`。
     *
     * <h3>为什么需要一个统一函数</h3>
     * `volume_outlines.title` 在卷没被改过名时**本身就是「第N卷」**（见 VolumeService#createVolume
     * 的默认值），于是老代码各写各的，同一条数据被渲染成三种样子：
     * <ul>
     *   <li>`'第' + n + '卷' + ' ' + title` ⇒ 默认卷变成「第1卷 第1卷」（重复）</li>
     *   <li>只渲染 `title` ⇒ 改过名的卷变成「黑风淫薮」（卷号丢了，看不出是第几卷）</li>
     *   <li>只渲染 `'第' + n + '卷'` ⇒ 改过名的卷标题丢了</li>
     * </ul>
     *
     * <h3>规则</h3>
     * <ol>
     *   <li>卷号固定输出「第N卷」（N 来自 volumeNumber）</li>
     *   <li>标题先去掉与卷号重复的前缀（「第1卷」「第1卷：」「第1卷 ·」都剥掉）</li>
     *   <li>剥完没内容 ⇒ 退回故事弧线名 `arcName`（AI 生成的大纲里卷标题常常就是弧线名，
     *       而 title 还停在默认值，这是存量数据里最常见的情况）</li>
     *   <li>两者都没有 ⇒ 只留「第N卷」，不堆空格</li>
     * </ol>
     *
     * @example SC.volumeLabel({volumeNumber: 1, title: '第1卷', arcName: '黑风淫薮'}) // ⇒ 第1卷 黑风淫薮
     * @example SC.volumeLabel({volumeNumber: 2, title: '大闹皇宫与桃李山决战'})       // ⇒ 第2卷 大闹皇宫与桃李山决战
     * @example SC.volumeLabel(3)                                                    // ⇒ 第3卷
     */

    /** 标题里跟在卷号后面的分隔符（「第1卷：风起」「第1卷 · 风起」「第1卷-风起」） */
    var VOLUME_TITLE_SEP = /^[\s:：·・\-—－|｜]+/;

    /** 取卷号：兼容 {volumeNumber} / {volume} / 裸数字；非法值返回 0 */
    function volumeNumberOf(vol) {
        if (vol === null || vol === undefined) return 0;
        // 老数据没有分卷记录时，前端会造一个「全部章节」的假分组（大纲页 legacy 标记）：
        // 它压根不是第几卷，套上「第N卷」只会误导，所以按「无卷号」处理
        if (typeof vol === 'object' && vol.legacy) return 0;
        var raw = (typeof vol === 'object')
            ? (vol.volumeNumber !== undefined && vol.volumeNumber !== null ? vol.volumeNumber : vol.volume)
            : vol;
        var n = parseInt(raw, 10);
        return (n > 0) ? n : 0;
    }

    /** 卷号文案：'第N卷'；没有合法卷号时返回 ''（供「不需要卷号」的场景复用） */
    SC.volumeNo = function (vol) {
        var n = volumeNumberOf(vol);
        return n > 0 ? ('第' + n + '卷') : '';
    };

    /**
     * 只取「卷标题」部分（已去掉与卷号重复的前缀）。
     * 供「粗体卷号 + 灰字标题」这种两段式排版使用，与 {@link SC.volumeLabel} 同源。
     */
    SC.volumeTitle = function (vol) {
        if (vol === null || vol === undefined || typeof vol !== 'object') return '';
        var n = volumeNumberOf(vol);
        // 候选按优先级排：卷标题（可能是默认值）→ 接口另起的名字 → 故事弧线名
        var candidates = [vol.title, vol.volumeTitle, vol.arcName];
        for (var i = 0; i < candidates.length; i++) {
            var s = (candidates[i] === null || candidates[i] === undefined) ? '' : String(candidates[i]).trim();
            if (!s) continue;
            // 剥掉「第N卷」前缀：先按本卷卷号剥，再无条件兜底剥一次任意卷号
            // （卷被重排过 / 数据串号时，标题里带的是别的卷号，也不能留在文案里重复）
            if (n > 0) s = s.replace(new RegExp('^第\\s*' + n + '\\s*卷'), '');
            s = s.replace(/^第\s*\d+\s*卷/, '');
            s = s.replace(VOLUME_TITLE_SEP, '').replace(VOLUME_TITLE_SEP, '').trim();
            if (s) return s;
        }
        return '';
    };

    /** 完整文案：'第N卷 卷标题'（标题为空时只有 '第N卷'） */
    SC.volumeLabel = function (vol) {
        var no = SC.volumeNo(vol);
        var title = SC.volumeTitle(vol);
        if (!no) return title;          // 没有卷号（例如老数据的「全部章节」分组）就只显示标题
        return title ? (no + ' ' + title) : no;
    };

    /**
     * 只有卷号、没有卷对象时的查表版本：`SC.volumeLabelOf(volumes, 2)`。
     * 用在番外的「关联卷」这类只存了 volumeNumber 的地方。
     */
    SC.volumeLabelOf = function (volumes, volumeNumber) {
        var n = parseInt(volumeNumber, 10);
        if (!(n > 0)) return '';
        if (volumes && volumes.length) {
            for (var i = 0; i < volumes.length; i++) {
                if (volumeNumberOf(volumes[i]) === n) return SC.volumeLabel(volumes[i]);
            }
        }
        return '第' + n + '卷';
    };

    /* ============================ Toast ============================ */

    var toastHost = null;
    function ensureToastHost() {
        if (toastHost) return toastHost;
        toastHost = document.createElement('div');
        toastHost.className = 'sc-toast-host';
        document.body.appendChild(toastHost);
        return toastHost;
    }

    /**
     * SC.toast.show(message, type, ms)
     * type: info | success | warning | danger
     */
    SC.toast = {
        show: function (message, type, ms) {
            var el = document.createElement('div');
            el.className = 'sc-toast alert alert-' + (type || 'info') + ' shadow-sm';
            el.setAttribute('role', 'alert');
            el.textContent = message;
            ensureToastHost().appendChild(el);
            setTimeout(function () {
                el.classList.add('sc-toast-out');
                setTimeout(function () { el.remove(); }, 300);
            }, ms || 2600);
            return el;
        },
        success: function (m, ms) { return SC.toast.show(m, 'success', ms); },
        error: function (m, ms) { return SC.toast.show(m, 'danger', ms || 4000); },
        warn: function (m, ms) { return SC.toast.show(m, 'warning', ms); },
        info: function (m, ms) { return SC.toast.show(m, 'info', ms); }
    };

    /* ============================ Confirm ============================ */

    /**
     * SC.confirm({title, message, confirmText, cancelText, danger})
     * @returns Promise<boolean>
     */
    SC.confirm = function (opts) {
        if (typeof opts === 'string') opts = { message: opts };
        opts = opts || {};
        return new Promise(function (resolve) {
            var wrap = document.createElement('div');
            wrap.className = 'sc-modal-backdrop';
            wrap.innerHTML =
                '<div class="sc-modal card shadow-lg">' +
                '  <div class="card-body">' +
                '    <h6 class="card-title mb-2">' + SC.escape(opts.title || '请确认') + '</h6>' +
                '    <p class="text-muted mb-4" style="white-space:pre-wrap">' + SC.escape(opts.message || '') + '</p>' +
                '    <div class="d-flex justify-content-end gap-2">' +
                '      <button type="button" class="btn btn-sm btn-outline-secondary" data-act="cancel">' +
                SC.escape(opts.cancelText || '取消') + '</button>' +
                '      <button type="button" class="btn btn-sm ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-act="ok">' +
                SC.escape(opts.confirmText || '确定') + '</button>' +
                '    </div>' +
                '  </div>' +
                '</div>';
            var done = function (v) { wrap.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
            function onKey(e) { if (e.key === 'Escape') done(false); }
            wrap.addEventListener('click', function (e) {
                var act = e.target.getAttribute && e.target.getAttribute('data-act');
                if (act === 'ok') done(true);
                else if (act === 'cancel' || e.target === wrap) done(false);
            });
            document.addEventListener('keydown', onKey);
            document.body.appendChild(wrap);
            var ok = wrap.querySelector('[data-act="ok"]');
            if (ok) ok.focus();
        });
    };

    /** SC.prompt({title, message, value, placeholder}) -> Promise<string|null> */
    SC.prompt = function (opts) {
        if (typeof opts === 'string') opts = { title: opts };
        opts = opts || {};
        return new Promise(function (resolve) {
            var wrap = document.createElement('div');
            wrap.className = 'sc-modal-backdrop';
            wrap.innerHTML =
                '<div class="sc-modal card shadow-lg">' +
                '  <div class="card-body">' +
                '    <h6 class="card-title mb-2">' + SC.escape(opts.title || '请输入') + '</h6>' +
                (opts.message ? '<p class="text-muted small mb-2">' + SC.escape(opts.message) + '</p>' : '') +
                '    <input type="text" class="form-control form-control-sm mb-3" data-act="input" value="' +
                SC.escape(opts.value || '') + '" placeholder="' + SC.escape(opts.placeholder || '') + '">' +
                '    <div class="d-flex justify-content-end gap-2">' +
                '      <button type="button" class="btn btn-sm btn-outline-secondary" data-act="cancel">取消</button>' +
                '      <button type="button" class="btn btn-sm btn-primary" data-act="ok">确定</button>' +
                '    </div>' +
                '  </div>' +
                '</div>';
            var input = wrap.querySelector('[data-act="input"]');
            var done = function (v) { wrap.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
            function submit() { var v = input.value.trim(); done(v ? v : null); }
            function onKey(e) {
                if (e.key === 'Escape') done(null);
                else if (e.key === 'Enter') submit();
            }
            wrap.addEventListener('click', function (e) {
                var act = e.target.getAttribute && e.target.getAttribute('data-act');
                if (act === 'ok') submit();
                else if (act === 'cancel' || e.target === wrap) done(null);
            });
            document.addEventListener('keydown', onKey);
            document.body.appendChild(wrap);
            input.focus();
            input.select();
        });
    };

    /* ============================ 状态块（加载/空/错误） ============================ */

    SC.skeleton = {
        /** 加载中骨架，rows 行 */
        loading: function (rows) {
            rows = rows || 3;
            var s = '<div class="sc-loading">';
            for (var i = 0; i < rows; i++) s += '<div class="sc-loading-row"></div>';
            return s + '</div>';
        },
        empty: function (text, icon) {
            return '<div class="text-center py-5 text-muted">' +
                '<i class="bi ' + (icon || 'bi-inbox') + '" style="font-size:3rem"></i>' +
                '<p class="mt-3 mb-0">' + SC.escape(text || '暂无数据') + '</p></div>';
        },
        error: function (text) {
            return '<div class="alert alert-danger">' + SC.escape(text || '加载失败') + '</div>';
        }
    };

    /* ============================ Ajax ============================ */

    function buildUrl(url) { return url; }

    async function request(method, url, body, opts) {
        opts = opts || {};
        var init = { method: method, credentials: 'same-origin', headers: {} };
        if (body !== undefined && body !== null) {
            if (body instanceof FormData) {
                init.body = body;                       // 让浏览器自动设置 boundary
            } else if (typeof body === 'string' && opts.form) {
                init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
                init.body = body;
            } else {
                init.headers['Content-Type'] = 'application/json';
                init.body = JSON.stringify(body);
            }
        }
        var res;
        try {
            res = await fetch(buildUrl(url), init);
        } catch (e) {
            if (!opts.silent) SC.toast.error('网络请求失败，请检查服务是否已启动');
            throw e;
        }
        if (!res.ok) {
            var msg = res.status + ' ' + res.statusText;
            try {
                var ct = res.headers.get('content-type') || '';
                if (ct.indexOf('application/json') >= 0) {
                    var j = await res.json();
                    msg = j.message || j.error || j.msg || msg;
                } else {
                    var t = await res.text();
                    if (t) msg = t.length > 300 ? t.substring(0, 300) + '…' : t;
                }
            } catch (ignore) { /* 保留默认 msg */ }
            if (!opts.silent) SC.toast.error(msg);
            var err = new Error(msg);
            err.status = res.status;
            throw err;
        }
        if (res.status === 204) return null;
        var ct2 = res.headers.get('content-type') || '';
        if (ct2.indexOf('application/json') >= 0) return res.json();
        return res.text();
    }

    function withQuery(url, params) {
        if (!params) return url;
        var parts = [];
        Object.keys(params).forEach(function (k) {
            var v = params[k];
            if (v === null || v === undefined || v === '') return;
            parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
        });
        if (!parts.length) return url;
        return url + (url.indexOf('?') >= 0 ? '&' : '?') + parts.join('&');
    }

    /** 对象 -> application/x-www-form-urlencoded 字符串 */
    function toForm(obj) {
        return Object.keys(obj || {}).map(function (k) {
            return encodeURIComponent(k) + '=' + encodeURIComponent(obj[k] === null || obj[k] === undefined ? '' : obj[k]);
        }).join('&');
    }

    SC.api = {
        get: function (url, params, opts) { return request('GET', withQuery(url, params), null, opts); },
        del: function (url, opts) { return request('DELETE', url, null, opts); },
        post: function (url, body, opts) { return request('POST', url, body, opts); },
        put: function (url, body, opts) { return request('PUT', url, body, opts); },
        /** 表单方式 POST（部分老接口用 @RequestParam） */
        postForm: function (url, obj, opts) {
            return request('POST', url, toForm(obj), Object.assign({ form: true }, opts || {}));
        },
        request: request,
        withQuery: withQuery,
        toForm: toForm
    };

    /* ============================ 事件绑定小助手 ============================ */

    /** 事件委托：SC.on(root, 'click', '.btn-del', handler) */
    SC.on = function (root, type, selector, handler) {
        (root || document).addEventListener(type, function (e) {
            var t = e.target.closest(selector);
            if (t && (root || document).contains(t)) handler.call(t, e, t);
        });
    };

})(window);
