import { Server } from "socket.io";
import { origins } from "../config/db.js";
import { logger } from "../utils/logger.js";
import { identity } from "../middleware/auth.js";
export const io = new Server({
    cors: { origin: origins },
});
io.use(async (socket, next) => {
    try {
        const s = await identity(socket.handshake.auth.token);
        if (s.user.must_change_password)
            throw Error();
        socket.data = s;
        next();
    }
    catch {
        logger.warn("Socket authentication rejected");
        next(Error("Unauthorized"));
    }
});
io.on("connection", (socket) => {
    logger.info("Socket connected");
    const { sid, user, exp } = socket.data;
    socket.join([sid, user.id]);
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, exp * 1000 - Date.now()));
    socket.on("disconnect", () => {
        clearTimeout(timer);
        logger.info("Socket disconnected");
    });
});
export function revoke(sid, notify = true) {
    if (!sid)
        return;
    if (notify) {
        io.to(sid).emit("logout", "Session ended by a new login or password reset.");
    }
    io.in(sid).disconnectSockets(true);
}
