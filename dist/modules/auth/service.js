import bcrypt from "bcrypt";
import { randomUUID, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { z } from "zod";
import { env } from "../../config/db.js";
import { audit, check, identity, tokens } from "../../middleware/auth.js";
import { revoke } from "../../sockets/events.js";
import { field, id, validate } from "../../utils/scope.js";
import * as model from "./model.js";
export const emailSchema = z.string().trim().toLowerCase().email();
export const passwordSchema = z
    .string()
    .min(10)
    .refine((v) => Buffer.byteLength(v) <= 72, "Maximum 72 bytes");
export const studentSignupSchema = z.object({
    email: emailSchema,
    name: field,
    institution: id,
    student_class: field,
    medium: field,
    student_group: field,
    division: field,
    roll_no: field,
    academic_year: field,
});
export async function listSchools() {
    return model.activeInstitutions();
}
const registration = studentSignupSchema
    .omit({ roll_no: true, academic_year: true })
    .extend({
    student_group: z.enum(["Biology", "Math"]),
    password: passwordSchema,
    confirm_password: z.string(),
});
export async function signupStudent(body) {
    const { password, confirm_password, ...s } = registration.parse(body);
    check(password === confirm_password, "Passwords do not match", 400);
    check(s.division !== "all", "Choose a division", 400);
    await validate(s);
    check(!(await model.findUserEmailExists(s.email)), "Email already registered", 409);
    const now = new Date();
    const start = now.getUTCFullYear() - (now.getUTCMonth() < 3 ? 1 : 0);
    const { roll_no } = await model.createSignupRequest([
        s.email,
        s.name,
        s.institution,
        s.student_class,
        s.medium,
        s.student_group,
        s.division,
        start + "-" + (start + 1),
        await bcrypt.hash(password, 12),
    ]);
    return {
        ok: true,
        roll_no,
        subjects: ["Physics", "Chemistry", s.student_group],
    };
}
export async function login(body) {
    const u = await model.findUserByEmail(emailSchema.parse(body.email));
    if (!u ||
        !(await bcrypt.compare(z.string().parse(body.password), u.password_hash))) {
        await audit(u?.id || null, "Failed login");
        check(false, "Invalid email or password", 401);
    }
    const sid = randomUUID();
    const user = await model.setActiveSession(sid, u.id, u.password_hash);
    check(user, "Please sign in again", 401);
    revoke(u.active_session_token);
    await audit(user.id, "Signed in");
    return tokens(user, sid);
}
export async function refresh(refreshToken) {
    const { user, sid } = await identity(refreshToken, "refresh");
    return tokens(user, sid);
}
export async function resetAndRevoke(u, pass) {
    await model.resetUserPassword(await bcrypt.hash(pass, 12), u.id);
    revoke(u.active_session_token);
}
export async function forgotPassword(rawEmail) {
    const u = await model.findUserByEmail(emailSchema.parse(rawEmail));
    if (u && env.SMTP_URL) {
        const pass = randomBytes(15).toString("base64url");
        await nodemailer.createTransport(env.SMTP_URL).sendMail({
            from: env.MAIL_FROM,
            to: u.email,
            subject: "MCQ Pro password reset",
            text: "Your temporary password is " + pass + ". Change it when signing in.",
        });
        await resetAndRevoke(u, pass);
        await audit(u.id, "Email password reset");
    }
    return { emailEnabled: !!env.SMTP_URL };
}
export async function logout(sid) {
    await model.clearActiveSession(sid);
    revoke(sid, false);
    return { ok: true };
}
export async function changePassword(userId, sid, body) {
    const currentRow = await model.getPasswordHash(userId);
    check(await bcrypt.compare(z.string().parse(body.current), currentRow.password_hash), "Incorrect current password", 400);
    const next = passwordSchema.parse(body.password);
    check(next !== body.current, "Choose a different password", 400);
    const updated = await model.updateUserPassword(await bcrypt.hash(next, 12), sid);
    check(updated, "Sign in again", 401);
    await audit(userId, "Changed password");
    return tokens(updated, sid);
}
