import "dotenv/config";
import type { RequestHandler } from "express";

const priority = { info: 0, warn: 1, error: 2 };
type Level = keyof typeof priority;
type Fields = {
  method?: string;
  route?: string;
  status?: number;
  durationMs?: number;
  port?: number;
  code?: string;
  keyId?: number;
  model?: string;
  questionCount?: number;
};

// Driver and SDK messages may contain SQL, credentials or submitted content.
export function errorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)
    ? code
    : undefined;
}

export function createLogger(minimum = process.env.LOG_LEVEL?.toLowerCase()) {
  const threshold =
    minimum === "warn" || minimum === "error" ? minimum : "info";
  function writer(level: Level) {
    return (message: string, fields?: Fields) => {
      if (priority[level] < priority[threshold]) return;
      console[level](
        JSON.stringify({
          time: new Date().toISOString(),
          level,
          message,
          ...fields,
        }),
      );
    };
  }
  return { info: writer("info"), warn: writer("warn"), error: writer("error") };
}

export const logger = createLogger();

export const logRequest: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.once("close", () => {
    const status = res.statusCode;
    const level =
      status >= 500
        ? "error"
        : status >= 400 || !res.writableFinished
          ? "warn"
          : "info";
    logger[level](
      res.writableFinished ? "HTTP request" : "HTTP request interrupted",
      {
        method: req.method,
        // Express's route template excludes actual path parameters and queries.
        route: req.route?.path ?? "unmatched",
        status,
        durationMs: Math.round(performance.now() - start),
        code: res.locals.errorCode,
      },
    );
  });
  next();
};
