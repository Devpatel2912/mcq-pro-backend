import { one, rows } from "../config/db.js";
import { check } from "../middleware/auth.js";
import { z } from "zod";
export const field = z.string().trim().min(1).max(200);
export const id = z.coerce.number().int().positive();
export const mapping = z.object({
  institution: id,
  standard: field,
  division: field,
  medium: field,
  subject: field,
});
export const target = mapping.extend({
  student_group: field,
  assigned_student_ids: z.array(z.uuid()).nullable().default(null),
});
export const sameClass = (a: any, s: any) =>
  a.institution === s.institution &&
  a.medium === s.medium &&
  [s.student_class, "all"].includes(a.standard) &&
  [s.division, "all"].includes(a.division) &&
  (!a.target_divisions || a.target_divisions.includes(s.division));
export const matches = (a: any, s: any) =>
  sameClass(a, s) &&
  ["all", s.student_group].includes(a.student_group) &&
  (!a.assigned_student_ids || a.assigned_student_ids.includes(s.id)) &&
  (!a.academic_year || a.academic_year === s.academic_year);
export const assignments = (teacher: string) =>
  rows(
    "select a.* from teacher_assignments a join institutions i on i.id=a.institution where i.is_active and teacher_id=$1",
    teacher,
  );
export async function validate(a: any, teacher?: string) {
  const c = await one(
    "select c.* from academic_configurations c join institutions i on i.id=c.institution_id where i.is_active and institution_id=$1",
    a.institution,
  );
  check(
    c &&
      c.mediums.includes(a.medium) &&
      (!a.subject || c.subjects.includes(a.subject)) &&
      (!a.student_group ||
        a.student_group === "all" ||
        c.stream_groups.includes(a.student_group)),
    "Invalid academic settings",
    400,
  );
  const standards =
    a.standard === "all" ? c.standards : [a.standard || a.student_class];
  const divisions =
    a.division === "all" ? (a.target_divisions ?? c.divisions) : [a.division];
  check(divisions.length, "No assigned divisions for this class");
  const list = teacher ? await assignments(teacher) : [];
  for (const standard of standards)
    for (const division of divisions) {
      check(
        c.standards.includes(standard) && c.divisions.includes(division),
        "Invalid class",
        400,
      );
      if (teacher)
        check(
          list.some(
            (m) =>
              m.institution === a.institution &&
              m.standard === standard &&
              m.division === division &&
              m.subject === a.subject &&
              m.medium === a.medium,
          ),
          "You need assignments for every selected class",
        );
    }
  if (a.assigned_student_ids?.length) {
    const students = await rows(
      "select * from users where role='student' and id=any($1::uuid[])",
      a.assigned_student_ids,
    );
    check(
      students.length === a.assigned_student_ids.length &&
        students.every((s) => matches(a, s)),
      "Check selected students",
      400,
    );
  }
}
export async function contacts(u: any) {
  if (u.role === "admin") return [];
  const teacher = u.role === "teacher";
  return rows(
    `select distinct u.id,u.name,u.email,u.institution,u.medium,u.student_class,u.student_group,u.division,u.roll_no,u.academic_year,
 (select count(*) from chat_messages m join chat_conversations c on c.id=m.conversation_id where c.teacher_id=t.id and c.student_id=s.id and not m.is_read and m.sender_id=u.id)::int unread
 from teacher_assignments a join institutions i on a.institution=i.id and i.is_active join users t on t.id=a.teacher_id join users s on s.role='student' and s.institution=a.institution and s.medium=a.medium and s.student_class=a.standard and s.division=a.division join users u on u.id=${teacher ? "s" : "t"}.id where ${teacher ? "t" : "s"}.id=$1 and u.is_active order by u.name`,
    u.id,
  );
}
