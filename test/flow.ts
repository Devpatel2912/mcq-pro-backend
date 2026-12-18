import test from "node:test";
import assert from "node:assert/strict";
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "",
  DATA_DIR: "memory://",
  ADMIN_PASSWORD: "Temporary123",
  ADMIN_EMAIL: "admin@example.org",
});
test("multi-role lifecycle", async (t) => {
  const { start, server } = await import("../src/index.js");
  const { close, one } = await import("../src/config/db.js");
  const { io } = await import("../src/sockets/events.js");
  await start(0);
  t.after(async () => {
    await io.close();
    await close();
  });
  const url = "http://127.0.0.1:" + (server.address() as any).port + "/api/";
  async function call(path: string, token = "", body?: any, status = 200) {
    const response = await fetch(url + path, {
      method: body ? (path.endsWith("in-progress") ? "PATCH" : "POST") : "GET",
      headers: {
        authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as any;
    assert.equal(response.status, status, path + " " + result.error);
    return result;
  }
  const login = async (role: string, password = "Temporary123") =>
    (await call("login", "", { email: role + "@example.org", password }))
      .access;
  const change = async (role: string) =>
    (
      await call("password", await login(role), {
        current: "Temporary123",
        password: "Permanent123",
      })
    ).access;
  const a = await change("admin");
  await call("admin/school", a, {
    name: "Academy",
    standards: ["12"],
    divisions: ["A", "B"],
    mediums: ["Gujarati"],
    subjects: ["Physics"],
    stream_groups: ["Math"],
  });
  const m = {
    institution: 1,
    standard: "12",
    division: "A",
    subject: "Physics",
    medium: "Gujarati",
  };
  await call("admin/teacher", a, {
    name: "Teacher",
    email: "teacher@example.org",
    password: "Temporary123",
    assignments: [m],
  });
  const teacher = await change("teacher");
  const registration = {
    ...m,
    name: "Student",
    email: "student@example.org",
    password: "Temporary123",
    student_class: "12",
    confirm_password: "Temporary123",
    roll_no: "999",
    student_group: "Math",
  };
  await call("signup", "", { ...registration, confirm_password: "wrong" }, 400);
  await call("signup", "", { ...registration, student_group: "all" }, 400);
  const registered = await call("signup", "", registration);
  assert.equal(registered.roll_no, "1");
  assert.deepEqual(registered.subjects, ["Physics", "Chemistry", "Math"]);
  const second = await call("signup", "", {
    ...registration,
    email: "other@example.org",
  });
  assert.equal(second.roll_no, "2");
  await call("requests/1", teacher, { status: "approved" });
  assert.equal(
    (await one("select roll_no from users where role='student'")).roll_no,
    "1",
  );
  const s = await login("student");
  await call("admin/system", s, undefined, 403);
  const data = {
    ...m,
    student_group: "all",
    title: "Light",
    topic: "Optics",
    duration_minutes: 10,
    shuffle_questions: true,
    status: "published",
    questions: [
      {
        question_text: "પ્રકાશ?",
        option_a: "a",
        option_b: "b",
        option_c: "c",
        option_d: "d",
        correct_answer: "B",
      },
    ],
  };
  await call("tests", teacher, { ...data, division: "B" }, 403);
  let extracted: any[] = [];
  await t.test(
    "teacher generation, key failover and local PDF extraction",
    async (t) => {
      const params = {
        ...m,
        mode: "topic",
        count: 1,
        level: "jee",
        topic: "Optics",
        engine: "gemini-2.5-flash",
      };
      await call("generate", s, params, 403);
      await call("generate", teacher, params, 400);
      await call("generate", teacher, { ...params, engine: "unknown" }, 400);
      await call("generate", teacher, { ...params, mode: "pdf" }, 400);
      await one(
        "insert into gemini_api_keys(label,api_key,is_active) values ('a','sample1',true),('b','sample2',true),('c','disabled',false)",
      );
      const calls: { key: string | null; url: string; parts: any[] }[] = [];
      const localFetch = globalThis.fetch;
      t.mock.method(
        globalThis,
        "fetch",
        async (input: string, init: RequestInit) => {
          if (input.startsWith(url)) return localFetch(input, init);
          const parts = JSON.parse(String(init.body)).contents[0].parts;
          calls.push({
            url: input,
            key: new Headers(init.headers).get("x-goog-api-key"),
            parts,
          });
          if (calls.length === 1)
            return Response.json(
              {
                error: {
                  message: "invalid",
                  details: [{ reason: "API_KEY_INVALID" }],
                },
              },
              { status: 400 },
            );
          const text = JSON.stringify(
            parts.some((p: any) => p.inlineData)
              ? { item0: "D", item1: "UNKNOWN" }
              : {
                  questions: [
                    {
                      ...data.questions[0],
                      question_text: "Item " + calls.length,
                    },
                  ],
                  more: calls.length === 3,
                },
          );
          return Response.json({
            candidates: [
              {
                finishReason: "STOP",
                content: { parts: [{ text }], role: "model" },
              },
            ],
          });
        },
      );
      const generated = await call("generate", teacher, params);
      assert.equal(generated.length, 1);
      assert.notEqual(calls[0].key, calls[1].key);
      assert.match(calls[1].url, /gemini-2.5-flash:/);
      assert.match(calls[1].parts[0].text, /JEE.*Physics.*Gujarati/);
      const { execFileSync } = await import("node:child_process");
      const bytes = execFileSync(process.env.PDF_PYTHON || "python", [
        "-c",
        `
import pymupdf as p,sys
d=p.open()
page=d.new_page(width=480,height=380)
page.insert_text((25,30),"1. Which shape is shown here?")
page.draw_circle((100,95),42,color=(0,0.5,0.3),width=3)
page.insert_text((25,165),"A. Square    B. Circle    C. Triangle    D. Rectangle")
page.insert_text((25,210),"2. What is 2 + 3?")
page.insert_text((25,235),"A. 3    B. 4    C. 5    D. 6")
page.insert_text((25,290),"Answer key: 1. B")
sys.stdout.buffer.write(d.tobytes())
`,
      ]);
      const form = new FormData();
      await one("update gemini_api_keys set is_active=false");
      form.append(
        "file",
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
        "paper.pdf",
      );
      form.append("mode", "pdf");
      const headers = { Authorization: "Bearer " + teacher };
      for (const route of ["pdf/extract", "generate"]) {
        const response = await fetch(url + route, {
          method: "POST",
          headers,
          body: form,
        });
        assert.equal(response.status, 200);
        const pdf = (await response.json()) as any[];
        assert.equal(pdf.length, 2);
        assert.equal(pdf[0].correct_answer, "B");
        assert.equal(pdf[0].option_b, "Circle");
        assert.equal(pdf[1].correct_answer, null);
        assert.equal(calls.length, 2, "PDF must not call Gemini");
        if (route === "generate") continue;
        extracted = pdf;
        const source = pdf[0].pdf_source;
        const path = "pdf/" + source.id;
        assert.equal(
          (await fetch(url + path + "/pages/1", { headers })).status,
          200,
        );
        await call(path + "/pages/1", s, undefined, 403);
        await call(path + "/crop", teacher, { parts: source.parts });
        await call("tests", teacher, { ...data, questions: pdf }, 400);
      }
      const endpoint = "pdf/" + extracted[0].pdf_source.id + "/answers";
      const payload = {
        crops: [extracted[1].pdf_source.parts, extracted[0].pdf_source.parts],
      };
      await call(endpoint, s, payload, 403);
      await call(endpoint, teacher, payload, 400);
      await one(
        "update gemini_api_keys set is_active=true where label in ('a','b')",
      );
      const suggestions = await call(endpoint, teacher, payload);
      assert.deepEqual(suggestions, ["D", null]);
      assert.equal(calls.length, 3);
      assert.equal(calls[2].parts[1].inlineData.mimeType, "image/jpeg");
      assert.equal(calls[2].parts[3].inlineData.mimeType, "image/jpeg");
      extracted[1].correct_answer = suggestions[0];
      assert.ok(calls.every((c) => c.key && c.key !== "disabled"));
    },
  );
  const exam = await call("tests", teacher, data);
  assert.equal(exam.level, "boards");
  const draft = await call("tests", teacher, {
    ...data,
    status: "draft",
    level: "neet",
    division: "all",
  });
  assert.deepEqual(draft.target_divisions, ["A"]);
  const { matches } = await import("../src/utils/scope.js");
  assert.equal(
    matches(draft, { ...m, student_class: "12", division: "B" }),
    false,
  );
  const edited = await call("tests", teacher, {
    ...draft,
    questions: data.questions,
    level: "jee",
  });
  assert.equal(edited.level, "jee");
  await call("tests", teacher, { ...data, level: "invalid" }, 400);
  const begin = { code: exam.test_code };
  const p = await call("attempts/start", s, begin);
  assert.equal(p.questions[0].correct_answer, undefined);
  const answer = {
    test_id: exam.id,
    current_question_index: 0,
    selected_answers: { [p.questions[0].id]: "B" },
    revision: 1,
  };
  await call("attempts/in-progress", s, answer);
  // Socket.IO's default namespace over Engine.IO 4, using Node's WebSocket.
  const socket = new WebSocket(
    url
      .replace("http:", "ws:")
      .replace("/api/", "/socket.io/?transport=websocket&EIO=4"),
  );
  const connected = Promise.withResolvers<void>();
  const revoked = Promise.withResolvers<void>();
  const timeout = setTimeout(() => socket.close(), 15000);
  t.after(() => {
    clearTimeout(timeout);
    socket.close();
  });
  socket.onmessage = ({ data }) => {
    if (data.startsWith("0")) socket.send("40" + JSON.stringify({ token: s }));
    if (data.startsWith("40")) connected.resolve();
    if (data.startsWith("42") && JSON.parse(data.slice(2))[0] === "logout")
      revoked.resolve();
  };
  socket.onclose = () => {
    connected.reject(Error("Missing authenticated socket connection"));
    revoked.reject(Error("Missing logout event"));
  };
  await connected.promise;
  const next = await login("student");
  await revoked.promise;
  await call("people", s, undefined, 401);
  const resumed = await call("attempts/start", next, begin);
  assert.equal(p.deadline, resumed.deadline);
  assert.deepEqual(resumed.selected_answers, answer.selected_answers);
  const result = await call("attempts", next, answer);
  assert.equal((await call("attempts/" + result.id, next)).score, 1);
  await call("attempts/start", next, begin, 409);
  assert.equal(await one("select id from in_progress_attempts"), undefined);
  await call("materials", teacher, {
    ...data,
    url: "https://youtu.be/example",
    material_type: "youtube",
  });
  assert.equal((await call("materials", next)).length, 1);
  await call("chat", teacher, {
    assignment: 1,
    message: "Hello",
    test_id: exam.id,
  });
  const peer = (await call("people", next)).people[0];
  assert.equal(
    (await call("chat/" + peer.id, next))[0].test_code,
    exam.test_code,
  );
  await call("tests/1/status", teacher, { action: "archive" });
  assert.equal((await call("admin/system", a)).attempts.length, 1);
  await call("tests/1/status", teacher, { action: "restore" });
  const timed = await call("tests", teacher, { ...data, title: "Timed" });
  const timedStart = await call("attempts/start", next, {
    code: timed.test_code,
  });
  const timedAnswer = {
    ...answer,
    test_id: timed.id,
    selected_answers: { [timedStart.questions[0].id]: "B" },
    revision: 2,
  };
  await call("attempts/in-progress", next, timedAnswer);
  await call("attempts/in-progress", next, {
    ...timedAnswer,
    revision: 1,
    selected_answers: {},
  });
  await one("update in_progress_attempts set deadline=now()");
  const { tick } = await import("../src/modules/student/service.js");
  await tick();
  assert.equal((await call("attempts", next))[0].score, 1);
  await t.test(
    "PDF draft, original diagram, answer key and scoring",
    async () => {
      const saved = await call("tests", teacher, {
        ...data,
        title: "PDF",
        questions: extracted,
        status: "draft",
      });
      const opened = await call("tests/" + saved.id, teacher);
      assert.equal(opened.questions[1].correct_answer, "D");
      assert.deepEqual(opened.questions[0].pdf_source, extracted[0].pdf_source);
      opened.questions[1].correct_answer = "C";
      const paper = await call("tests", teacher, {
        ...opened,
        status: "published",
      });
      const image = opened.questions[0].image_url;
      await call(image.slice(5), next, undefined, 403);
      const started = await call("attempts/start", next, {
        code: paper.test_code,
      });
      const [first, second] = started.questions;
      assert.equal(first.image_url, image);
      assert.equal(first.pdf_labels, "ABCD");
      assert.equal(first.pdf_source, undefined);
      assert.equal(first.correct_answer, undefined);
      const response = await fetch(url + image.slice(5), {
        headers: { Authorization: "Bearer " + next },
      });
      assert.equal(response.headers.get("content-type"), "image/png");
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.toString("ascii", 1, 4), "PNG");
      const done = await call("attempts", next, {
        ...answer,
        test_id: paper.id,
        selected_answers: { [first.id]: "B", [second.id]: "C" },
      });
      const review = await call("attempts/" + done.id, next);
      assert.equal(review.score, 2);
      assert.equal(review.questions[0].pdf_labels, "ABCD");
      assert.equal(review.questions[0].pdf_source, undefined);
    },
  );
  const reset = await call("admin/reset", a, {
    id: (await call("people", teacher)).people[0].id,
  });
  await call("people", next, undefined, 401);
  await call("tests", await login("student", reset.password), undefined, 403);
});

