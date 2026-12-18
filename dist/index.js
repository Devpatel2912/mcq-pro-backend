import { close, env, init, origins } from "./config/db.js";
import { errorCode, logger, logRequest } from "./utils/logger.js";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { createServer } from "node:http";
import { ZodError } from "zod";
import { MulterError } from "multer";
import { authRoutes } from "./modules/auth/routes.js";
import { adminRoutes } from "./modules/admin/routes.js";
import { teacherRoutes } from "./modules/teacher/routes.js";
import { studentRoutes } from "./modules/student/routes.js";
import { tick } from "./modules/student/service.js";
import { io } from "./sockets/events.js";
const app = express();
app.use(logRequest, helmet(), cors({ origin: origins }), express.json({ limit: "5mb" }));
app.use("/api", authRoutes, adminRoutes, teacherRoutes, studentRoutes);
const errors = (err, req, res, next) => {
    res.locals.errorCode = errorCode(err);
    if (res.headersSent)
        return next(err);
    if (err instanceof ZodError) {
        const e = err.issues[0];
        res.status(400).json({ error: e.path.join(".") + " " + e.message });
        return;
    }
    if (err instanceof MulterError) {
        res.status(400).json({ error: err.message });
        return;
    }
    if (err.code === "23505") {
        res.status(409).json({
            error: "Duplicate entry. Check email, roll number, assignments or questions.",
        });
        return;
    }
    res
        .status(err.status || 500)
        .json({ error: err.status ? err.message : "Server error" });
};
app.use(errors);
export const server = createServer(app);
io.attach(server);
export async function start(port = Number(env.PORT || 4000)) {
    await init();
    logger.info("Database ready");
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, env.HOST || "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
        });
    });
    const address = server.address();
    logger.info("MCQ Pro API listening", {
        port: typeof address === "object" && address ? address.port : port,
    });
    let busy = false;
    const timer = setInterval(async () => {
        if (busy)
            return;
        busy = true;
        try {
            await tick();
        }
        catch (e) {
            logger.error("Scheduled test processing failed", { code: errorCode(e) });
        }
        finally {
            busy = false;
        }
    }, 2000);
    server.once("close", () => clearInterval(timer));
}
if (env.NODE_ENV !== "test") {
    try {
        await start();
    }
    catch (error) {
        const code = errorCode(error);
        if (code === "EADDRINUSE") {
            logger.error("Port in use. Stop the other server or change PORT.", {
                code,
                port: Number(env.PORT || 4000),
            });
        }
        else {
            logger.error("API startup failed. Check database and server settings.", {
                code,
            });
        }
        process.exitCode = 1;
        await close();
    }
}
