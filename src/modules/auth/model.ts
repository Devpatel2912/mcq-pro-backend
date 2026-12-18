import { one, rows } from "../../config/db.js";
import { publicFields } from "../../middleware/auth.js";

export const activeInstitutions = () =>
  rows(
    "select i.*,standards,divisions,mediums,subjects,stream_groups from institutions i join academic_configurations a on a.institution_id=i.id where i.is_active order by name",
  );

export const findUserByEmail = (email: string) =>
  one("select * from users where email=$1 and is_active", email);

export const findUserEmailExists = (email: string) =>
  one("select id from users where email=$1", email);

export const createSignupRequest = (args: unknown[]) =>
  one(
    `insert into student_signup_requests(email,name,institution,student_class,medium,student_group,division,roll_no,academic_year,password_hash)
     values($1,$2,$3,$4,$5,$6,$7,mcq_signup_roll($3,$4,$7,$5),$8,$9)
     returning roll_no`,
    ...args,
  );

export const setActiveSession = (
  sid: string,
  userId: string,
  passwordHash: string,
) =>
  one(
    "update users set active_session_token=$1 where id=$2 and password_hash=$3 returning " +
      publicFields,
    sid,
    userId,
    passwordHash,
  );

export const clearActiveSession = (sid: string) =>
  one(
    "update users set active_session_token=null where active_session_token=$1",
    sid,
  );

export const getPasswordHash = (userId: string) =>
  one("select password_hash from users where id=$1", userId);

export const updateUserPassword = (passwordHash: string, sid: string) =>
  one(
    "update users set password_hash=$1,must_change_password=false where active_session_token=$2 returning " +
      publicFields,
    passwordHash,
    sid,
  );

export const resetUserPassword = (passwordHash: string, userId: string) =>
  one(
    "update users set password_hash=$1,must_change_password=true,active_session_token=null where id=$2",
    passwordHash,
    userId,
  );
