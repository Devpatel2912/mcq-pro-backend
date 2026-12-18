import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { auth } from "../../middleware/auth.js";
import * as controller from "./controller.js";

export const authRoutes = Router();

authRoutes.get("/schools", controller.getSchools);
authRoutes.use(
  ["/login", "/signup", "/forgot"],
  rateLimit({ windowMs: 60000, limit: 15 }),
);
authRoutes.post("/signup", controller.postSignup);
authRoutes.post("/login", controller.postLogin);
authRoutes.post("/refresh", controller.postRefresh);
authRoutes.post("/forgot", controller.postForgot);

authRoutes.post("/logout", auth, controller.postLogout);
authRoutes.post("/password", auth, controller.postPassword);
