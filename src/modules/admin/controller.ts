import type { RequestHandler } from "express";
import * as service from "./service.js";

export const postReset: RequestHandler = async (req, res) => {
  res.json(await service.resetUserPassword(res.locals.user.id, req.body.id));
};

export const postStudent: RequestHandler = async (req, res) => {
  res.json(await service.updateStudent(res.locals.user.id, req.body));
};

export const postTeacher: RequestHandler = async (req, res) => {
  res.json(await service.saveTeacher(res.locals.user.id, req.body));
};

export const postSchool: RequestHandler = async (req, res) => {
  res.json(await service.saveSchool(res.locals.user.id, req.body));
};

export const getSystem: RequestHandler = async (_req, res) => {
  res.json(await service.getSystem());
};

export const postKeys: RequestHandler = async (req, res) => {
  res.json(await service.manageKey(res.locals.user.id, req.body));
};
