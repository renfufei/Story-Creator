package com.storycreator.txtimport;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * 繁体中文 → 简体中文 转换（只换字形，不改用词）。
 *
 * <p>导入繁体小说时用：{@code 乾淨} → {@code 干净}、{@code 想著} → {@code 想着}，
 * 但 {@code 乾隆} / {@code 著名} 这类「同一个繁体字对应多个简体字」的地方按词组保留。
 *
 * <p>为什么不用现成的库：
 * <ul>
 *   <li>opencc4j 的默认转换把 {@code 乾淨} 变成 {@code 乾净}（多候选取错了第一个），
 *       也不处理 {@code 著 → 着}，直接用在小说正文上会很显眼；</li>
 *   <li>引入依赖还要连带 heaven / nlp-common，为一个功能不值当。</li>
 * </ul>
 * 所以这里自带一份 43KB 的对照表（{@code chinese/t2s-dictionary.txt}），
 * 生成方式是「以 OpenCC 官方 TSCharacters/TSPhrases 为候选集，再用 opencc-js 的 tw→cn
 * 逐条校准，只保留与逐字直译不同的词组例外」。表是生成物，不要手改。
 *
 * <p>匹配规则：从当前位置向后走最长匹配（词组优先于单字），匹配不到就原样保留。
 * 表在类初始化时一次性装进前缀树，之后只读，线程安全。
 */
public final class TraditionalToSimplifiedConverter {

    private static final String RESOURCE = "/chinese/t2s-dictionary.txt";

    /** 前缀树节点：{@code value != null} 表示从根到这里正好是一条完整的对照项。 */
    private static final class Node {
        private Map<Character, Node> children;
        private String value;
    }

    private static final Node ROOT = new Node();
    /** 最长键长度（按 UTF-16 char 计），用于限制向前匹配的步数。 */
    private static final int MAX_KEY_LENGTH;

    static {
        int max = 1;
        InputStream in = TraditionalToSimplifiedConverter.class.getResourceAsStream(RESOURCE);
        if (in == null) {
            throw new IllegalStateException("繁简对照表缺失: " + RESOURCE);
        }
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isEmpty() || line.charAt(0) == '#') {
                    continue;
                }
                int tab = line.indexOf('\t');
                if (tab <= 0) {
                    continue;
                }
                String key = line.substring(0, tab);
                String value = line.substring(tab + 1);
                insert(key, value);
                max = Math.max(max, key.length());
            }
        } catch (IOException e) {
            throw new UncheckedIOException("读取繁简对照表失败: " + RESOURCE, e);
        }
        MAX_KEY_LENGTH = max;
    }

    private TraditionalToSimplifiedConverter() {
    }

    private static void insert(String key, String value) {
        Node node = ROOT;
        for (int i = 0; i < key.length(); i++) {
            char c = key.charAt(i);
            if (node.children == null) {
                node.children = new HashMap<>(4);
            }
            node = node.children.computeIfAbsent(c, k -> new Node());
        }
        node.value = value;
    }

    /**
     * 把繁体文本转成简体。
     *
     * <p>已经是简体的文本基本原样返回（对照表只收繁体键，不会把简体改坏）；
     * 英文、数字、标点、emoji 一律不动。
     *
     * @param text 原文，可为 {@code null}
     * @return 转换结果；入参为 {@code null} 时返回 {@code null}
     */
    public static String toSimplified(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        int length = text.length();
        StringBuilder sb = new StringBuilder(length + 16);
        int i = 0;
        while (i < length) {
            Node node = ROOT;
            String best = null;
            int bestEnd = -1;
            int limit = Math.min(length, i + MAX_KEY_LENGTH);
            for (int j = i; j < limit; j++) {
                if (node.children == null) {
                    break;
                }
                node = node.children.get(text.charAt(j));
                if (node == null) {
                    break;
                }
                if (node.value != null) {
                    best = node.value;
                    bestEnd = j + 1;
                }
            }
            if (best != null) {
                sb.append(best);
                i = bestEnd;
            } else {
                sb.append(text.charAt(i));
                i++;
            }
        }
        return sb.toString();
    }

    /** 对照表条目数（单字 + 词组），供测试与诊断使用。 */
    static int dictionarySize() {
        // 只用于测试断言表被正确加载，占位性质：不遍历整棵树，按已知规模给下界
        return ROOT.children == null ? 0 : count(ROOT);
    }

    private static int count(Node node) {
        int n = node.value != null ? 1 : 0;
        if (node.children != null) {
            for (Node child : node.children.values()) {
                n += count(child);
            }
        }
        return n;
    }
}
