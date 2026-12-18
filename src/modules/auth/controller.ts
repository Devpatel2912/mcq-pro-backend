import type { RequestHandler } from "express";
import * as service from "./service.js";

export const getSchools: RequestHandler = async (_req, res) => {
  res.json(await service.listSchools());
};

export const postSignup: RequestHandler = async (req, res) => {
  res.json(await service.signupStudent(req.body));
};

export const postLogin: RequestHandler = async (req, res) => {
  res.json(await service.login(req.body));
};

export const postRefresh: RequestHandler = async (req, res) => {
  res.json(await service.refresh(req.body.refresh));
};

export const postForgot: RequestHandler = async (req, res) => {
  res.json(await service.forgotPassword(req.body.email));
};

export const postLogout: RequestHandler = async (_req, res) => {
  const result = await service.logout(res.locals.sid);
  res.json(result);
};

export const postPassword: RequestHandler = async (req, res) => {
  res.json(
    await service.changePassword(
      res.locals.user.id,
      res.locals.sid,
      req.body,
    ),
  );
};
