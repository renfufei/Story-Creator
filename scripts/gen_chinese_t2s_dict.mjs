#!/usr/bin/env node
/**
 * 生成繁体→简体对照表：src/main/resources/chinese/t2s-dictionary.txt
 *
 * 为什么要「生成」而不是直接引一个库：
 *   - opencc4j（Java 版 OpenCC）默认转换把「乾淨」变成「乾净」（多候选取错了第一个），
 *     也不处理「著 → 着」，小说正文里一眼就能看出来；
 *   - 不想为一个功能把 heaven / nlp-common 拖进依赖。
 * 所以这里以「OpenCC 官方字典 + opencc-js 的 tw→cn 结果」为基准，生成一张 43KB 的自带对照表，
 * 运行时由 {@code TraditionalToSimplifiedConverter} 做前缀树最长匹配。
 *
 * 表是怎么来的（也就是本脚本做的事）：
 *   1. 候选键：OpenCC TSCharacters 的全部单字 + TSPhrases 的词组 + t2cn 各字典块里的键；
 *      词组再补一份「繁体写法」变体（藉着 / 藉著 是两个码位，字典里只收了一种）；
 *   2. 用 oracle 逐个转换候选键；
 *   3. **只保留与「逐字直译」结果不同的词组** —— 这些才是真正需要例外的（乾隆/名著/藉口…），
 *      其余靠单字表就够，省体积也少出错。
 *
 * 依赖（脚本会自己下载到临时目录）：
 *   - opencc-js（npm）：提供 oracle（from: 'tw', to: 'cn'）
 *   - opencc4j（maven central）：只用来取 data/dictionary/TSCharacters.txt、TSPhrases.txt 当候选集
 *
 * 用法：node scripts/gen_chinese_t2s_dict.mjs [--check]
 *   --check  只生成到临时文件并与仓库里的表对比，不覆盖（用于确认生成结果可复现）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = path.join(ROOT, 'src/main/resources/chinese/t2s-dictionary.txt');
const OPENCC4J_VERSION = '1.14.0';
const CHECK_ONLY = process.argv.includes('--check');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-t2s-'));
console.log('临时目录：' + work);

function log(step) { console.log('· ' + step); }

// 1) opencc-js（oracle）
log('下载 opencc-js …');
const tarball = execFileSync('npm', ['pack', 'opencc-js@latest', '--silent'], {
    cwd: work, encoding: 'utf8'
}).trim().split('\n').pop();
execFileSync('tar', ['xzf', tarball], { cwd: work });
const UMD = path.join(work, 'package/dist/umd');
const oracle = (await import(path.join(UMD, 't2cn.js'))).default.Converter({ from: 'tw', to: 'cn' });
const toTrad = (await import(path.join(UMD, 'cn2t.js'))).default.Converter({ from: 'cn', to: 'tw' });

// 2) opencc4j 里的 OpenCC 原版字典（候选集）
log('下载 opencc4j 的字典 …');
const jar = path.join(work, 'opencc4j.jar');
execFileSync('curl', ['-sSL', '-o', jar,
    `https://repo1.maven.org/maven2/com/github/houbb/opencc4j/${OPENCC4J_VERSION}/opencc4j-${OPENCC4J_VERSION}.jar`]);
execFileSync('unzip', ['-o', '-q', jar, 'data/dictionary/TSCharacters.txt', 'data/dictionary/TSPhrases.txt',
    '-d', work]);
const DICT = path.join(work, 'data/dictionary');
const readLines = (f) => fs.readFileSync(path.join(DICT, f), 'utf8').split('\n').filter(Boolean);

// 3) 单字候选
const charSet = new Set();
for (const line of readLines('TSCharacters.txt')) {
    const k = line.split('\t')[0];
    if (k.length === 1) charSet.add(k);
}

// t2cn.js 里的字典块（键里有些字 TSCharacters 没有，比如兼容区、异体字）
const raw = fs.readFileSync(path.join(UMD, 't2cn.js'), 'utf8');
const blocks = [];
for (const m of raw.matchAll(/([A-Za-z_$][\w$]*)="/g)) {
    const st = m.index + m[0].length;
    const en = raw.indexOf('"', st);
    if (en - st > 100) blocks.push(raw.slice(st, en));
}
for (const b of blocks) {
    for (const ch of b) if (/\p{Script=Han}/u.test(ch)) charSet.add(ch);
}

const charMap = new Map();
for (const c of charSet) {
    const out = oracle(c);
    if (out && out !== c) charMap.set(c, out);
}
const applyChars = (s) => [...s].map((c) => charMap.get(c) || c).join('');

// 4) 词组候选（含繁体写法变体）
const phraseCand = new Set();
for (const line of readLines('TSPhrases.txt')) {
    const k = line.split('\t')[0];
    if (k.length > 1) phraseCand.add(k);
}
for (const b of blocks) {
    for (const e of b.split('|')) {
        const k = e.split(' ')[0];
        if (k && k.length > 1 && k.length <= 12) phraseCand.add(k);
    }
}
for (const k of [...phraseCand]) {
    const t = toTrad(k);
    if (t && t.length > 1 && t.length <= 12) phraseCand.add(t);
}

// 5) 只留「逐字直译会错」的词组
const phraseMap = new Map();
for (const k of phraseCand) {
    const out = oracle(k);
    if (!out) continue;
    if (out !== applyChars(k)) phraseMap.set(k, out);
}

// 6) 输出
const lines = [
    '# 繁体→简体 对照表（生成物，勿手改；重新生成见 scripts/gen_chinese_t2s_dict.mjs）',
    '# 候选集来自 OpenCC 官方字典（TSCharacters / TSPhrases，Apache-2.0），',
    '# 逐条用 opencc-js 的 tw→cn 结果校准；只收录「与逐字直译不同」的词组例外。',
    '# 格式：繁体<TAB>简体；词组在前（按长度降序），单字在后。'
];
const phrases = [...phraseMap.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
for (const k of phrases) lines.push(k + '\t' + phraseMap.get(k));
for (const [k, v] of [...charMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) lines.push(k + '\t' + v);
const text = lines.join('\n') + '\n';

console.log(`单字 ${charMap.size} 条，词组例外 ${phraseMap.size} 条，共 ${text.length} 字节`);

if (CHECK_ONLY) {
    const old = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
    const same = old.replace(/^#[^\n]*\n/gm, '') === text.replace(/^#[^\n]*\n/gm, '');
    console.log(same ? '与仓库里的表一致（可复现）' : '与仓库里的表不一致（仅注释差异以外还有内容差异）');
    process.exitCode = same ? 0 : 1;
} else {
    fs.writeFileSync(TARGET, text);
    console.log('已写入 ' + TARGET);
}

fs.rmSync(work, { recursive: true, force: true });
