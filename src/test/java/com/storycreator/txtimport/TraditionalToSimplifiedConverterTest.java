package com.storycreator.txtimport;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link TraditionalToSimplifiedConverter} 的单元测试。
 *
 * <p>守住三件事：繁体单字要换、有歧义的字要按词组保留、已经是简体的文本不能被改坏。
 */
class TraditionalToSimplifiedConverterTest {

    @Test
    void loadsDictionary() {
        assertThat(TraditionalToSimplifiedConverter.dictionarySize())
                .as("对照表应包含数千条单字 + 词组，否则说明资源没打进包")
                .isGreaterThan(4000);
    }

    @Test
    void convertsSingleTraditionalCharacters() {
        assertThat(TraditionalToSimplifiedConverter.toSimplified("這個人說話"))
                .isEqualTo("这个人说话");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("後來發現頭髮"))
                .isEqualTo("后来发现头发");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("房間裡的東西"))
                .isEqualTo("房间里的东西");
    }

    /**
     * 一个繁体字对应多个简体字的地方（乾/著/藉/覆…），必须按词组走，
     * 这也是对照表里那 400 多条「例外」存在的理由。
     */
    @Test
    void keepsAmbiguousWordsByPhrase() {
        assertThat(TraditionalToSimplifiedConverter.toSimplified("乾淨")).isEqualTo("干净");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("乾隆")).isEqualTo("乾隆");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("乾坤")).isEqualTo("乾坤");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("著名")).isEqualTo("著名");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("著作")).isEqualTo("著作");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("瞭解")).isEqualTo("了解");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("藉口")).isEqualTo("借口");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("回覆")).isEqualTo("回复");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("項鍊")).isEqualTo("项链");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("週末")).isEqualTo("周末");
        assertThat(TraditionalToSimplifiedConverter.toSimplified("徵兆")).isEqualTo("征兆");
    }

    @Test
    void convertsPhraseInRunningText() {
        String traditional = "他走進房裡，發現桌上擺著一本《乾隆王朝》，心裡想著：「這本書真有趣！」\n"
                + "乾淨的衣服掛在牆上，頭髮還有點濕。他瞭解到事情並不簡單，於是藉口離開。";
        assertThat(TraditionalToSimplifiedConverter.toSimplified(traditional))
                .isEqualTo("他走进房里，发现桌上摆着一本《乾隆王朝》，心里想着：「这本书真有趣！」\n"
                        + "干净的衣服挂在墙上，头发还有点湿。他了解到事情并不简单，于是借口离开。");
    }

    @Test
    void leavesSimplifiedTextUntouched() {
        String simplified = "第1章 开端\n他走进房间，看见桌上摆着一本书，心里想着：这本书真有趣。\n"
                + "干净的衣服挂在墙上，头发还有点湿。著名作家的著作摆在书架上。";
        assertThat(TraditionalToSimplifiedConverter.toSimplified(simplified)).isEqualTo(simplified);
    }

    @Test
    void keepsAsciiPunctuationEmojiAndLineBreaks() {
        String raw = "第1章\tABC-123\n「引號」，（）！？…—\n😀 emoji 保留\n\n";
        assertThat(TraditionalToSimplifiedConverter.toSimplified(raw))
                .as("只有汉字换字形，其余字符（含制表符、空行、emoji）一个不动")
                .isEqualTo("第1章\tABC-123\n「引号」，（）！？…—\n😀 emoji 保留\n\n");
    }

    @Test
    void handlesNullAndEmpty() {
        assertThat(TraditionalToSimplifiedConverter.toSimplified(null)).isNull();
        assertThat(TraditionalToSimplifiedConverter.toSimplified("")).isEmpty();
    }

    @Test
    void convertsLongTextFast() {
        String sentence = "他轉過身來，看著窗外的風景，心裡想著：「這一切都結束了嗎？」\n";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 2000; i++) {
            sb.append(sentence);
        }
        String raw = sb.toString();

        long start = System.nanoTime();
        String out = TraditionalToSimplifiedConverter.toSimplified(raw);
        long ms = (System.nanoTime() - start) / 1_000_000;

        assertThat(out).contains("转过身来").doesNotContain("轉過身", "看著窗");
        assertThat(ms).as("10 万字转换应在 1 秒内完成，实测 %d ms", ms).isLessThan(1000);
        assertThat(out.length()).isBetween(raw.length() * 9 / 10, raw.length() * 11 / 10);
    }
}
