import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { env, one } from "../config/db.js";
export function check(condition, message = "Access denied", status = 403) {
    if (!condition)
        throw Object.assign(Error(message), { status });
}
if (env.NODE_ENV === "production")
    check((env.JWT_SECRET?.length || 0) >= 32, "Set JWT_SECRET");
const secret = env.JWT_SECRET || randomBytes(48);
export const publicFields = "id,email,name,role,institution,student_class,division,medium,student_group,roll_no,academic_year,must_change_password,is_active";
export function tokens(u, sid) {
    const sign = (type, expiresIn) => jwt.sign({ sub: u.id, sid, type }, secret, { expiresIn });
    return {
        user: u,
        access: sign("access", 900),
        refresh: sign("refresh", 604800),
    };
}
export async function identity(token, type = "access") {
    let p;
    try {
        p = jwt.verify(token, secret);
    }
    catch {
        check(false, "Session expired", 401);
    }
    check(p.type === type, "Invalid token", 401);
    const user = await one("select " +
        publicFields +
        " from users where id=$1 and active_session_token=$2 and is_active", p.sub, p.sid);
    check(user, "Session ended. You may have signed in on another device.", 401);
    return { user, sid: p.sid, exp: p.exp };
}
export const auth = async (req, res, next) => {
    const session = await identity(req.headers.authorization?.slice(7) || "");
    Object.assign(res.locals, session);
    check(!session.user.must_change_password ||
        ["/password", "/logout"].includes(req.path), "Change your password first");
    next();
};
export const roles = (...roles) => (req, res, next) => {
    check(roles.includes(res.locals.user.role));
    next();
};
export const audit = (id, action) => one("insert into audit_logs(user_id,action) values($1,$2)", id, action);
