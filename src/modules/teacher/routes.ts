import { Router } from "express";
import multer from "multer";
import { auth, roles } from "../../middleware/auth.js";
import * as controller from "./controller.js";

export const teacherRoutes = Router();
const teacher = roles("teacher");
const upload = multer({
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
}).single("file");

teacherRoutes.use(auth);
teacherRoutes.get("/tests/:id", roles("teacher", "admin"), controller.getTest);
teacherRoutes.post("/tests", teacher, controller.postTest);
teacherRoutes.post(
  "/tests/:id/status",
  roles("teacher", "admin"),
  controller.postTestStatus,
);
teacherRoutes.post("/tests/:id/share", teacher, controller.postShareTest);

teacherRoutes.post("/pdf/extract", teacher, upload, controller.postPdfExtract);
teacherRoutes.post("/pdf/suggest", teacher, controller.postPdfSuggest);
teacherRoutes.post("/pdf/:id/answers", teacher, controller.postPdfAnswers);
teacherRoutes.get("/pdf/:id/pages/:page", teacher, controller.getPdfPage);
teacherRoutes.post("/pdf/:id/crop", teacher, controller.postPdfCrop);

teacherRoutes.get("/v1/pdf/:id/file", controller.getPdfFile);
teacherRoutes.get(
  "/v1/mcq/:id/editor",
  roles("teacher", "admin"),
  controller.getMcqEditor,
);
teacherRoutes.patch(
  "/v1/mcq/:id",
  roles("teacher", "admin"),
  controller.patchMcq,
);

teacherRoutes.post("/generate", teacher, upload, controller.postGenerate);
teacherRoutes.post("/files", teacher, upload, controller.postFiles);
teacherRoutes.post("/materials", teacher, controller.postMaterials);
teacherRoutes.delete(
  "/materials/:id",
  roles("admin", "teacher"),
  controller.deleteMaterial,
);
