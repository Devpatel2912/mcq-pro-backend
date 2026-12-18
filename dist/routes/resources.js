import { Router } from "express";
import { randomUUID } from "node:crypto";
import { resolve, extname } from "node:path";
import multer from "multer";
import { z } from "zod";
import { one, rows, transaction, env } from "../config/db.js";
import { check, roles } from "../middleware/auth.js";
import { target, validate, matches, field, id, contacts, assignments, sameClass, } from "../controllers/scope.js";
import { io } from "../sockets/events.js";
import { generate, engines, defaultEngine, suggestAnswers, suggestTextAnswers, } from "../services/generate.js";
import { extractPdf, cropPdf, pdfPage, answerImages, regions, bboxSchema, } from "../services/pdf.js";
export const resources = Router();
const r = resources, teacher = roles("teacher");
const upload = multer({
    limits: { fileSize: 35 * 1024 * 1024, files: 1 },
}).single("file");
const pathPattern = /^\/api\/files\/[a-f0-9-]+\.(pdf|docx?|pptx?|jpg|png|webp)$/;
r.post("/pdf/extract", teacher, upload, async (req, res) => {
    res.json(await extractPdf(res.locals.user.id, req.file?.buffer, req.file?.originalname));
});
r.get("/v1/pdf/:id/file", roles("teacher", "admin"), async (req, res) => {
    const u = res.locals.user;
    const doc = await one("select filename,file_data from pdf_documents where id=$1 and ($2 or teacher_id=$3)", z.uuid().parse(req.params.id), u.role === "admin", u.id);
    check(doc, "PDF not found", 404);
    res
        .type("application/pdf")
        .set("Cache-Control", "private, max-age=3600")
        .send(doc.file_data);
});
r.get("/v1/mcq/:id/editor", roles("teacher", "admin"), async (req, res) => {
    const u = res.locals.user;
    const q = await one(`select q.*, t.teacher_id, p.storage_url as pdf_url, p.page_count, p.filename as pdf_filename
     from questions q
     join tests t on t.id=q.test_id
     left join pdf_documents p on p.id=q.pdf_id
     where q.id=$1`, id.parse(req.params.id));
    check(q && (u.role === "admin" || q.teacher_id === u.id), "MCQ not found", 404);
    res.json({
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
    });
});
r.patch("/v1/mcq/:id", roles("teacher", "admin"), async (req, res) => {
    const u = res.locals.user;
    const qid = id.parse(req.params.id);
    const existing = await one("select q.id, t.teacher_id from questions q join tests t on t.id=q.test_id where q.id=$1", qid);
    check(existing && (u.role === "admin" || existing.teacher_id === u.id), "MCQ not found", 404);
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
        .parse(req.body);
    const updated = await one(`update questions set
      question_text = coalesce($1, question_text),
      option_a = coalesce($2, option_a),
      option_b = coalesce($3, option_b),
      option_c = coalesce($4, option_c),
      option_d = coalesce($5, option_d),
      correct_answer = case when $6::boolean then $7 else correct_answer end,
      explanation = coalesce($8, explanation),
      question_number = coalesce($9, question_number),
      page_number = coalesce($10, page_number),
      bbox = coalesce($11, bbox)
     where id=$12 returning *`, body.question_text ?? null, body.option_a ?? null, body.option_b ?? null, body.option_c ?? null, body.option_d ?? null, body.correct_answer !== undefined, body.correct_answer ?? null, body.explanation ?? null, body.question_number ?? null, body.page_number ?? null, body.bbox ? JSON.stringify(body.bbox) : null, qid);
    res.json(updated);
});
r.post("/pdf/suggest", teacher, async (req, res) => {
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
        .parse(req.body);
    res.json(await suggestTextAnswers(engine, items));
});
r.post("/pdf/:id/answers", teacher, async (req, res) => {
    const { engine, crops } = z
        .object({
        engine: engines.default(defaultEngine),
        crops: z.array(regions).min(1).max(6),
    })
        .parse(req.body);
    const images = await answerImages(res.locals.user.id, z.uuid().parse(req.params.id), crops);
    res.json(await suggestAnswers(engine, images));
});
r.get("/pdf/:id/pages/:page", teacher, async (req, res) => {
    res
        .type("png")
        .set("Cache-Control", "private, no-store")
        .send(await pdfPage(res.locals.user.id, z.uuid().parse(req.params.id), field.parse(req.params.page)));
});
r.post("/pdf/:id/crop", teacher, async (req, res) => {
    res.json(await cropPdf(res.locals.user.id, z.uuid().parse(req.params.id), req.body.parts));
});
r.post("/generate", teacher, upload, async (req, res) => {
    // Older clients may still post PDF uploads here. Never send a file to Gemini.
    if (req.file || req.body.mode === "pdf") {
        res.json(await extractPdf(res.locals.user.id, req.file?.buffer, req.file?.originalname));
        return;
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
        .parse(req.body);
    const pattern = { boards: "Boards / GUJCET", neet: "NEET", jee: "JEE" }[settings.level];
    const context = [
        pattern,
        settings.subject,
        settings.standard && "Standard " + settings.standard,
        settings.medium && "Write in " + settings.medium,
    ]
        .filter(Boolean)
        .join(", ");
    const { engine } = settings;
    res.json(await generate({
        engine,
        context,
        topic: z.string().trim().min(1).max(10000).parse(req.body.topic),
        count: id.max(300).parse(req.body.count),
    }));
});
r.post("/files", teacher, upload, async (req, res) => {
    check(req.file, "Select a file", 400);
    const ext = extname(req.file.originalname).toLowerCase().replace(".jpeg", ".jpg");
    const name = randomUUID() + ext;
    check(pathPattern.test("/api/files/" + name), "Unsupported file format", 400);
    if (req.query.target === "drive") {
        check(env.GOOGLE_DRIVE_UPLOAD_URL, "Configure GOOGLE_DRIVE_UPLOAD_URL for Google Drive uploads", 400);
        const base64 = req.file.buffer.toString("base64");
        const resp = await fetch(env.GOOGLE_DRIVE_UPLOAD_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                filename: req.file.originalname,
                name: req.file.originalname,
                mimeType: req.file.mimetype,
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
        res.json({ url: driveUrl });
        return;
    }
    const mimeMap = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".webp": "image/webp",
    };
    const mime = mimeMap[ext];
    check(mime, "Upload an image (PNG, JPG, or WEBP)", 400);
    res.json({ url: `data:${mime};base64,${req.file.buffer.toString("base64")}` });
});
r.get("/files/:name", async (req, res) => {
    const url = "/api/files/" + req.params.name, u = res.locals.user;
    check(pathPattern.test(url));
    if (u.role === "student") {
        const m = await rows("select * from study_materials where url=$1", url);
        const q = await one("select t.id from questions q join tests t on t.id=q.test_id where q.image_url=$1 and (exists(select 1 from attempts where test_id=t.id and student_id=$2) or exists(select 1 from in_progress_attempts where test_id=t.id and student_id=$2))", url, u.id);
        check(q || m.some((x) => matches(x, u)));
    }
    res
        .set("Cache-Control", "private, no-store")
        .sendFile(resolve("uploads", req.params.name));
});
r.get("/materials", async (req, res) => {
    const u = res.locals.user;
    const list = await rows("select * from study_materials order by updated_at desc");
    res.json(list
        .filter((m) => u.role === "admin" ||
        m.teacher_id === u.id ||
        (u.role === "student" && matches(m, u)))
        .map((m) => u.role === "student" ? { ...m, assigned_student_ids: undefined } : m));
});
r.post("/materials", teacher, async (req, res) => {
    const u = res.locals.user;
    const m = target
        .extend({
        title: field,
        description: z.string().max(4000).default(""),
        material_type: z.enum(["youtube", "drive", "link"]),
        url: z.string().max(2048),
        academic_year: z.string().max(40).nullish(),
    })
        .parse(req.body);
    await validate(m, u.id);
    if (!pathPattern.test(m.url)) {
        check(/^https?:\/\//i.test(m.url) && URL.canParse(m.url), "Invalid link", 400);
        const link = new URL(m.url);
        if (m.material_type === "youtube")
            check((/^(www\.|m\.)?youtube\.com$/.test(link.hostname) &&
                ((link.pathname === "/watch" && link.searchParams.get("v")) ||
                    (link.pathname === "/playlist" && link.searchParams.get("list")) ||
                    /^\/shorts\/[\w-]+/.test(link.pathname))) ||
                (link.hostname === "youtu.be" && link.pathname.length > 1), "Enter a YouTube video or playlist URL", 400);
        if (m.material_type === "drive")
            check(["docs.google.com", "drive.google.com"].includes(link.hostname), "Enter a Google Drive URL", 400);
    }
    else
        check(m.material_type === "drive");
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
        u.name,
        u.id,
    ];
    const saved = req.body.id
        ? await one("update study_materials set institution=$1,standard=$2,division=$3,medium=$4,subject=$5,student_group=$6,assigned_student_ids=$7,title=$8,description=$9,material_type=$10,url=$11,academic_year=$12,teacher_name=$13,updated_at=now() where teacher_id=$14 and id=$15 returning id", ...args, id.parse(req.body.id))
        : await one("insert into study_materials(institution,standard,division,medium,subject,student_group,assigned_student_ids,title,description,material_type,url,academic_year,teacher_name,teacher_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id", ...args);
    check(saved);
    res.json(saved);
});
r.delete("/materials/:id", roles("admin", "teacher"), async (req, res) => {
    const u = res.locals.user;
    await one("delete from study_materials where id=$1 and (teacher_id=$2 or $3)", id.parse(req.params.id), u.id, u.role === "admin");
    res.json({ ok: true });
});
r.use("/chat", roles("student", "teacher"));
r.get("/chat/:id", async (req, res) => {
    const u = res.locals.user, peer = req.params.id;
    check((await contacts(u)).some((p) => p.id === peer));
    const c = await one("select id from chat_conversations where teacher_id=$1 and student_id=$2", ...(u.role === "teacher" ? [u.id, peer] : [peer, u.id]));
    if (!c) {
        res.json([]);
        return;
    }
    await transaction(async () => {
        await one("update chat_conversations set unread_count=0 where id=$1", c.id);
        await one("update chat_messages set is_read=true where conversation_id=$1 and sender_id=$2", c.id, peer);
    });
    res.json(await rows("select m.*,t.title,t.test_code from chat_messages m left join tests t on t.id=m.attached_test_id where conversation_id=$1 order by m.id", c.id));
});
r.post("/chat", async (req, res) => {
    const u = res.locals.user, b = req.body, teacher = u.role === "teacher";
    let peers = await contacts(u);
    if (b.assignment) {
        check(teacher);
        const a = (await assignments(u.id)).find((x) => x.id === id.parse(b.assignment));
        check(a);
        peers = peers.filter((p) => sameClass(a, p));
    }
    else
        peers = peers.filter((p) => p.id === b.peer);
    check(peers.length, "No matching contacts", 400);
    const message = z.string().trim().max(4000).parse(b.message);
    const t = b.test_id
        ? await one("select * from tests where id=$1 and teacher_id=$2 and status='published'", id.parse(b.test_id), u.id)
        : null;
    check(!b.test_id || (teacher && t && peers.every((p) => matches(t, p))), "Test must be available to all recipients", 400);
    check(message || t, "Enter a message", 400);
    await transaction(async () => {
        for (const p of peers) {
            const c = await one("insert into chat_conversations(teacher_id,student_id,unread_count) values($1,$2,1) on conflict(teacher_id,student_id) do update set last_message_at=now(),unread_count=chat_conversations.unread_count+1 returning id", teacher ? u.id : p.id, teacher ? p.id : u.id);
            await one("insert into chat_messages(conversation_id,sender_id,message_text,attached_test_id) values($1,$2,$3,$4)", c.id, u.id, message, t?.id || null);
        }
    });
    for (const p of peers)
        io.to(p.id).emit("message", { from: u.id, name: u.name });
    res.json({ ok: true });
});
