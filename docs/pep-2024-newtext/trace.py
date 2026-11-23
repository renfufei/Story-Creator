# -*- coding: utf-8 -*-
"""追踪：新版各册的词，在旧版（2013 审定版）里原本属于哪一册。

用于回答「五年级的词怎么跑到四年级上册去了」，并量化下移 / 上移 / 全新。
"""
import os
from collections import defaultdict

OLD = '/Users/renfufei/GITHUB_ALL/Story-Creator/src/test/resources/learn/pep-words-source'
NEW = '/tmp/wm-newtext'

ORDER = ['pep-3-1', 'pep-3-2', 'pep-4-1', 'pep-4-2',
         'pep-5-1', 'pep-5-2', 'pep-6-1', 'pep-6-2']
LABEL = {'pep-3-1': '三上', 'pep-3-2': '三下', 'pep-4-1': '四上', 'pep-4-2': '四下',
         'pep-5-1': '五上', 'pep-5-2': '五下', 'pep-6-1': '六上', 'pep-6-2': '六下'}

# 旧版词 → 出现的册
old_index = defaultdict(list)
for bid in ORDER:
    with open(os.path.join(OLD, bid + '.txt'), encoding='utf-8') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if len(p) >= 2:
                old_index[p[0].lower()].append(bid)


def load_new(bid):
    out = []
    with open(os.path.join(NEW, bid + '.txt'), encoding='utf-8') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if len(p) >= 2:
                out.append(p[0])
    return out


for bid, newlabel in [('pep-4-1', '四年级上册'), ('pep-5-1', '五年级上册'), ('pep-6-1', '六年级上册')]:
    words = load_new(bid)
    idx_self = ORDER.index(bid)
    moved_down, moved_up, same, fresh = [], [], [], []
    for w in words:
        src = old_index.get(w.lower())
        if not src:
            fresh.append(w)
            continue
        # 取在旧版里最早出现的册
        first = min(ORDER.index(s) for s in src)
        if first == idx_self:
            same.append(w)
        elif first > idx_self:
            moved_down.append((w, LABEL[ORDER[first]]))
        else:
            moved_up.append((w, LABEL[ORDER[first]]))

    print('=' * 66)
    print(f'新版{newlabel}（{len(words)} 词）')
    print(f'  原位保留      {len(same):>3} 词')
    print(f'  从低年级上移  {len(moved_up):>3} 词')
    print(f'  从高年级下移  {len(moved_down):>3} 词  ← 「高年级词跑到这一册」')
    print(f'  旧版完全没有  {len(fresh):>3} 词  ← 真正的新增词汇')

    if moved_down:
        by = defaultdict(list)
        for w, s in moved_down:
            by[s].append(w)
        print('\n  下移明细：')
        for s in sorted(by, key=lambda x: ORDER.index([k for k, v in LABEL.items() if v == x][0])):
            print(f'    原 {s}: ' + '、'.join(by[s]))

    if moved_up:
        by = defaultdict(list)
        for w, s in moved_up:
            by[s].append(w)
        print('\n  上移明细：')
        for s in sorted(by):
            print(f'    原 {s}: ' + '、'.join(by[s]))
    print()
