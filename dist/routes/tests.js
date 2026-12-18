import { Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { rows, one, transaction } from "../config/db.js";
import { roles, check, audit } from "../middleware/auth.js";
import { target, field, id, matches, validate, assignments, } from "../controllers/scope.js";
import { io } from "../sockets/events.js";
import { pdfSource, bboxSchema } from "../services/pdf.js";
export const tests = Router();
const r = tests, teacher = roles("teacher"), student = roles("student");
const text = z.string().trim().min(1).max(10000);
const image = z
    .string()
    .regex(/^(?:\/api\/files\/[a-f0-9-]+\.(?:png|jpg|webp)|data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+)$/);
export const question = z.object({
    question_text: text,
    option_a: text,
    option_b: text,
    option_c: text,
    option_d: text,
    correct_answer: z.enum(["A", "B", "C", "D"]),
    explanation: z.string().max(10000).default(""),
    image_url: image.nullish(),
});
const schema = target.extend({
    level: z.enum(["boards", "neet", "jee"]).default("boards"),
    title: field,
    topic: z.string().trim().min(1).max(10000),
    duration_minutes: id.max(600),
    status: z.enum(["draft", "published"]),
    shuffle_questions: z.boolean(),
    scheduled_at: z.coerce.date().nullish(),
    questions: z
        .array(question.extend({
        pdf_source: pdfSource.nullish(),
        pdf_id: z.uuid().nullish(),
        question_number: z.number().int().positive().nullish(),
        page_number: z.number().int().positive().nullish(),
        bbox: bboxSchema.nullish(),
        correct_answer: question.shape.correct_answer.nullable(),
    }))
        .max(300),
});
const questions = (tid) => rows("select q.*, p.storage_url as pdf_url from questions q left join pdf_documents p on p.id=q.pdf_id where q.test_id=$1 order by q.order_index", tid);
const catalog = "select t.*,u.name teacher_name,(select count(*)::int from questions where test_id=t.id) question_count from tests t join users u on t.teacher_id=u.id ";
async function available(t, u) {
    check(t &&
        t.status === "published" &&
        matches(t, u) &&
        (!t.scheduled_at || +new Date(t.scheduled_at) <= Date.now()), "Test unavailable");
    check(await one("select id from institutions where id=$1 and is_active", u.institution));
}
r.get("/tests", async (req, res) => {
    const u = res.locals.user;
    let list = u.role === "student"
        ? await rows(catalog +
            "where t.institution=$1 and t.status='published' and exists(select 1 from institutions where id=$1 and is_active) order by t.id desc", u.institution)
        : u.role === "teacher"
            ? await rows(catalog + "where teacher_id=$1 order by t.id desc", u.id)
            : await rows(catalog + "order by t.id desc");
    if (u.role === "student")
        list = list
            .filter((t) => matches(t, u))
            .map(({ assigned_student_ids, ...t }) => t);
    const progress = u.role === "student"
        ? await rows("select test_id,deadline from in_progress_attempts where student_id=$1", u.id)
        : [];
    res.json({ list, progress });
});
r.get("/tests/:id", roles("teacher", "admin"), async (req, res) => {
    const u = res.locals.user;
    const t = await one("select * from tests where id=$1", id.parse(req.params.id));
    check(t && (u.role === "admin" || t.teacher_id === u.id));
    res.json({ ...t, questions: await questions(t.id) });
});
r.post("/tests", teacher, async (req, res) => {
    const b = schema.parse(req.body), uid = res.locals.user.id;
    for (const q of b.questions) {
        check(q.correct_answer || b.status === "draft", "Choose a correct answer for every question before publishing.", 400);
        if (q.pdf_source?.original)
            check(q.image_url === q.pdf_source.image &&
                (!q.pdf_source.manual || b.status === "draft"), "Review each PDF crop before publishing.", 400);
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
        const t = req.body.id
            ? await one("update tests set title=$1,institution=$2,subject=$3,topic=$4,standard=$5,division=$6,medium=$7,student_group=$8,duration_minutes=$9,status=$10,shuffle_questions=$11,scheduled_at=$12,assigned_student_ids=$13,level=$15,target_divisions=$16 where teacher_id=$14 and id=$17 and status='draft' returning *", ...args, id.parse(req.body.id))
            : await one("insert into tests(title,institution,subject,topic,standard,division,medium,student_group,duration_minutes,status,shuffle_questions,scheduled_at,assigned_student_ids,teacher_id,level,target_divisions,test_code) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning *", ...args, randomBytes(4).toString("hex").toUpperCase());
        check(t);
        await one("delete from questions where test_id=$1", t.id);
        for (const [i, q] of b.questions.entries())
            await one("insert into questions(test_id,order_index,question_text,option_a,option_b,option_c,option_d,correct_answer,explanation,image_url,pdf_source,pdf_id,question_number,page_number,bbox) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)", t.id, i, q.question_text, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.explanation, q.image_url ?? null, q.pdf_source ? JSON.stringify(q.pdf_source) : null, q.pdf_id ?? null, q.question_number ?? i + 1, q.page_number ?? null, q.bbox ? JSON.stringify(q.bbox) : null);
        await audit(uid, b.status + " test " + t.test_code);
        return t;
    });
    if (result.status === "published")
        await notify(result);
    res.json(result);
});
async function notify(t) {
    for (const s of await rows("select * from users where institution=$1 and role='student'", t.institution))
        if (matches(t, s))
            io.to(s.id).emit("test", {
                title: t.title,
                scheduled_at: t.scheduled_at,
            });
}
r.post("/tests/:id/status", roles("teacher", "admin"), async (req, res) => {
    const u = res.locals.user;
    await transaction(async () => {
        const t = await one("select * from tests where id=$1 for update", id.parse(req.params.id));
        check(t && (u.role === "admin" || t.teacher_id === u.id));
        check(!(await one("select id from in_progress_attempts where test_id=$1", t.id)), "Students are still taking this test", 409);
        const action = z
            .enum(["archive", "restore", "delete"])
            .parse(req.body.action);
        if (action === "archive") {
            check(t.status !== "archived");
            await one("insert into test_backups(test_id,snapshot) values($1,$2)", t.id, JSON.stringify({ ...t, questions: await questions(t.id) }));
            await one("insert into attempt_backups(test_id,snapshot) select test_id,to_jsonb(a) from attempts a where test_id=$1", t.id);
            await one("update tests set status='archived' where id=$1", t.id);
        }
        else {
            check(t.status === "archived");
            if (action === "delete")
                await one("delete from tests where id=$1", t.id);
            else
                await one("update tests set status=(select snapshot->>'status' from test_backups where test_id=$1 order by id desc limit 1) where id=$1", t.id);
        }
        await audit(u.id, action + " test " + t.test_code);
    });
    res.json({ ok: true });
});
r.post("/attempts/start", student, async (req, res) => {
    const u = res.locals.user;
    res.json(await transaction(async () => {
        const t = await one("select * from tests where test_code=$1 for update", field.parse(req.body.code).toUpperCase());
        await available(t, u);
        check(!(await one("select id from attempts where test_id=$1 and student_id=$2", t.id, u.id)), "Already submitted", 409);
        const p = await one("insert into in_progress_attempts(test_id,student_id,remaining_seconds,deadline) values($1,$2,$3,now()+$3::int*interval '1 second') on conflict(test_id,student_id) do update set updated_at=now() returning *", t.id, u.id, t.duration_minutes * 60);
        const qs = await rows("select id,question_text,option_a,option_b,option_c,option_d,image_url,case when pdf_source->>'original'='true' then pdf_source->>'labels' end as pdf_labels from questions where test_id=$1 order by order_index", t.id);
        return {
            ...p,
            title: t.title,
            shuffle: t.shuffle_questions,
            questions: qs,
            now: Date.now(),
        };
    }));
});
const progress = z.object({
    test_id: id,
    current_question_index: z.number().int().min(0),
    selected_answers: z.record(z.string().regex(/^[0-9]+$/), z.enum(["A", "B", "C", "D"])),
    revision: z.number().int().positive(),
});
async function finish(uid, tid, input, submit = true) {
    return transaction(async () => {
        const p = await one("select * from in_progress_attempts where test_id=$1 and student_id=$2 for update", tid, uid);
        if (!p) {
            const done = await one("select id from attempts where test_id=$1 and student_id=$2", tid, uid);
            check(done, "Start this test first", 409);
            return done;
        }
        const left = Math.ceil((+new Date(p.deadline) - Date.now()) / 1000);
        if (input && left > 0 && input.revision > Number(p.revision)) {
            p.selected_answers = input.selected_answers;
            if (!submit)
                await one("update in_progress_attempts set current_question_index=$1,selected_answers=$2,remaining_seconds=$3,revision=$4,updated_at=now() where id=$5", input.current_question_index, JSON.stringify(p.selected_answers), left, input.revision, p.id);
        }
        if (!submit && left > 0)
            return { remaining_seconds: left };
        const qs = await questions(tid);
        const score = qs.filter((q) => p.selected_answers[q.id] === q.correct_answer).length;
        const result = await one("insert into attempts(test_id,student_id,score,total_questions,selected_answers) values($1,$2,$3,$4,$5) returning id", tid, uid, score, qs.length, JSON.stringify(p.selected_answers));
        await one("delete from in_progress_attempts where id=$1", p.id);
        return result;
    });
}
r.patch("/attempts/in-progress", student, async (req, res) => {
    const b = progress.parse(req.body);
    res.json(await finish(res.locals.user.id, b.test_id, b, false));
});
r.post("/attempts", student, async (req, res) => {
    const b = progress.parse(req.body);
    res.json(await finish(res.locals.user.id, b.test_id, b));
});
r.get("/attempts", async (req, res) => {
    const u = res.locals.user;
    const sql = "select a.id,a.score,a.total_questions,a.submitted_at,a.student_id,a.test_id,t.title,t.subject,s.name from attempts a join users s on s.id=a.student_id join tests t on t.id=a.test_id ";
    const list = await rows(sql +
        (u.role === "student"
            ? "where a.student_id=$1 "
            : u.role === "teacher"
                ? "where t.teacher_id=$1 "
                : "") +
        "order by a.id desc", ...(u.role === "admin" ? [] : [u.id]));
    res.json(list);
});
r.get("/attempts/:id", async (req, res) => {
    const u = res.locals.user, a = await one("select a.*,t.title,t.subject,t.teacher_id,s.name from attempts a join tests t on t.id=a.test_id join users s on s.id=a.student_id where a.id=$1", id.parse(req.params.id));
    check(a && (u.role === "admin" || u.id === a.student_id || u.id === a.teacher_id));
    const review = (await questions(a.test_id)).map(({ pdf_source, ...q }) => ({
        ...q,
        pdf_labels: pdf_source?.original ? pdf_source.labels : null,
    }));
    res.json({ ...a, questions: review });
});
let last = Date.now();
export async function tick() {
    const now = Date.now();
    for (const p of await rows("select * from in_progress_attempts where deadline<=now()"))
        await finish(p.student_id, p.test_id);
    for (const t of await rows("select * from tests where status='published' and scheduled_at>$1 and scheduled_at<=$2", new Date(last), new Date(now)))
        await notify(t);
    last = now;
}
