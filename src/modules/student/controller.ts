import type { RequestHandler } from "express";
import * as service from "./service.js";

export const getTests: RequestHandler = async (_req, res) => {
  res.json(await service.listTests(res.locals.user));
};

export const postAttemptStart: RequestHandler = async (req, res) => {
  res.json(await service.startAttempt(res.locals.user, req.body.code));
};

export const patchInProgress: RequestHandler = async (req, res) => {
  res.json(await service.saveProgress(res.locals.user.id, req.body));
};

export const postAttemptSubmit: RequestHandler = async (req, res) => {
  res.json(await service.submitAttempt(res.locals.user.id, req.body));
};

export const getAttempts: RequestHandler = async (_req, res) => {
  res.json(await service.listAttempts(res.locals.user));
};

export const getAttempt: RequestHandler = async (req, res) => {
  res.json(await service.getAttemptDetail(res.locals.user, req.params.id));
};

export const getMaterials: RequestHandler = async (_req, res) => {
  res.json(await service.listMaterials(res.locals.user));
};

export const getFile: RequestHandler = async (req, res) => {
  const filePath = await service.resolveFilePath(
    res.locals.user,
    String(req.params.name),
  );
  res.set("Cache-Control", "private, no-store").sendFile(filePath);
};

export const getPeople: RequestHandler = async (_req, res) => {
  res.json(await service.getPeople(res.locals.user));
};

export const postSignupRequest: RequestHandler = async (req, res) => {
  res.json(
    await service.handleSignupRequest(
      res.locals.user,
      req.params.id,
      req.body.status,
    ),
  );
};

export const getChat: RequestHandler = async (req, res) => {
  res.json(
    await service.getChatMessages(res.locals.user, String(req.params.id)),
  );
};

export const postChat: RequestHandler = async (req, res) => {
  res.json(await service.sendChatMessage(res.locals.user, req.body));
};
