import { resolve } from "node:path";
import { z } from "zod";
import { transaction } from "../../config/db.js";
import { audit, check } from "../../middleware/auth.js";
import { io } from "../../sockets/events.js";
import {
  assignments,
  contacts,
  field,
  id,
  matches,
  sameClass,
  validate,
} from "../../utils/scope.js";
import { allInstitutions } from "../admin/model.js";
import { studentSignupSchema } from "../auth/service.js";
import { notifyStudents } from "../teacher/service.js";
import * as model from "./model.js";

const pathPattern =
  /^\/api\/files\/[a-f0-9-]+\.(pdf|docx?|pptx?|jpg|png|webp)$/;

const progressSchema = z.object({
  test_id: id,
  current_question_index: z.number().int().min(0),
  selected_answers: z.record(
    z.string().regex(/^[0-9]+$/),
    z.enum(["A", "B", "C", "D"]),
  ),
  revision: z.number().int().positive(),
});

async function checkAvailable(t: any, u: any) {
  check(
    t &&
      t.status === "published" &&
      matches(t, u) &&
      (!t.scheduled_at || +new Date(t.scheduled_at) <= Date.now()),
    "Test unavailable",
  );
  check(await model.findActiveInstitution(u.institution));
}

export async function listTests(u: any) {
  let list =
    u.role === "student"
      ? await model.listPublishedTestsForInstitution(u.institution)
      : u.role === "teacher"
        ? await model.listTeacherTests(u.id)
        : await model.listAllTests();
  if (u.role === "student") {
    list = list
      .filter((t) => matches(t, u))
      .map(({ assigned_student_ids, ...t }) => t);
  }
  const progress =
    u.role === "student" ? await model.listStudentProgress(u.id) : [];
  return { list, progress };
}

export async function startAttempt(u: any, rawCode: unknown) {
  return transaction(async () => {
    const t = await model.findTestByCodeForUpdate(
      field.parse(rawCode).toUpperCase(),
    );
    await checkAvailable(t, u);
    check(
      !(await model.findAttemptByTestAndStudent(t.id, u.id)),
      "Already submitted",
      409,
    );
    const p = await model.upsertInProgressAttempt(
      t.id,
      u.id,
      t.duration_minutes * 60,
    );
    const qs = await model.listExamQuestions(t.id);
    return {
      ...p,
      title: t.title,
      shuffle: t.shuffle_questions,
      questions: qs,
      now: Date.now(),
    };
  });
}

export async function finishAttempt(
  uid: string,
  tid: number,
  input?: z.infer<typeof progressSchema>,
  submit = true,
) {
  return transaction(async () => {
    const p = await model.findInProgressForUpdate(tid, uid);
    if (!p) {
      const done = await model.findAttemptByTestAndStudent(tid, uid);
      check(done, "Start this test first", 409);
      return done;
    }
    const left = Math.ceil((+new Date(p.deadline) - Date.now()) / 1000);
    if (input && left > 0 && input.revision > Number(p.revision)) {
      p.selected_answers = input.selected_answers;
      if (!submit) {
        await model.updateInProgressAttempt(
          input.current_question_index,
          JSON.stringify(p.selected_answers),
          left,
          input.revision,
          p.id,
        );
      }
    }
    if (!submit && left > 0) return { remaining_seconds: left };
    const qs = await model.listTestQuestions(tid);
    const score = qs.filter(
      (q) => p.selected_answers[q.id] === q.correct_answer,
    ).length;
    const result = await model.insertAttempt(
      tid,
      uid,
      score,
      qs.length,
      JSON.stringify(p.selected_answers),
    );
    await model.deleteInProgressAttempt(p.id);
    return result;
  });
}

export async function saveProgress(uid: string, body: any) {
  const b = progressSchema.parse(body);
  return finishAttempt(uid, b.test_id, b, false);
}

export async function submitAttempt(uid: string, body: any) {
  const b = progressSchema.parse(body);
  return finishAttempt(uid, b.test_id, b);
}

export function listAttempts(u: any) {
  return model.listAttempts(u.role, u.id);
}

export async function getAttemptDetail(u: any, rawId: unknown) {
  const a = await model.findAttemptDetail(id.parse(rawId));
  check(
    a && (u.role === "admin" || u.id === a.student_id || u.id === a.teacher_id),
  );
  const review = (await model.listTestQuestions(a.test_id)).map(
    ({ pdf_source, ...q }) => ({
      ...q,
      pdf_labels: pdf_source?.original
        ? pdf_source.labels
        : (q.bbox?.labels ?? null),
    }),
  );
  return { ...a, questions: review };
}

