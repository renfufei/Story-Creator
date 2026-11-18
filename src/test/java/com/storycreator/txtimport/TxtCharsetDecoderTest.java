package com.storycreator.txtimport;

import org.junit.jupiter.api.Test;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link TxtCharsetDecoder} 的单元测试：繁体书常见 Big5 / GBK 编码，
 * 认错了就是满屏乱码，「繁体转简体」也就白勾了。
 */
class TxtCharsetDecoderTest {

    private static final String TRADITIONAL = "第一章 繁體中文測試\n他轉過身來看著窗外。";
    private static final String SIMPLIFIED = "第一章 简体中文测试\n他转过身来看着窗外。";

    @Test
    void decodesUtf8() {
        assertThat(TxtCharsetDecoder.decode(TRADITIONAL.getBytes(StandardCharsets.UTF_8), true).text())
                .isEqualTo(TRADITIONAL);
        assertThat(TxtCharsetDecoder.decode(TRADITIONAL.getBytes(StandardCharsets.UTF_8), true).charset())
                .isEqualTo("UTF-8");
    }

    @Test
    void stripsUtf8Bom() {
        byte[] body = TRADITIONAL.getBytes(StandardCharsets.UTF_8);
        byte[] withBom = new byte[body.length + 3];
        withBom[0] = (byte) 0xEF;
        withBom[1] = (byte) 0xBB;
        withBom[2] = (byte) 0xBF;
        System.arraycopy(body, 0, withBom, 3, body.length);

        TxtCharsetDecoder.DecodedText decoded = TxtCharsetDecoder.decode(withBom, false);
        assertThat(decoded.text()).as("BOM 不能留在正文开头").isEqualTo(TRADITIONAL);
        assertThat(decoded.charset()).isEqualTo("UTF-8");
    }

    @Test
    void decodesUtf16WithBom() {
        byte[] le = TRADITIONAL.getBytes(StandardCharsets.UTF_16LE);
        byte[] withBom = new byte[le.length + 2];
        withBom[0] = (byte) 0xFF;
        withBom[1] = (byte) 0xFE;
        System.arraycopy(le, 0, withBom, 2, le.length);

        TxtCharsetDecoder.DecodedText decoded = TxtCharsetDecoder.decode(withBom, false);
        assertThat(decoded.text()).isEqualTo(TRADITIONAL);
        assertThat(decoded.charset()).isEqualTo("UTF-16LE");
    }

    @Test
    void decodesBig5WhenTraditionalPreferred() {
        Charset big5 = Charset.forName("Big5");
        TxtCharsetDecoder.DecodedText decoded =
                TxtCharsetDecoder.decode(TRADITIONAL.getBytes(big5), true);

        assertThat(decoded.text()).isEqualTo(TRADITIONAL);
        assertThat(decoded.charset()).startsWith("Big5");
    }

    @Test
    void decodesGb18030WhenNotTraditional() {
        Charset gb = Charset.forName("GB18030");
        TxtCharsetDecoder.DecodedText decoded =
                TxtCharsetDecoder.decode(SIMPLIFIED.getBytes(gb), false);

        assertThat(decoded.text()).isEqualTo(SIMPLIFIED);
        assertThat(decoded.charset()).isEqualTo("GB18030");
    }

    @Test
    void asciiStaysUtf8() {
        TxtCharsetDecoder.DecodedText decoded =
                TxtCharsetDecoder.decode("Chapter 1\nhello".getBytes(StandardCharsets.US_ASCII), true);
        assertThat(decoded.charset()).isEqualTo("UTF-8");
        assertThat(decoded.text()).isEqualTo("Chapter 1\nhello");
    }

    @Test
    void emptyInputIsSafe() {
        TxtCharsetDecoder.DecodedText decoded = TxtCharsetDecoder.decode(new byte[0], true);
        assertThat(decoded.text()).isEmpty();
    }
}
