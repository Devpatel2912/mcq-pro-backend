import { Router } from "express";
import { auth, roles } from "../../middleware/auth.js";
import * as controller from "./controller.js";

export const adminRoutes = Router();

adminRoutes.use("/admin", auth, roles("admin"));
adminRoutes.post("/admin/reset", controller.postReset);
adminRoutes.post("/admin/student", controller.postStudent);
adminRoutes.post("/admin/teacher", controller.postTeacher);
adminRoutes.post("/admin/school", controller.postSchool);
adminRoutes.get("/admin/system", controller.getSystem);
adminRoutes.post("/admin/keys", controller.postKeys);