let lastTick = Date.now();
export async function tick() {
  const now = Date.now();
  for (const p of await model.listExpiredInProgress()) {
    await finishAttempt(p.student_id, p.test_id);
  }
  for (const t of await model.listNewlyLiveScheduledTests(
    new Date(lastTick),
    new Date(now),
  )) {
    await notifyStudents(t);
  }
  lastTick = now;
}

export async function listMaterials(u: any) {
  const list = await model.listMaterials();
  return list
    .filter(
      (m) =>
        u.role === "admin" ||
        m.teacher_id === u.id ||
        (u.role === "student" && matches(m, u)),
    )
    .map((m) =>
      u.role === "student" ? { ...m, assigned_student_ids: undefined } : m,
    );
}

export async function resolveFilePath(u: any, name: string) {
  const url = "/api/files/" + name;
  check(pathPattern.test(url));
  if (u.role === "student") {
    const m = await model.findMaterialsByUrl(url);
    const q = await model.findStudentQuestionAccess(url, u.id);
    check(q || m.some((x) => matches(x, u)));
  }
  return resolve("uploads", name);
}

export async function getPeople(u: any) {
  const admin = u.role === "admin";
  const teacher = u.role === "teacher";
  const list = admin
    ? await model.listAllTeacherAssignments()
    : teacher
      ? await assignments(u.id)
      : [];
  const pending =
    admin || teacher ? await model.listPendingSignupRequests() : [];
  return {
    schools: admin ? await allInstitutions() : undefined,
    assignments: list,
    people: admin ? await model.listNonAdminUsers() : await contacts(u),
    pending: pending.filter((s) => admin || list.some((a) => sameClass(a, s))),
  };
}

export async function handleSignupRequest(
  u: any,
  rawId: unknown,
  rawStatus: unknown,
) {
  await transaction(async () => {
    const s = await model.findPendingRequestForUpdate(id.parse(rawId));
    check(
      s &&
        (u.role === "admin" ||
          (await assignments(u.id)).some((a) => sameClass(a, s))),
    );
    const status = z.enum(["approved", "rejected"]).parse(rawStatus);
    if (status === "approved") {
      await validate(s);
      await model.approveStudentUser(
        Object.values(studentSignupSchema.parse(s)),
        s.password_hash,
      );
    }
    await model.updateSignupRequestStatus(status, u.id, s.id);
    await audit(u.id, status + " request " + s.id);
  });
  return { ok: true };
}

export async function getChatMessages(u: any, peer: string) {
  check((await contacts(u)).some((p) => p.id === peer));
  const [teacherId, studentId] =
    u.role === "teacher" ? [u.id, peer] : [peer, u.id];
  const c = await model.findConversation(teacherId, studentId);
  if (!c) return [];
  await transaction(async () => {
    await model.markConversationRead(c.id, peer);
  });
  return model.listMessages(c.id);
}

export async function sendChatMessage(u: any, b: any) {
  const teacher = u.role === "teacher";
  let peers = await contacts(u);
  if (b.assignment) {
    check(teacher);
    const a = (await assignments(u.id)).find(
      (x) => x.id === id.parse(b.assignment),
    );
    check(a);
    peers = peers.filter((p) => sameClass(a, p));
  } else {
    peers = peers.filter((p) => p.id === b.peer);
  }
  check(peers.length, "No matching contacts", 400);
  const message = z.string().trim().max(4000).parse(b.message);
  const t = b.test_id
    ? await model.findPublishedTeacherTest(id.parse(b.test_id), u.id)
    : null;
  check(
    !b.test_id || (teacher && t && peers.every((p) => matches(t, p))),
    "Test must be available to all recipients",
    400,
  );
  check(message || t, "Enter a message", 400);
  await transaction(async () => {
    for (const p of peers) {
      const c = await model.upsertConversation(
        teacher ? u.id : p.id,
        teacher ? p.id : u.id,
      );
      await model.insertChatMessage(c.id, u.id, message, t?.id || null);
    }
  });
  for (const p of peers) {
    io.to(p.id).emit("message", { from: u.id, name: u.name });
  }
  return { ok: true };
}
