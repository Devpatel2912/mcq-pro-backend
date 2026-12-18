import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { one } from "../config/db.js";
import { check } from "../middleware/auth.js";
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse/lib/pdf-parse.js");
function applyTransform(m1, m2) {
    return [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
}
const fraction = z.number().min(0).max(1);
export const bboxSchema = z.object({
    x: fraction,
    y: fraction,
    width: fraction.min(0.001),
    height: fraction.min(0.001),
    pageWidth: z.number().positive(),
    pageHeight: z.number().positive(),
    labels: z.string().length(4).optional(),
    solution: z
        .object({
        page: z.coerce.number().int().min(1).max(300),
        x: fraction,
        y: fraction,
        width: fraction.min(0.001),
        height: fraction.min(0.001),
    })
        .optional(),
    defaultBbox: z
        .object({
        x: fraction,
        y: fraction,
        width: fraction,
        height: fraction,
    })
        .optional(),
    parts: z
        .array(z.object({
        page: z.coerce.number().int().min(1).max(300),
        left: fraction,
        right: fraction,
        top: fraction,
        bottom: fraction,
    }))
        .min(1)
        .max(4)
        .optional(),
});
export const pageNumber = z.coerce.number().int().min(1).max(300);
export const regions = z
    .array(z
    .object({
    page: pageNumber,
    left: fraction,
    right: fraction,
    top: fraction,
    bottom: fraction,
})
    .refine((r) => r.right - r.left >= 0.001 && r.bottom - r.top >= 0.001, "Select a larger region"))
    .min(1)
    .max(4);
export const pdfSource = z.object({
    id: z.uuid(),
    pages: pageNumber,
    parts: regions,
    original: z.boolean(),
    manual: z.boolean(),
    labels: z.string().length(4),
    image: z.string().regex(/^\/api\/files\/[a-f0-9-]+\.png$/),
});
const GUJ_DIGITS = {
    "૦": "0",
    "૧": "1",
    "૨": "2",
    "૩": "3",
    "૪": "4",
    "૫": "5",
    "૬": "6",
    "૭": "7",
    "૮": "8",
    "૯": "9",
};
const normalizeDigits = (s) => s.replace(/[૦-૯]/g, (ch) => GUJ_DIGITS[ch] ?? ch);
const NUMBER = /^\s*(?:(?:q(?:uestion)?|પ્રશ્ન|પ્ર)\s*[.:#-]?\s*)?(?:\((\d{1,3})\)|(\d{1,3})\s*[.)ઃ:、-](?!\d))\s*/i;
const KEY = /^\s*(?:answer\s*key|answers\b|solutions\b|જવાબો|ઉત્તરમાળા|જવાબમાળા|ઉત્તરસૂચિ)/i;
const INLINE = /(?:^|[\s\u0080-\uffff•►➤➢-])(?:ans(?:wer)?|correct answer|જવાબ|ઉત્તર)\s*[.:\-ઃ]?\s*[\[(]?([A-Da-d1-4અબકડ])(?:[\])]|\b)/i;
const PAIR = /(?<!\d)(\d{1,3})\s*(?:[.):\-–]|\s)\s*[\[(]?([A-Da-d1-4અબકડ])(?!\w)/g;
const MARKER = /(?<!\S)(?:[\[(]([A-Da-d1-4અબકડ])[\])]|([A-Da-d1-4અબકડ])[.)ઃ:](?!\d))\s*/g;
const SETS = ["ABCD", "1234", "અબકડ"];
function toLetter(s) {
    const up = s.toUpperCase();
    for (const labels of SETS) {
        const idx = labels.indexOf(up);
        if (idx !== -1)
            return "ABCD"[idx];
    }
    return null;
}
// LMG-Arun / legacy Gujarati ASCII font decoder
const LMG_MAP = {
    // Vowels & matras
    y: "અ",
    yk: "આ",
    E: "ઇ",
    Ey: "ઈ",
    W: "ઉ",
    Y: "રૂ",
    yW: "ઊ",
    yu: "એ",
    "yૈ": "ઐ",
    yku: "ઓ",
    "ykૈ": "ઔ",
    k: "ા",
    e: "ી",
    w: "ુ",
    W2: "ૂ",
    u: "ે",
    "ૈ": "ૈ",
    ku: "ો",
    kૈ: "ૌ",
    t: "ં",
    wt: "ું",
    kwt: "ું",
    // Consonants
    f: "ક",
    F: "ખ",
    ø: "ગ",
    øk: "ગ",
    Ä: "ઘ",
    "[": "ચ",
    "{": "મ",
    "Ú": "થ",
    "Þ": "ય",
    "ÿ": "દ્ર",
    "ð": "વ",
    "ý": "ણ",
    "ç": "બ",
    "çk": "બ",
    "Ë": "દ",
    "¤": "ળ",
    "Í": "ઝ",
    "í": "ત",
    "ík": "ત",
    "Ã": "પ",
    "»": "ષ",
    "«": "પ્ર",
    "pw": "શુ",
    "Ø": "દ્ધ",
    s: "જ",
    h: "ર",
    "÷": "લ",
    L: "ન્",
    Lk: "ન",
    x: "ટ",
    n: "હ",
    p: "શ",
    q: "ભ",
    r: "િ",
    ú: "્ર",
    o: "ો",
    R: "ત્",
    Rk: "ત",
    "Õ": "ષ્",
    "Ö": "ટ્",
    "×": "ઠ્",
    "Ø2": "ડ્",
    "Ù": "ઢ્",
    "Û": "ત્ત",
    "Ü": "દ્વ",
    "Ý": "ધ્",
    "ß": "દ્ધ",
    "à": "ન્ન",
    "á": "પ્ત",
    "â": "ફ",
    "ã": "બ્",
    "ä": "ભ્",
    "å": "મ્",
    "æ": "ય્",
    "è": "લ્",
    "é": "વ્",
    "ê": "શ્",
    "ë": "ષ્",
    "ì": "સ્",
    "î": "હ્",
    "ï": "ળ્",
    "ñ": "ક્ષ",
    "ò": "જ્ઞ",
    "ó": "ત્ર",
    "ô": "શ્ર",
    "õ": "દ્ય",
    "ö": "હૃ",
    "ù": "ૃ",
    "û": "ૂ",
    "ü": "્",
    "¢": "ક્ર",
    V: "ફ",
    "þ": "શ",
    "{kt": "માં",
    "™": "ની",
    X: "ઠ",
    A: "છ",
    "®": "િં",
    "ƒ": "શ્ન",
    "ˆ": "ત્ર",
    "Š": "શ્",
    "Œ": "ક્",
    "Ž": "જ્",
    "‘": "‘",
    "’": "’",
    "“": "“",
    "”": "”",
    "•": "•",
    "–": "–",
    "—": "—",
    "˜": "˜",
    "š": "શ",
    "›": "›",
    "œ": "ક્ર",
    "ž": "જ",
    "Ÿ": "ય",
    "0": "0",
    "1": "1",
    "2": "2",
    "3": "3",
    "4": "4",
    "5": "5",
    "6": "6",
    "7": "7",
    "8": "8",
    "9": "9",
};
const LMG_KEYS = Object.keys(LMG_MAP).sort((a, b) => b.length - a.length);
function looksLikeLegacyGujarati(str, fontFamily = "") {
    if (/lmg|arun|gopika|harikrishna|shree|terafont/i.test(fontFamily)) {
        return true;
    }
    return /[ø÷ÿðýçË¤ÍíÃ»«pwØúÞ{]/.test(str);
}
function decodeLmgGujarati(str) {
    let out = "";
    let i = 0;
    let pendingI = false;
    while (i < str.length) {
        if (str[i] === "r") {
            pendingI = true;
            i++;
            continue;
        }
        let matched = false;
        for (const key of LMG_KEYS) {
            if (str.startsWith(key, i)) {
                out += LMG_MAP[key];
                if (pendingI) {
                    out += "િ";
                    pendingI = false;
                }
                i += key.length;
                matched = true;
                break;
            }
        }
        if (!matched) {
            out += str[i];
            if (pendingI) {
                out += "િ";
                pendingI = false;
            }
            i++;
        }
    }
    if (pendingI)
        out += "િ";
    return out;
}
function parseOptions(text) {
    const marks = [...text.matchAll(MARKER)];
    for (let i = 0; i <= marks.length - 4; i++) {
        const group = marks.slice(i, i + 4);
        const labels = group.map((m) => m[1] || m[2]).join("");
        if (SETS.includes(labels.toUpperCase())) {
            const values = group.map((m, j) => {
                const start = (m.index ?? 0) + m[0].length;
                const end = j < 3 ? group[j + 1].index : undefined;
                return text.slice(start, end).trim();
            });
            return {
                stem: text.slice(0, group[0].index).trim(),
                labels,
                values,
            };
        }
    }
    return { stem: text.trim(), labels: "ABCD", values: ["", "", "", ""] };
}
function joinSpans(items) {
    items.sort((a, b) => a.x - b.x);
    let result = "";
    let legacyBuf = "";
    let prevEnd = -Infinity;
    const flushLegacy = () => {
        if (legacyBuf) {
            result += decodeLmgGujarati(legacyBuf);
            legacyBuf = "";
        }
    };
    for (const s of items) {
        const gap = prevEnd === -Infinity ? 0 : s.x - prevEnd;
        const needSpace = gap > Math.max(1.5, s.fontSize * 0.18);
        if (s.legacy) {
            if (needSpace && legacyBuf)
                legacyBuf += " ";
            else if (needSpace && result && !result.endsWith(" "))
                result += " ";
            legacyBuf += s.str;
        }
        else {
            flushLegacy();
            if (needSpace && result && !result.endsWith(" "))
                result += " ";
            result += s.str;
        }
        prevEnd = s.x + (s.w > 0 ? s.w : s.str.length * s.fontSize * 0.45);
    }
    flushLegacy();
    return result.replace(/\s+/g, " ").trim();
}
function groupColumnLines(spans) {
    if (!spans.length)
        return [];
    const sorted = [...spans].sort((a, b) => a.y - b.y || a.x - b.x);
    const rows = [];
    for (const s of sorted) {
        const last = rows[rows.length - 1];
        const baseSize = last ? last.items[0].fontSize : s.fontSize;
        const isSub = s.fontSize < baseSize * 0.85;
        const tol = Math.max(4, baseSize * (isSub ? 0.82 : 0.68));
        if (last && Math.abs(s.y - last.y) <= tol) {
            last.items.push(s);
        }
        else {
            rows.push({ y: s.y, items: [s] });
        }
    }
    return rows
        .map((row) => {
        const text = joinSpans(row.items);
        const minX = Math.min(...row.items.map((s) => s.x));
        const maxX = Math.max(...row.items.map((s) => s.x + (s.w > 0 ? s.w : s.str.length * s.fontSize * 0.48)));
        const maxFont = Math.max(...row.items.map((s) => s.fontSize));
        return {
            x: minX,
            y: Math.max(0, row.y - maxFont),
            x1: maxX,
            y1: row.y + maxFont * 0.35,
            text,
        };
    })
        .filter((l) => l.text.length > 0);
}
export async function extractPdf(teacher, file, filename = "paper.pdf") {
    check(file?.subarray(0, 5).toString() === "%PDF-", "Select a valid MCQ PDF.", 400);
    const pages = [];
    let parsed;
    try {
        parsed = await pdfParse(file, {
            max: 300,
            pagerender: async (pageData) => {
                const viewport = typeof pageData.getViewport === "function"
                    ? pageData.getViewport(1)
                    : { width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] };
                const pageW = Number(viewport?.width) || 595;
                const pageH = Number(viewport?.height) || 842;
                const vt = Array.isArray(viewport?.transform)
                    ? viewport.transform
                    : [1, 0, 0, -1, 0, pageH];
                const content = await pageData.getTextContent({
                    normalizeWhitespace: false,
                    disableCombineTextItems: false,
                });
                const styles = content.styles || {};
                const legacyFonts = new Set();
                for (const item of content.items) {
                    if (!item.str)
                        continue;
                    const fontFamily = styles[item.fontName]?.fontFamily || "";
                    if (looksLikeLegacyGujarati(item.str, fontFamily)) {
                        if (item.fontName)
                            legacyFonts.add(item.fontName);
                    }
                }
                const spans = [];
                for (const item of content.items) {
                    if (!item.str || !item.str.trim())
                        continue;
                    const m = Array.isArray(item.transform)
                        ? item.transform
                        : [10, 0, 0, 10, 0, 0];
                    const tx = applyTransform(vt, m);
                    const x = Number(tx[4]) || 0;
                    const y = Number(tx[5]) || 0;
                    const fontSize = Math.hypot(tx[0], tx[1]) || 10;
                    const fontFamily = styles[item.fontName]?.fontFamily || "";
                    const isPureAsciiEnglish = /^[A-Za-z0-9\s.,:;()[\]=+\-*/%<>°]+$/.test(item.str) &&
                        !/(?:ku|wt|Lk|yL|kxu|kt|fku|Lkk)/.test(item.str);
                    const legacy = !isPureAsciiEnglish &&
                        ((item.fontName && legacyFonts.has(item.fontName)) ||
                            looksLikeLegacyGujarati(item.str, fontFamily));
                    spans.push({
                        x,
                        y,
                        w: Number(item.width) || 0,
                        fontSize,
                        str: item.str,
                        legacy: Boolean(legacy),
                    });
                }
                pages.push({ width: pageW, height: pageH, spans });
                return "";
            },
        });
    }
    catch {
        check(false, "Could not read this PDF. Check that the file is unlocked and valid.", 422);
    }
    check(parsed.numpages > 0 && parsed.numpages <= 300, "Split the paper into files of up to 300 pages and 300 questions.", 422);
    const items = [];
    const answers = {};
    const solutions = {};
    const solutionBoxes = {};
    let current = null;
    let keyMode = false;
    let keyQuestionNum = null;
    let collectingSolution = false;
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    for (const [pageIdx, page] of pages.entries()) {
        const pageNum = pageIdx + 1;
        const w = page.width || 595;
        const h = page.height || 842;
        const allLines = groupColumnLines(page.spans);
        const starts = allLines
            .filter((l) => NUMBER.test(normalizeDigits(l.text)))
            .map((l) => l.x);
        const twoCol = starts.some((x) => x < w * 0.25) &&
            starts.some((x) => x > w * 0.45 && x < w * 0.65);
        const columns = twoCol
            ? [
                [0, w / 2],
                [w / 2, w + 1],
            ]
            : [[0, w + 1]];
        for (const [left, right] of columns) {
            const colLines = groupColumnLines(page.spans.filter((s) => s.x >= left && s.x < right));
            const colLeft = clamp01(Math.max(0, left - 4) / w);
            const colRight = clamp01(Math.min(w, right + 4) / w);
            for (const line of colLines) {
                const normalized = normalizeDigits(line.text);
                if (/^\s*(?:page(?:\s*no\.?)?\s*[:.-]|total\s*marks\s*[:.-]|પાનું\s*\d+)/i.test(normalized)) {
                    continue;
                }
                const lineTop = clamp01((line.y - 4) / h);
                const lineBottom = clamp01((line.y1 + 6) / h);
                if (KEY.test(normalized)) {
                    keyMode = true;
                }
                const inline = INLINE.exec(normalized);
                if (keyMode || inline) {
                    if (inline) {
                        const ans = toLetter(inline[1]);
                        if (ans) {
                            if (!keyMode && current)
                                answers[current.number] = ans;
                            else if (keyMode && keyQuestionNum !== null) {
                                answers[keyQuestionNum] = ans;
                                collectingSolution = true;
                                solutions[keyQuestionNum] = [line.text];
                                solutionBoxes[keyQuestionNum] = {
                                    page: pageNum,
                                    x: colLeft,
                                    y: lineTop,
                                    width: Math.max(0.05, colRight - colLeft),
                                    height: Math.max(0.02, lineBottom - lineTop),
                                };
                            }
                        }
                        current = null;
                        continue;
                    }
                    current = null;
                    if (keyMode) {
                        const qm = NUMBER.exec(normalized);
                        if (qm && line.x - left < (right - left) * 0.65) {
                            keyQuestionNum = Number(qm[1] || qm[2]);
                            collectingSolution = false;
                        }
                        else if (collectingSolution && keyQuestionNum !== null) {
                            solutions[keyQuestionNum]?.push(line.text);
                            const sb = solutionBoxes[keyQuestionNum];
                            if (sb && sb.page === pageNum) {
                                sb.height = Math.max(sb.height, lineBottom - sb.y);
                            }
                        }
                        else if (keyQuestionNum === null) {
                            for (const m of normalized.matchAll(PAIR)) {
                                const ans = toLetter(m[2]);
                                if (ans)
                                    answers[Number(m[1])] = ans;
                            }
                        }
                    }
                    continue;
                }
                let match = NUMBER.exec(normalized);
                const n = match ? Number(match[1] || match[2]) : null;
                if (match && current && n !== null && n <= 4) {
                    const prev = current.lines.join(" ");
                    if ((n === 1 || current.numeric === n - 1) &&
                        !parseOptions(prev).values[3]) {
                        current.numeric = n;
                        match = null;
                    }
                }
                if (match && n !== null && line.x - left < (right - left) * 0.65) {
                    current = {
                        number: n,
                        lines: [line.text.slice(match[0].length).trim()].filter(Boolean),
                        parts: [
                            {
                                page: pageNum,
                                pageWidth: w,
                                pageHeight: h,
                                left: colLeft,
                                top: lineTop,
                                right: colRight,
                                bottom: Math.max(lineTop + 0.02, lineBottom),
                            },
                        ],
                    };
                    items.push(current);
                }
                else if (current) {
                    current.lines.push(line.text);
                    const lastPart = current.parts[current.parts.length - 1];
                    if (lastPart.page === pageNum &&
                        Math.abs(lastPart.left - colLeft) < 0.05) {
                        lastPart.bottom = Math.max(lastPart.bottom, lineBottom);
                    }
                    else {
                        current.parts.push({
                            page: pageNum,
                            pageWidth: w,
                            pageHeight: h,
                            left: colLeft,
                            top: lineTop,
                            right: colRight,
                            bottom: Math.max(lineTop + 0.02, lineBottom),
                        });
                    }
                }
            }
        }
        check(items.length <= 300, "Split the paper into files of up to 300 pages and 300 questions.", 422);
    }
    check(items.length > 0, "No numbered MCQs found in this PDF. Ensure the PDF contains selectable text.", 422);
    const pdfId = randomUUID();
    const pdfUrl = `/api/v1/pdf/${pdfId}/file`;
    const questionPages = [
        ...new Set(items.flatMap((it) => it.parts.map((p) => p.page))),
    ].sort((a, b) => a - b);
    await one("insert into pdf_documents(id,teacher_id,filename,storage_url,page_count,question_pages,file_data) values($1,$2,$3,$4,$5,$6,$7)", pdfId, teacher, filename.slice(0, 200), pdfUrl, parsed.numpages, questionPages, file);
    return items.map((item) => {
        const { stem, labels, values } = parseOptions(item.lines.join("\n"));
        const primary = item.parts[0];
        const normBox = {
            x: primary.left,
            y: primary.top,
            width: Math.max(0.05, primary.right - primary.left),
            height: Math.max(0.03, primary.bottom - primary.top),
        };
        const bbox = {
            ...normBox,
            pageWidth: primary.pageWidth,
            pageHeight: primary.pageHeight,
            labels,
            ...(solutionBoxes[item.number]
                ? { solution: solutionBoxes[item.number] }
                : {}),
            defaultBbox: normBox,
            parts: item.parts.slice(0, 4).map((p) => ({
                page: p.page,
                left: p.left,
                top: p.top,
                right: p.right,
                bottom: Math.max(p.top + 0.005, p.bottom),
            })),
        };
        return {
            pdf_id: pdfId,
            pdf_url: pdfUrl,
            question_number: item.number,
            page_number: primary.page,
            bbox,
            question_text: (stem || `Question ${item.number}`).slice(0, 10000),
            option_a: (values[0] || labels[0]).slice(0, 10000),
            option_b: (values[1] || labels[1]).slice(0, 10000),
            option_c: (values[2] || labels[2]).slice(0, 10000),
            option_d: (values[3] || labels[3]).slice(0, 10000),
            correct_answer: answers[item.number] ?? null,
            explanation: (solutions[item.number] || []).join("\n").slice(0, 10000),
            image_url: null,
            pdf_source: null,
        };
    });
}
export function answerImages(_teacher, _id, _crops) {
    check(false, "PDF image crops are disabled", 400);
}
export function pdfPage(_teacher, _id, _page) {
    check(false, "PDF page preview is disabled", 400);
}
export function cropPdf(_teacher, _id, _parts) {
    check(false, "PDF crop is disabled", 400);
}
