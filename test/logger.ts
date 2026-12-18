import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createLogger, logRequest } from "../src/utils/logger.js";

test("severity filtering includes errors at every threshold", (t) => {
  const lines: string[] = [];
  for (const level of ["info", "warn", "error"] as const) {
    t.mock.method(console, level, (line: string) => lines.push(line));
  }
  for (const threshold of ["info", "warn", "error"]) {
    const log = createLogger(threshold);
    log.info("ready");
    log.warn("retry");
    log.error("failed");
  }
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).level),
    ["info", "warn", "error", "warn", "error", "error"],
  );
});

test("request logs use route templates and omit private data", async (t) => {
  const lines: string[] = [];
  for (const level of ["info", "warn", "error"] as const) {
    t.mock.method(console, level, (line: string) => lines.push(line));
  }
  const app = express();
  app.use(logRequest, express.json());
  app.post("/users/:id", (req, res) => res.sendStatus(req.body.status));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  for (const status of [200, 403, 500]) {
    const response = await fetch(
      "http://127.0.0.1:" + address.port + "/users/private-id?q=private-query",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer private-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status, password: "private-password" }),
      },
    );
    await response.text();
  }
  assert.doesNotMatch(lines.join(""), /private-/);
  const records = lines.map((line) => JSON.parse(line));
  assert.ok(
    records.every((r) => r.route === "/users/:id" && r.durationMs >= 0),
  );
  const expected =
    process.env.LOG_LEVEL === "error"
      ? ["error"]
      : process.env.LOG_LEVEL === "warn"
        ? ["warn", "error"]
        : ["info", "warn", "error"];
  assert.deepEqual(
    records.map((r) => r.level),
    expected,
  );
});
