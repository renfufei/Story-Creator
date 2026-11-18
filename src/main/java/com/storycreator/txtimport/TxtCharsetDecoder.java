package com.storycreator.txtimport;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 判断上传的 TXT 用的是什么编码，并解码成字符串。
 *
 * <p>原来固定按 UTF-8 解，繁体的书一旦是 Big5 / GBK 编码就是满屏乱码 —— 用户在页面上勾了
 * 「繁体转简体」也只会把乱码送去转换，看起来像功能没生效。所以这里先认编码：
 *
 * <ol>
 *   <li>有 BOM 就按 BOM（UTF-8 / UTF-16LE / UTF-16BE），并去掉 BOM；</li>
 *   <li>按严格 UTF-8 解一次，成功就用 UTF-8（绝大多数文件走到这里）；</li>
 *   <li>失败再按候选表逐个尝试，取第一个「能完整解码」的：
 *       勾了繁体转简体就优先 Big5（含 HKSCS），否则优先 GB18030。</li>
 * </ol>
 *
 * <p>注意这是启发式而不是万能探测：Big5 与 GB18030 的字节区间有重叠，
 * 谁都能"解成功"时只能按上面的偏好取舍，所以偏好由调用方（勾选框）给出。
 */
public final class TxtCharsetDecoder {

    /** 解码结果：正文 + 实际用的编码名（回显给前端，便于用户判断文件是否识别对）。 */
    public record DecodedText(String text, String charset) {
    }

    private static final List<Charset> TRADITIONAL_FIRST = candidates("Big5-HKSCS", "Big5", "GB18030");
    private static final List<Charset> MAINLAND_FIRST = candidates("GB18030", "Big5-HKSCS", "Big5");

    private TxtCharsetDecoder() {
    }

    private static List<Charset> candidates(String... names) {
        List<Charset> list = new ArrayList<>(names.length);
        for (String name : names) {
            if (Charset.isSupported(name)) {
                list.add(Charset.forName(name));
            }
        }
        return List.copyOf(list);
    }

    /**
     * @param raw               文件原始字节
     * @param preferTraditional 是否优先按繁体（Big5）解释 —— 用户在页面上勾了「繁体转简体」时为 true
     */
    public static DecodedText decode(byte[] raw, boolean preferTraditional) {
        if (raw == null || raw.length == 0) {
            return new DecodedText("", "UTF-8");
        }
        DecodedText bom = decodeByBom(raw);
        if (bom != null) {
            return bom;
        }
        String utf8 = tryDecode(raw, StandardCharsets.UTF_8);
        if (utf8 != null) {
            return new DecodedText(utf8, "UTF-8");
        }
        for (Charset charset : (preferTraditional ? TRADITIONAL_FIRST : MAINLAND_FIRST)) {
            String text = tryDecode(raw, charset);
            if (text != null) {
                return new DecodedText(text, charset.name());
            }
        }
        // 谁都解不干净：退回 UTF-8 的宽松解，至少别整条链路失败（旧行为）
        return new DecodedText(new String(raw, StandardCharsets.UTF_8), "UTF-8");
    }

    private static DecodedText decodeByBom(byte[] raw) {
        if (raw.length >= 3
                && (raw[0] & 0xFF) == 0xEF && (raw[1] & 0xFF) == 0xBB && (raw[2] & 0xFF) == 0xBF) {
            return new DecodedText(new String(raw, 3, raw.length - 3, StandardCharsets.UTF_8), "UTF-8");
        }
        if (raw.length >= 2 && (raw[0] & 0xFF) == 0xFF && (raw[1] & 0xFF) == 0xFE) {
            return new DecodedText(new String(raw, 2, raw.length - 2, StandardCharsets.UTF_16LE), "UTF-16LE");
        }
        if (raw.length >= 2 && (raw[0] & 0xFF) == 0xFE && (raw[1] & 0xFF) == 0xFF) {
            return new DecodedText(new String(raw, 2, raw.length - 2, StandardCharsets.UTF_16BE), "UTF-16BE");
        }
        return null;
    }

    /** 严格解码：有任何一个字节解不出来就返回 {@code null}，不给「半对半错」的结果。 */
    private static String tryDecode(byte[] raw, Charset charset) {
        CharsetDecoder decoder = charset.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            CharBuffer buffer = decoder.decode(ByteBuffer.wrap(raw));
            return buffer.toString();
        } catch (CharacterCodingException e) {
            return null;
        }
    }
}
