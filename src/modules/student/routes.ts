import { Router } from "express";
import { auth, roles } from "../../middleware/auth.js";
import * as controller from "./controller.js";

export const studentRoutes = Router();
const student = roles("student");
const staff = roles("admin", "teacher");

studentRoutes.use(auth);
studentRoutes.get("/tests", controller.getTests);
studentRoutes.post("/attempts/start", student, controller.postAttemptStart);
studentRoutes.patch(
  "/attempts/in-progress",
  student,
  controller.patchInProgress,
);
studentRoutes.post("/attempts", student, controller.postAttemptSubmit);
studentRoutes.get("/attempts", controller.getAttempts);
studentRoutes.get("/attempts/:id", controller.getAttempt);

studentRoutes.get("/materials", controller.getMaterials);
studentRoutes.get("/files/:name", controller.getFile);
studentRoutes.get("/people", controller.getPeople);
studentRoutes.post("/requests/:id", staff, controller.postSignupRequest);

studentRoutes.use("/chat", roles("student", "teacher"));
studentRoutes.get("/chat/:id", controller.getChat);
studentRoutes.post("/chat", controller.postChat);
