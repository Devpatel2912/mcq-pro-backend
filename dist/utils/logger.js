import "dotenv/config";
const priority = { info: 0, warn: 1, error: 2 };
// Driver and SDK messages may contain SQL, credentials or submitted content.
export function errorCode(error) {
    const code = error?.code;
    return typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)
        ? code
        : undefined;
}
export function createLogger(minimum = process.env.LOG_LEVEL?.toLowerCase()) {
    const threshold = minimum === "warn" || minimum === "error" ? minimum : "info";
    function writer(level) {
        return (message, fields) => {
            if (priority[level] < priority[threshold])
                return;
            console[level](JSON.stringify({
                time: new Date().toISOString(),
                level,
                message,
                ...fields,
            }));
        };
    }
    return { info: writer("info"), warn: writer("warn"), error: writer("error") };
}
export const logger = createLogger();
export const logRequest = (req, res, next) => {
    const start = performance.now();
    res.once("close", () => {
        const status = res.statusCode;
        const level = status >= 500
            ? "error"
            : status >= 400 || !res.writableFinished
                ? "warn"
                : "info";
        logger[level](res.writableFinished ? "HTTP request" : "HTTP request interrupted", {
            method: req.method,
            // Express's route template excludes actual path parameters and queries.
            route: req.route?.path ?? "unmatched",
            status,
            durationMs: Math.round(performance.now() - start),
            code: res.locals.errorCode,
        });
    });
    next();
};
