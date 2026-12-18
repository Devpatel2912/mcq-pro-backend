import { randomBytes, randomUUID } from "node:crypto";
import { extname } from "node:path";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { env, transaction } from "../../config/db.js";
import { audit, check } from "../../middleware/auth.js";
import { io } from "../../sockets/events.js";
import { assignments, field, id, matches, target, validate, } from "../../utils/scope.js";
import { defaultEngine, engines, generate, suggestAnswers, suggestTextAnswers, } from "../../services/generate.js";
import { answerImages, bboxSchema, cropPdf, extractPdf, pdfPage, pdfSource, regions, } from "../../services/pdf.js";
import * as model from "./model.js";
const text = z.string().trim().min(1).max(10000);
const image = z
    .string()
    .regex(/^(?:\/api\/files\/[a-f0-9-]+\.(?:png|jpg|webp)|data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+)$/);
export const questionSchema = z.object({
    question_text: text,
    option_a: text,
    option_b: text,
    option_c: text,
    option_d: text,
    correct_answer: z.enum(["A", "B", "C", "D"]),
    explanation: z.string().max(10000).default(""),
    image_url: image.nullish(),
});
const testSchema = target.extend({
    level: z.enum(["boards", "neet", "jee"]).default("boards"),
    title: field,
    topic: z.string().trim().min(1).max(10000),
    duration_minutes: id.max(600),
    status: z.enum(["draft", "published"]),
    shuffle_questions: z.boolean(),
    scheduled_at: z.coerce.date().nullish(),
    questions: z
        .array(questionSchema.extend({
        pdf_source: pdfSource.nullish(),
        pdf_id: z.uuid().nullish(),
        question_number: z.number().int().positive().nullish(),
        page_number: z.number().int().positive().nullish(),
        bbox: bboxSchema.nullish(),
        correct_answer: questionSchema.shape.correct_answer.nullable(),
    }))
        .max(300),
});
const pathPattern = /^\/api\/files\/[a-f0-9-]+\.(pdf|docx?|pptx?|jpg|png|webp)$/;
export async function notifyStudents(t) {
    for (const s of await model.listInstitutionStudents(t.institution)) {
        if (matches(t, s)) {
            io.to(s.id).emit("test", {
                title: t.title,
                scheduled_at: t.scheduled_at,
            });
        }
    }
}
export async function getTestForEditor(user, rawId) {
    const t = await model.findTeacherTest(id.parse(rawId), user.id, user.role === "admin");
    check(t);
    return { ...t, questions: await model.listQuestions(t.id) };
}
export async function saveTest(uid, body) {
    const b = testSchema.parse(body);
    for (const q of b.questions) {
        check(q.correct_answer || b.status === "draft", "Choose a correct answer for every question before publishing.", 400);
        if (q.pdf_source?.original) {
            check(q.image_url === q.pdf_source.image &&
                (!q.pdf_source.manual || b.status === "draft"), "Review each PDF crop before publishing.", 400);
        }
    }
    check(b.standard !== "all" && (b.status === "draft" || b.questions.length), "Select a class and add questions before publishing", 400);
    const divisions = b.division === "all"
        ? (await assignments(uid))
            .filter((a) => a.institution === b.institution &&
            a.standard === b.standard &&
            a.subject === b.subject &&
            a.medium === b.medium)
            .map((a) => a.division)
        : null;
    await validate({ ...b, target_divisions: divisions }, uid);
    const result = await transaction(async () => {
        const args = [
            b.title,
            b.institution,
            b.subject,
            b.topic,
            b.standard,
            b.division,
            b.medium,
            b.student_group,
            b.duration_minutes,
            b.status,
            b.shuffle_questions,
            b.scheduled_at ?? null,
            b.assigned_student_ids,
            uid,
            b.level,
            divisions,
        ];
        const t = body.id
            ? await model.updateDraftTest(args, id.parse(body.id))
            : await model.insertTest(args, randomBytes(4).toString("hex").toUpperCase());
        check(t);
        await model.deleteTestQuestions(t.id);
        for (const [i, q] of b.questions.entries()) {
            await model.insertQuestion([
                t.id,
                i,
                q.question_text,
                q.option_a,
                q.option_b,
                q.option_c,
                q.option_d,
                q.correct_answer,
                q.explanation,
                q.image_url ?? null,
                q.pdf_source ? JSON.stringify(q.pdf_source) : null,
                q.pdf_id ?? null,
                q.question_number ?? i + 1,
                q.page_number ?? null,
                q.bbox ? JSON.stringify(q.bbox) : null,
            ]);
        }
        await audit(uid, b.status + " test " + t.test_code);
        return t;
    });
    if (result.status === "published")
        await notifyStudents(result);
    return result;
}
export async function changeTestStatus(user, rawId, rawAction) {
    await transaction(async () => {
        const t = await model.findTestForUpdate(id.parse(rawId));
        check(t && (user.role === "admin" || t.teacher_id === user.id));
        check(!(await model.findActiveInProgress(t.id)), "Students are still taking this test", 409);
        const action = z.enum(["archive", "restore", "delete"]).parse(rawAction);
        if (action === "archive") {
            check(t.status !== "archived");
            await model.insertTestBackup(t.id, JSON.stringify({ ...t, questions: await model.listQuestions(t.id) }));
            await model.insertAttemptBackups(t.id);
            await model.setTestStatusArchived(t.id);
        }
        else {
            check(t.status === "archived");
            if (action === "delete")
                await model.deleteTest(t.id);
            else
                await model.restoreTestStatus(t.id);
        }
        await audit(user.id, action + " test " + t.test_code);
    });
    return { ok: true };
}
export async function shareTest(uid, rawId, rawBody) {
    const sourceId = id.parse(rawId);
    const src = await model.findTeacherTest(sourceId, uid, false);
    check(src, "Test not found", 404);
    const srcQuestions = await model.listQuestions(src.id);
    check(srcQuestions.length > 0, "Add questions before sharing", 400);
    check(srcQuestions.every((q) => q.correct_answer), "Set all correct answers before sharing", 400);
    const b = z
        .object({
        institution: id,
        standard: field,
        division: field,
        medium: field,
        student_group: field.default("all"),
        scheduled_at: z.coerce.date().nullish(),
        assigned_student_ids: z.array(z.uuid()).nullable().default(null),
    })
        .parse(rawBody);
    check(b.standard !== "all", "Select a standard", 400);
    const divisions = b.division === "all"
        ? (await assignments(uid))
            .filter((a) => a.institution === b.institution &&
            a.standard === b.standard &&
            a.subject === src.subject &&
            a.medium === b.medium)
            .map((a) => a.division)
        : null;
    await validate({
        ...b,
        subject: src.subject,
        target_divisions: divisions,
    }, uid);
    const created = await transaction(async () => {
        const t = await model.insertTest([
            src.title,
            b.institution,
            src.subject,
            src.topic,
            b.standard,
            b.division,
            b.medium,
            b.student_group,
            src.duration_minutes,
            "published",
            src.shuffle_questions,
            b.scheduled_at ?? null,
            b.assigned_student_ids,
            uid,
            src.level || "boards",
            divisions,
        ], randomBytes(4).toString("hex").toUpperCase());
        check(t);
        for (const [i, q] of srcQuestions.entries()) {
            await model.insertQuestion([
                t.id,
                i,
                q.question_text,
                q.option_a,
                q.option_b,
                q.option_c,
                q.option_d,
                q.correct_answer,
                q.explanation || "",
                q.image_url ?? null,
                q.pdf_source ? JSON.stringify(q.pdf_source) : null,
                q.pdf_id ?? null,
                q.question_number ?? i + 1,
                q.page_number ?? null,
                q.bbox ? JSON.stringify(q.bbox) : null,
            ]);
        }
        await audit(uid, "shared test " + src.test_code + " -> " + t.test_code);
        return t;
    });
    await notifyStudents(created);
    return created;
}
export async function extractPdfPaper(teacherId, file) {
    return extractPdf(teacherId, file?.buffer, file?.originalname);
}
export async function suggestPdfTextAnswers(body) {
    const { engine, items } = z
        .object({
        engine: engines.default(defaultEngine),
        items: z
            .array(z.object({
            question_text: z.string(),
            option_a: z.string(),
            option_b: z.string(),
            option_c: z.string(),
            option_d: z.string(),
            image_url: z.string().nullish(),
        }))
            .min(1)
            .max(6),
    })
        .parse(body);
    return suggestTextAnswers(engine, items);
}
export async function suggestPdfImageAnswers(teacherId, pdfId, body) {
    const { engine, crops } = z
        .object({
        engine: engines.default(defaultEngine),
        crops: z.array(regions).min(1).max(6),
    })
        .parse(body);
    const images = await answerImages(teacherId, z.uuid().parse(pdfId), crops);
    return suggestAnswers(engine, images);
}
export async function getPdfPage(teacherId, pdfId, page) {
    return pdfPage(teacherId, z.uuid().parse(pdfId), field.parse(page));
}
export async function cropPdfRegion(teacherId, pdfId, parts) {
    return cropPdf(teacherId, z.uuid().parse(pdfId), parts);
}
export async function getStoredPdf(user, pdfId) {
    const idVal = z.uuid().parse(pdfId);
    const doc = await model.findPdfDocument(idVal);
    check(doc, "PDF not found", 404);
    if (user.role === "student") {
        check(await model.findStudentPdfAccess(idVal, user.id), "Access denied", 403);
        const qPages = Array.isArray(doc.question_pages)
            ? doc.question_pages.filter((p) => p >= 1 && p <= doc.page_count)
            : [];
        const maxQPage = qPages.length ? Math.max(...qPages) : doc.page_count;
        if (maxQPage > 0 && maxQPage < doc.page_count) {
            const src = await PDFDocument.load(doc.file_data);
            const out = await PDFDocument.create();
            const copied = await out.copyPages(src, Array.from({ length: maxQPage }, (_, i) => i));
            for (const p of copied)
                out.addPage(p);
            return {
                filename: doc.filename,
                file_data: Buffer.from(await out.save()),
            };
        }
        return doc;
    }
    check(user.role === "admin" || doc.teacher_id === user.id, "Access denied", 403);
    return doc;
}
export async function getMcqEditor(user, rawId) {
    const q = await model.findMcqEditor(id.parse(rawId));
    check(q && (user.role === "admin" || q.teacher_id === user.id), "MCQ not found", 404);
    return {
        id: q.id,
        test_id: q.test_id,
        pdf_id: q.pdf_id,
        pdf_url: q.pdf_url,
        pdf_filename: q.pdf_filename,
        page_count: q.page_count,
        question_number: q.question_number ?? q.order_index + 1,
        page_number: q.page_number ?? 1,
        bbox: q.bbox,
        question_text: q.question_text,
        option_a: q.option_a,
        option_b: q.option_b,
        option_c: q.option_c,
        option_d: q.option_d,
        correct_answer: q.correct_answer,
        explanation: q.explanation || "",
    };
}
export async function patchMcq(user, rawId, rawBody) {
    const qid = id.parse(rawId);
    const existing = await model.findMcqOwner(qid);
    check(existing && (user.role === "admin" || existing.teacher_id === user.id), "MCQ not found", 404);
    const body = z
        .object({
        question_text: z.string().trim().min(1).max(10000).optional(),
        option_a: z.string().trim().min(1).max(10000).optional(),
        option_b: z.string().trim().min(1).max(10000).optional(),
        option_c: z.string().trim().min(1).max(10000).optional(),
        option_d: z.string().trim().min(1).max(10000).optional(),
        correct_answer: z.enum(["A", "B", "C", "D"]).nullable().optional(),
        explanation: z.string().max(10000).optional(),
        question_number: z.number().int().positive().nullable().optional(),
        page_number: z.number().int().positive().nullable().optional(),
        bbox: bboxSchema.nullable().optional(),
    })
        .parse(rawBody);
    return model.updateMcq([
        body.question_text ?? null,
        body.option_a ?? null,
        body.option_b ?? null,
        body.option_c ?? null,
        body.option_d ?? null,
        body.correct_answer !== undefined,
        body.correct_answer ?? null,
        body.explanation ?? null,
        body.question_number ?? null,
        body.page_number ?? null,
        body.bbox ? JSON.stringify(body.bbox) : null,
    ], qid);
}
export async function generateQuestions(teacherId, body, file) {
    if (file || body.mode === "pdf") {
        return extractPdf(teacherId, file?.buffer, file?.originalname);
    }
    const settings = z
        .object({
        engine: engines.default(defaultEngine),
        mode: z.literal("topic").optional(),
        level: z.enum(["boards", "neet", "jee"]).default("boards"),
        subject: field.optional(),
        standard: field.optional(),
        medium: field.optional(),
    })
        .parse(body);
    const pattern = { boards: "Boards / GUJCET", neet: "NEET", jee: "JEE" }[settings.level];
    const context = [
        pattern,
        settings.subject,
        settings.standard && "Standard " + settings.standard,
        settings.medium && "Write in " + settings.medium,
    ]
        .filter(Boolean)
        .join(", ");
    return generate({
        engine: settings.engine,
        context,
        topic: z.string().trim().min(1).max(10000).parse(body.topic),
        count: id.max(300).parse(body.count),
    });
}
export async function uploadFile(file, targetParam) {
    check(file, "Select a file", 400);
    const ext = extname(file.originalname).toLowerCase().replace(".jpeg", ".jpg");
    const name = randomUUID() + ext;
    check(pathPattern.test("/api/files/" + name), "Unsupported file format", 400);
    if (targetParam === "drive") {
        check(env.GOOGLE_DRIVE_UPLOAD_URL, "Configure GOOGLE_DRIVE_UPLOAD_URL for Google Drive uploads", 400);
        const base64 = file.buffer.toString("base64");
        const resp = await fetch(env.GOOGLE_DRIVE_UPLOAD_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                filename: file.originalname,
                name: file.originalname,
                mimeType: file.mimetype,
                data: base64,
                file: base64,
            }),
        });
        const data = await resp.json().catch(() => ({}));
        const driveUrl = data.url ||
            data.fileUrl ||
            data.webViewLink ||
            (data.id ? `https://drive.google.com/file/d/${data.id}/view` : "");
        check(resp.ok && !data.error && driveUrl, data.error || "Google Drive upload failed", 502);
        return { url: driveUrl };
    }
    const mimeMap = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".webp": "image/webp",
    };
    const mime = mimeMap[ext];
    check(mime, "Upload an image (PNG, JPG, or WEBP)", 400);
    return { url: `data:${mime};base64,${file.buffer.toString("base64")}` };
}
export async function saveMaterial(user, body) {
    const m = target
        .extend({
        title: field,
        description: z.string().max(4000).default(""),
        material_type: z.enum(["youtube", "drive", "link"]),
        url: z.string().max(2048),
        academic_year: z.string().max(40).nullish(),
    })
        .parse(body);
    await validate(m, user.id);
    if (!pathPattern.test(m.url)) {
        check(/^https?:\/\//i.test(m.url) && URL.canParse(m.url), "Invalid link", 400);
        const link = new URL(m.url);
        if (m.material_type === "youtube") {
            check((/^(www\.|m\.)?youtube\.com$/.test(link.hostname) &&
                ((link.pathname === "/watch" && link.searchParams.get("v")) ||
                    (link.pathname === "/playlist" && link.searchParams.get("list")) ||
                    /^\/shorts\/[\w-]+/.test(link.pathname))) ||
                (link.hostname === "youtu.be" && link.pathname.length > 1), "Enter a YouTube video or playlist URL", 400);
        }
        if (m.material_type === "drive") {
            check(["docs.google.com", "drive.google.com"].includes(link.hostname), "Enter a Google Drive URL", 400);
        }
    }
    else {
        check(m.material_type === "drive");
    }
    const args = [
        m.institution,
        m.standard,
        m.division,
        m.medium,
        m.subject,
        m.student_group,
        m.assigned_student_ids,
        m.title,
        m.description,
        m.material_type,
        m.url,
        m.academic_year || null,
        user.name,
        user.id,
    ];
    const saved = body.id
        ? await model.updateMaterial(args, id.parse(body.id))
        : await model.insertMaterial(args);
    check(saved);
    return saved;
}
export async function removeMaterial(user, rawId) {
    await model.deleteMaterial(id.parse(rawId), user.id, user.role === "admin");
    return { ok: true };
}
