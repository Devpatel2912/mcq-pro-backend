import { one, rows } from "../../config/db.js";

export const allInstitutions = () =>
  rows(
    "select i.*,standards,divisions,mediums,subjects,stream_groups from institutions i join academic_configurations a on a.institution_id=i.id order by name",
  );

export const findNonAdminUser = (userId: string) =>
  one("select * from users where id=$1 and role!='admin'", userId);

export const updateStudent = (args: unknown[], userId: string) =>
  one(
    "update users set email=$1,name=$2,institution=$3,student_class=$4,medium=$5,student_group=$6,division=$7,roll_no=$8,academic_year=$9 where id=$10 and role='student' returning id",
    ...args,
    userId,
  );

export const findTeacher = (teacherId: string) =>
  one("select id from users where role='teacher' and id=$1", teacherId);

export const createTeacher = (name: string, email: string, hash: string) =>
  one(
    "insert into users(name,email,password_hash,role,must_change_password) values($1,$2,$3,'teacher',true) returning id",
    name,
    email,
    hash,
  );

export const clearTeacherAssignments = (teacherId: string) =>
  one("delete from teacher_assignments where teacher_id=$1", teacherId);

export const insertTeacherAssignment = (teacherId: string, args: unknown[]) =>
  one(
    "insert into teacher_assignments(teacher_id,institution,standard,division,medium,subject) values($1,$2,$3,$4,$5,$6)",
    teacherId,
    ...args,
  );

export const upsertInstitution = (
  id: number | undefined,
  name: string,
  isActive: boolean,
) =>
  id
    ? one(
        "update institutions set name=$1,is_active=$2 where id=$3 returning id",
        name,
        isActive,
        id,
      )
    : one(
        "insert into institutions(name,is_active) values($1,$2) returning id",
        name,
        isActive,
      );

export const upsertAcademicConfig = (
  institutionId: number,
  standards: string[],
  divisions: string[],
  mediums: string[],
  subjects: string[],
  streamGroups: string[],
) =>
  one(
    "insert into academic_configurations(institution_id,standards,divisions,mediums,subjects,stream_groups) values($1,$2,$3,$4,$5,$6) on conflict(institution_id) do update set standards=$2,divisions=$3,mediums=$4,subjects=$5,stream_groups=$6,updated_at=now()",
    institutionId,
    standards,
    divisions,
    mediums,
    subjects,
    streamGroups,
  );

export const systemStatus = async () => ({
  keys: await rows(
    "select id,label,is_active,created_at from gemini_api_keys order by id",
  ),
  logs: await rows(
    "select a.*,u.name from audit_logs a left join users u on u.id=a.user_id order by a.id desc limit 500",
  ),
  database: (await one("select version() v")).v,
  backups: await rows("select * from test_backups order by id desc"),
  attempts: await rows("select * from attempt_backups order by id desc"),
});

export const insertGeminiKey = (
  label: string,
  apiKey: string,
  addedBy: string,
) =>
  one(
    "insert into gemini_api_keys(label,api_key,added_by) values($1,$2,$3)",
    label,
    apiKey,
    addedBy,
  );

export const deleteGeminiKey = (keyId: number) =>
  one("delete from gemini_api_keys where id=$1", keyId);

export const toggleGeminiKey = (isActive: boolean, keyId: number) =>
  one("update gemini_api_keys set is_active=$1 where id=$2", isActive, keyId);
