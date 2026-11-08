function workflowProofreadingMixin() {
    return {
        proofreadData: [],
        proofreadVolumeGroups: [],
        proofreadStreaming: null,
        proofreadLoaded: false,
        proofreadExpandedChapter: null,
        proofreadFixGenerating: false,
        proofreadFixChapterNum: 0,
        proofreadFixDraft: '',
        proofreadFixContent: '',
        proofreadFixPreviews: {},
        replacePairs: [{oldText:'',newText:''},{oldText:'',newText:''},{oldText:'',newText:''},{oldText:'',newText:''},{oldText:'',newText:''}],
        globalReplaceLog: [],
        globalReplacing: false,

        setupProofreadStreamEvents(eventSource) {
            eventSource.addEventListener('proofread-section', (e) => {
                const match = e.data.match(/\[\[PROOFREAD:CHAPTER:(\d+):(\w+)\]\]/);
                if (match) {
                    this.proofreadStreaming = {
                        chapterNumber: parseInt(match[1]),
                        substep: match[2]
                    };
                    this.proofreadFixGenerating = false;
                }
            });

            eventSource.addEventListener('proofread-fix-section', (e) => {
                const match = e.data.match(/\[\[PROOFREAD_FIX:CHAPTER:(\d+)\]\]/);
                if (match) {
                    const chNum = parseInt(match[1]);
                    this.proofreadStreaming = {
                        chapterNumber: chNum,
                        substep: 'FIX'
                    };
                    this.proofreadFixGenerating = true;
                    this.proofreadFixChapterNum = chNum;
                    this.proofreadFixContent = '';
                }
            });

            eventSource.addEventListener('token', (e) => {
                this.generatedContent += e.data;
                if (this.proofreadFixGenerating) {
                    this.proofreadFixContent += e.data;
                }
            });

            eventSource.addEventListener('done', () => {
                this.generating = false;
                this.proofreadStreaming = null;
                this.proofreadFixGenerating = false;
                this.currentEventSource = null;
                this.stopElapsedTimer();
                eventSource.close();
                this.loadProofreadData();
            });

            eventSource.addEventListener('stopped', () => {
                this.generating = false;
                this.proofreadStreaming = null;
                this.proofreadFixGenerating = false;
                this.currentEventSource = null;
                this.stopElapsedTimer();
                eventSource.close();
                this.loadProofreadData();
            });

            eventSource.addEventListener('error', (e) => {
                this.generating = false;
                this.proofreadStreaming = null;
                this.currentEventSource = null;
                this.stopElapsedTimer();
                if (e.data) alert('校对出错: ' + e.data);
                eventSource.close();
            });

            eventSource.onerror = () => {
                this.currentEventSource = null;
                eventSource.close();
            };
        },

        loadProofreadData() {
            fetch(`/projects/${this.projectId}/proofreading/data`)
                .then(checkResponse)
                .then(data => {
                    this.proofreadData = data;
                    this.proofreadLoaded = true;
                    this._rebuildProofreadVolumeGroups();
                })
                .catch(err => console.error('Failed to load proofreading data:', err));
        },

        _rebuildProofreadVolumeGroups() {
            if (!this._volumeMeta || this._volumeMeta.length === 0) {
                this.proofreadVolumeGroups = [];
                return;
            }
            let firstIncompleteFound = false;
            this.proofreadVolumeGroups = this._volumeMeta.map(vol => {
                const chapters = Array.isArray(vol.chapterNumbers)
                    ? this.proofreadData.filter(ch => vol.chapterNumbers.indexOf(ch.chapterNumber) >= 0)
                    : this.proofreadData.filter(
                        ch => ch.chapterNumber >= vol.chapterStart && ch.chapterNumber <= vol.chapterEnd
                    );
                const hasIncomplete = chapters.some(ch =>
                    ch.proofreadStatus !== 'GENERATED' && ch.proofreadStatus !== 'CONFIRMED'
                );
                let expanded = false;
                if (!firstIncompleteFound && hasIncomplete) {
                    expanded = true;
                    firstIncompleteFound = true;
                }
                return {
                    volumeNumber: vol.volumeNumber,
                    title: vol.title,
                    // 与写作/润色页同源：卷标题为默认值时由统一文案退回故事弧线名
                    arcName: vol.arcName,
                    chapterStart: vol.chapterStart,
                    chapterEnd: vol.chapterEnd,
                    // 计划区间（chapter_outlines）：卷头「(第1-30章)」用它，别用正文侧算出来的 chapterStart/End
                    plannedStart: vol.plannedStart,
                    plannedEnd: vol.plannedEnd,
                    plannedCount: vol.plannedCount,
                    expanded: expanded,
                    chapters: chapters
                };
            });
            if (!firstIncompleteFound) {
                for (let i = this.proofreadVolumeGroups.length - 1; i >= 0; i--) {
                    if (this.proofreadVolumeGroups[i].chapters.length > 0) {
                        this.proofreadVolumeGroups[i].expanded = true;
                        break;
                    }
                }
            }
        },

        proofreadVolumeSummaryLabel(vol) {
            // 分母用「本卷应有章数」（计划 vs 实有取大者），否则只写到 4 章时会变成「0/4 已校对」
            const total = this.volumeTotalCount(vol);
            if (total === 0) return '';
            const done = vol.chapters.filter(ch =>
                ch.proofreadStatus === 'GENERATED' || ch.proofreadStatus === 'CONFIRMED'
            ).length;
            return done + '/' + total + ' 已校对';
        },

        getSubstepLabel(substep) {
            const labels = {
                'PLOT_SUMMARY': '情节提取',
                'CHARACTER_CHECK': '角色校正',
                'CONSISTENCY': '一致性检查',
                'CONTINUITY': '衔接检查',
                'FORESHADOWING': '伏笔追踪',
                'FIX': '精修正文'
            };
            return labels[substep] || substep;
        },

        parseJson(str) {
            if (!str) return [];
            try {
                let cleaned = str.trim();
                if (cleaned.startsWith('```')) {
                    cleaned = cleaned.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
                }
                const parsed = JSON.parse(cleaned);
                return Array.isArray(parsed) ? parsed : [];
            } catch (e) { return []; }
        },

        proofreadCompletedCount() {
            return this.proofreadData.filter(d => d.proofreadStatus === 'GENERATED' || d.proofreadStatus === 'CONFIRMED').length;
        },

        proofreadFixChapter(num) {
            this.proofreadFixGenerating = true;
            this.proofreadFixChapterNum = num;
            this.proofreadFixContent = '';
            const { [num]: _, ...restFix } = this.proofreadFixPreviews;
            this.proofreadFixPreviews = restFix;
            const item = this.proofreadData.find(d => d.chapterNumber === num);
            if (item) item.proofreadFixStatus = 'GENERATING';
            // Fetch draft content first, then open SSE to avoid race condition
            fetch(`/projects/${this.projectId}/chapters/${num}/content`)
                .then(r => { if (!r.ok) throw new Error('请求失败'); return r.json(); })
                .then(data => {
                    this.proofreadFixDraft = data.content || '';
                    const eventSource = new EventSource(`/projects/${this.projectId}/proofread-fix/${num}`);
                    eventSource.addEventListener('token', (e) => {
                        this.proofreadFixContent += e.data;
                    });
                    eventSource.addEventListener('done', () => {
                        this.proofreadFixGenerating = false;
                        eventSource.close();
                        this.loadProofreadData();
                        this.loadChapterList();
                    });
                    eventSource.addEventListener('error', (e) => {
                        this.proofreadFixGenerating = false;
                        eventSource.close();
                        if (e.data) alert('精修出错: ' + e.data);
                    });
                    eventSource.onerror = () => {
                        this.proofreadFixGenerating = false;
                        eventSource.close();
                    };
                })
                .catch(err => {
                    this.proofreadFixGenerating = false;
                    alert('获取章节内容失败: ' + err.message);
                });
        },

        previewProofreadFix(num) {
            this.toggleProofreadPreview(num);
        },

        /* ===== 精修前后预览（面板与扩写/润色共用 js/compare-panel.js） ===== */

        toggleProofreadPreview(num) {
            if (this.proofreadFixPreviews[num]) {
                this.closeProofreadPreview(num);
                return;
            }
            fetch(`/projects/${this.projectId}/chapters/${num}/content`)
                .then(checkResponse)
                .then(data => {
                    this._setProofreadPreview(num, data.contentBeforeFix || '', data.content || '');
                })
                .catch(err => alert('加载精修结果失败: ' + err));
        },

        _setProofreadPreview(num, beforeText, afterText, highlight) {
            const prev = this.proofreadFixPreviews[num];
            const hl = highlight === undefined
                ? (prev && prev.highlight !== undefined ? prev.highlight : true)
                : highlight;
            // 重新拉取/重算时保留「同步滚动」的开关状态（默认开）
            const ss = prev && prev.syncScroll !== undefined ? prev.syncScroll : true;
            const b = beforeText || '';
            const a = afterText || '';
            const pair = SCCmp.preparePair(b, a, { highlight: hl, syncScroll: ss });
            this.proofreadFixPreviews = {
                ...this.proofreadFixPreviews,
                [num]: Object.assign({ draft: b, content: a }, pair)
            };
        },

        closeProofreadPreview(num) {
            const { [num]: _, ...rest } = this.proofreadFixPreviews;
            this.proofreadFixPreviews = rest;
        },

        openGlobalReplace() {
            this.globalReplaceLog = [];
            this.globalReplacing = false;
            new bootstrap.Modal(document.getElementById('globalReplaceModal')).show();
        },

        executeGlobalReplace() {
            // ★「替换为」留空 = 删除左边匹配到的内容。右边为 null / undefined 时必须发**空字符串**：
            //   URLSearchParams 会把 null 字符串化成字面量 "null"，正文里就真出现这四个字母。
            //   左边为空/纯空白的行不参与替换（保持"有效对"口径）。
            const validPairs = this.replacePairs
                .map(p => ({
                    oldText: p.oldText == null ? '' : String(p.oldText),
                    newText: p.newText == null ? '' : String(p.newText)
                }))
                .filter(p => p.oldText.trim() !== '');
            if (validPairs.length === 0) {
                alert('请至少输入一对替换文本');
                return;
            }
            this.globalReplacing = true;
            this.globalReplaceLog = ['开始执行全局替换...'];

            const params = new URLSearchParams();
            validPairs.forEach(p => {
                params.append('oldTexts', p.oldText);
                params.append('newTexts', p.newText);
            });

            const es = new EventSource(`/projects/${this.projectId}/global-replace?${params.toString()}`);
            es.addEventListener('progress', (e) => {
                this.globalReplaceLog.push(e.data);
            });
            es.addEventListener('done', (e) => {
                this.globalReplaceLog.push(e.data);
                this.globalReplacing = false;
                es.close();
                this.loadChapterList();
                this.loadCharacterList();
                if (this.currentStep === 'PROOFREADING') this.loadProofreadData();
            });
            es.addEventListener('error', (e) => {
                if (e.data) this.globalReplaceLog.push('错误: ' + e.data);
                this.globalReplacing = false;
                es.close();
            });
            es.onerror = () => {
                if (this.globalReplacing) {
                    this.globalReplaceLog.push('连接断开');
                    this.globalReplacing = false;
                }
                es.close();
            };
        }
    };
}
