import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { transaction } from "../../config/db.js";
import { audit, check } from "../../middleware/auth.js";
import { field, id, mapping, validate } from "../../utils/scope.js";
import {
  emailSchema,
  passwordSchema,
  resetAndRevoke,
  studentSignupSchema,
} from "../auth/service.js";
import * as model from "./model.js";

export async function resetUserPassword(adminId: string, targetId: unknown) {
  const u = await model.findNonAdminUser(z.uuid().parse(targetId));
  check(u);
  const pass = randomBytes(12).toString("base64url");
  await resetAndRevoke(u, pass);
  await audit(adminId, "Reset password for " + u.email);
  return { password: pass };
}

export async function updateStudent(adminId: string, body: any) {
  const s = studentSignupSchema.parse(body);
  await validate(s);
  const u = await model.updateStudent(
    Object.values(s),
    z.uuid().parse(body.id),
  );
  check(u);
  await audit(adminId, "Updated student " + u.id);
  return u;
}

export async function saveTeacher(adminId: string, b: any) {
  return transaction(async () => {
    const u = b.id
      ? await model.findTeacher(z.uuid().parse(b.id))
      : await model.createTeacher(
          field.parse(b.name),
          emailSchema.parse(b.email),
          await bcrypt.hash(passwordSchema.parse(b.password), 12),
        );
    check(u);
    await model.clearTeacherAssignments(u.id);
    for (const m of z.array(mapping).min(1).parse(b.assignments)) {
      check(m.standard !== "all" && m.division !== "all");
      await validate(m);
      await model.insertTeacherAssignment(u.id, Object.values(m));
    }
    await audit(adminId, "Saved teacher " + u.id);
    return u;
  });
}

export async function saveSchool(adminId: string, body: any) {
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
    .parse(body);
  await transaction(async () => {
    const i = await model.upsertInstitution(b.id, b.name, b.is_active);
    check(i);
    await model.upsertAcademicConfig(
      i.id,
      b.standards,
      b.divisions,
      b.mediums,
      b.subjects,
      b.stream_groups,
    );
    await audit(adminId, "Saved institution " + b.name);
  });
  return { ok: true };
}

export function getSystem() {
  return model.systemStatus();
}

export async function manageKey(adminId: string, b: any) {
  if (!b.id) {
    await model.insertGeminiKey(
      field.parse(b.label),
      field.parse(b.api_key),
      adminId,
    );
  } else if (b.remove === true) {
    await model.deleteGeminiKey(id.parse(b.id));
  } else {
    await model.toggleGeminiKey(z.boolean().parse(b.is_active), id.parse(b.id));
  }
  await audit(adminId, "Changed Gemini key settings");
  return { ok: true };
}
