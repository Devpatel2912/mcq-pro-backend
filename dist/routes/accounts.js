import { Router } from "express";
import bcrypt from "bcrypt";
import { randomUUID, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { one, rows, transaction, env } from "../config/db.js";
import { auth, audit, roles, tokens, identity, check, publicFields, } from "../middleware/auth.js";
import { revoke } from "../sockets/events.js";
import { field, id, validate, mapping, assignments, sameClass, contacts, } from "../controllers/scope.js";
export const accounts = Router();
const r = accounts;
const email = z.string().trim().toLowerCase().email();
const password = z
    .string()
    .min(10)
    .refine((v) => Buffer.byteLength(v) <= 72, "Maximum 72 bytes");
const student = z.object({
    email,
    name: field,
    institution: id,
    student_class: field,
    medium: field,
    student_group: field,
    division: field,
    roll_no: field,
    academic_year: field,
});
const institutions = () => rows("select i.*,standards,divisions,mediums,subjects,stream_groups from institutions i join academic_configurations a on a.institution_id=i.id order by name");
r.get("/schools", async (req, res) => {
    res.json((await institutions()).filter((x) => x.is_active));
});
r.use(["/login", "/signup", "/forgot"], rateLimit({ windowMs: 60000, limit: 15 }));
r.post("/signup", async (req, res) => {
    const s = student.parse(req.body);
    await validate(s);
    check(!(await one("select id from users where email=$1", s.email)), "Email already registered", 409);
    await one("insert into student_signup_requests(email,name,institution,student_class,medium,student_group,division,roll_no,academic_year,password_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", ...Object.values(s), await bcrypt.hash(password.parse(req.body.password), 12));
    res.json({ ok: true });
});
r.post("/login", async (req, res) => {
    const u = await one("select * from users where email=$1 and is_active", email.parse(req.body.email));
    if (!u ||
        !(await bcrypt.compare(z.string().parse(req.body.password), u.password_hash))) {
        await audit(u?.id || null, "Failed login");
        check(false, "Invalid email or password", 401);
    }
    const sid = randomUUID();
    const user = await one("update users set active_session_token=$1 where id=$2 and password_hash=$3 returning " +
        publicFields, sid, u.id, u.password_hash);
    check(user, "Please sign in again", 401);
    revoke(u.active_session_token);
    await audit(user.id, "Signed in");
    res.json(tokens(user, sid));
});
r.post("/refresh", async (req, res) => {
    const { user, sid } = await identity(req.body.refresh, "refresh");
    res.json(tokens(user, sid));
});
async function reset(u, pass) {
    await one("update users set password_hash=$1,must_change_password=true,active_session_token=null where id=$2", await bcrypt.hash(pass, 12), u.id);
    revoke(u.active_session_token);
}
r.post("/forgot", async (req, res) => {
    const u = await one("select * from users where email=$1 and is_active", email.parse(req.body.email));
    if (u && env.SMTP_URL) {
        const pass = randomBytes(15).toString("base64url");
        await nodemailer
            .createTransport(env.SMTP_URL)
            .sendMail({
            from: env.MAIL_FROM,
            to: u.email,
            subject: "MCQ Pro password reset",
            text: "Your temporary password is " + pass + ". Change it when signing in.",
        });
        await reset(u, pass);
        await audit(u.id, "Email password reset");
    }
    res.json({ emailEnabled: !!env.SMTP_URL });
});
r.use(auth);
r.post("/logout", async (req, res) => {
    await one("update users set active_session_token=null where active_session_token=$1", res.locals.sid);
    res.json({ ok: true });
    revoke(res.locals.sid);
});
r.post("/password", async (req, res) => {
    const { user, sid } = res.locals;
    check(await bcrypt.compare(z.string().parse(req.body.current), (await one("select password_hash from users where id=$1", user.id))
        .password_hash), "Incorrect current password", 400);
    const next = password.parse(req.body.password);
    check(next !== req.body.current, "Choose a different password", 400);
    const updated = await one("update users set password_hash=$1,must_change_password=false where active_session_token=$2 returning " +
        publicFields, await bcrypt.hash(next, 12), sid);
    check(updated, "Sign in again", 401);
    await audit(user.id, "Changed password");
    res.json(tokens(updated, sid));
});
const staff = roles("admin", "teacher");
r.get("/people", async (req, res) => {
    const u = res.locals.user, admin = u.role === "admin", teacher = u.role === "teacher";
    const list = admin
        ? await rows("select * from teacher_assignments")
        : teacher
            ? await assignments(u.id)
            : [];
    const pending = admin || teacher
        ? await rows("select id,name,email,institution,student_class,division,medium,student_group,academic_year,roll_no from student_signup_requests where status='pending'")
        : [];
    res.json({
        schools: admin ? await institutions() : undefined,
        assignments: list,
        people: admin
            ? await rows("select " +
                publicFields +
                " from users where role!='admin' order by name")
            : await contacts(u),
        pending: pending.filter((s) => admin || list.some((a) => sameClass(a, s))),
    });
});
r.post("/requests/:id", staff, async (req, res) => {
    const u = res.locals.user;
    await transaction(async () => {
        const s = await one("select * from student_signup_requests where id=$1 and status='pending' for update", id.parse(req.params.id));
        check(s &&
            (u.role === "admin" ||
                (await assignments(u.id)).some((a) => sameClass(a, s))));
        const status = z.enum(["approved", "rejected"]).parse(req.body.status);
        if (status === "approved") {
            await validate(s);
            await one("insert into users(email,name,institution,student_class,medium,student_group,division,roll_no,academic_year,password_hash,role) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'student')", ...Object.values(student.parse(s)), s.password_hash);
        }
        await one("update student_signup_requests set status=$1, reviewed_by=$2,password_hash=null where id=$3", status, u.id, s.id);
        await audit(u.id, status + " request " + s.id);
    });
    res.json({ ok: true });
});
r.use("/admin", roles("admin"));
r.post("/admin/reset", async (req, res) => {
    const u = await one("select * from users where id=$1 and role!='admin'", z.uuid().parse(req.body.id));
    check(u);
    const pass = randomBytes(12).toString("base64url");
    await reset(u, pass);
    await audit(res.locals.user.id, "Reset password for " + u.email);
    res.json({ password: pass });
});
r.post("/admin/student", async (req, res) => {
    const s = student.parse(req.body);
    await validate(s);
    const u = await one("update users set email=$1,name=$2,institution=$3,student_class=$4,medium=$5,student_group=$6,division=$7,roll_no=$8,academic_year=$9 where id=$10 and role='student' returning id", ...Object.values(s), z.uuid().parse(req.body.id));
    check(u);
    await audit(res.locals.user.id, "Updated student " + u.id);
    res.json(u);
});
r.post("/admin/teacher", async (req, res) => {
    const b = req.body;
    const teacher = await transaction(async () => {
        const u = b.id
            ? await one("select id from users where role='teacher' and id=$1", z.uuid().parse(b.id))
            : await one("insert into users(name,email,password_hash,role,must_change_password) values($1,$2,$3,'teacher',true) returning id", field.parse(b.name), email.parse(b.email), await bcrypt.hash(password.parse(b.password), 12));
        check(u);
        await one("delete from teacher_assignments where teacher_id=$1", u.id);
        for (const m of z.array(mapping).min(1).parse(b.assignments)) {
            check(m.standard !== "all" && m.division !== "all");
            await validate(m);
            await one("insert into teacher_assignments(teacher_id,institution,standard,division,medium,subject) values($1,$2,$3,$4,$5,$6)", u.id, ...Object.values(m));
        }
        await audit(res.locals.user.id, "Saved teacher " + u.id);
        return u;
    });
    res.json(teacher);
});
r.post("/admin/school", async (req, res) => {
    const list = z.array(field.refine((x) => x !== "all")).min(1);
    const b = z
        .object({
        id: id.optional(),
        name: field,
        is_active: z.boolean().default(true),
        standards: list,
        divisions: list,
        mediums: list,
        subjects: list,
        stream_groups: list,
    })
        .parse(req.body);
    await transaction(async () => {
        const i = b.id
            ? await one("update institutions set name=$1,is_active=$2 where id=$3 returning id", b.name, b.is_active, b.id)
            : await one("insert into institutions(name,is_active) values($1,$2) returning id", b.name, b.is_active);
        check(i);
        await one("insert into academic_configurations(institution_id,standards,divisions,mediums,subjects,stream_groups) values($1,$2,$3,$4,$5,$6) on conflict(institution_id) do update set standards=$2,divisions=$3,mediums=$4,subjects=$5,stream_groups=$6,updated_at=now()", i.id, b.standards, b.divisions, b.mediums, b.subjects, b.stream_groups);
        await audit(res.locals.user.id, "Saved institution " + b.name);
    });
    res.json({ ok: true });
});
r.get("/admin/system", async (req, res) => {
    res.json({
        keys: await rows("select id,label,is_active,created_at from gemini_api_keys order by id"),
        logs: await rows("select a.*,u.name from audit_logs a left join users u on u.id=a.user_id order by a.id desc limit 500"),
        database: (await one("select version() v")).v,
        backups: await rows("select * from test_backups order by id desc"),
        attempts: await rows("select * from attempt_backups order by id desc"),
    });
});
r.post("/admin/keys", async (req, res) => {
    const b = req.body;
    if (!b.id)
        await one("insert into gemini_api_keys(label,api_key,added_by) values($1,$2,$3)", field.parse(b.label), field.parse(b.api_key), res.locals.user.id);
    else if (b.remove === true)
        await one("delete from gemini_api_keys where id=$1", id.parse(b.id));
    else
        await one("update gemini_api_keys set is_active=$1 where id=$2", z.boolean().parse(b.is_active), id.parse(b.id));
    await audit(res.locals.user.id, "Changed Gemini key settings");
    res.json({ ok: true });
});
