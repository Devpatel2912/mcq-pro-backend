import type { RequestHandler } from "express";
import * as service from "./service.js";

export const getTest: RequestHandler = async (req, res) => {
  res.json(await service.getTestForEditor(res.locals.user, req.params.id));
};

export const postTest: RequestHandler = async (req, res) => {
  res.json(await service.saveTest(res.locals.user.id, req.body));
};

export const postTestStatus: RequestHandler = async (req, res) => {
  res.json(
    await service.changeTestStatus(
      res.locals.user,
      req.params.id,
      req.body.action,
    ),
  );
};

export const postShareTest: RequestHandler = async (req, res) => {
  res.json(
    await service.shareTest(res.locals.user.id, req.params.id, req.body),
  );
};

export const postPdfExtract: RequestHandler = async (req, res) => {
  res.json(await service.extractPdfPaper(res.locals.user.id, req.file));
};

export const postPdfSuggest: RequestHandler = async (req, res) => {
  res.json(await service.suggestPdfTextAnswers(req.body));
};

export const postPdfAnswers: RequestHandler = async (req, res) => {
  res.json(
    await service.suggestPdfImageAnswers(
      res.locals.user.id,
      String(req.params.id),
      req.body,
    ),
  );
};

export const getPdfPage: RequestHandler = async (req, res) => {
  res
    .type("png")
    .set("Cache-Control", "private, no-store")
    .send(
      await service.getPdfPage(
        res.locals.user.id,
        String(req.params.id),
        String(req.params.page),
      ),
    );
};

export const postPdfCrop: RequestHandler = async (req, res) => {
  res.json(
    await service.cropPdfRegion(
      res.locals.user.id,
      String(req.params.id),
      req.body.parts,
    ),
  );
};

export const getPdfFile: RequestHandler = async (req, res) => {
  const doc = await service.getStoredPdf(res.locals.user, String(req.params.id));
  res
    .type("application/pdf")
    .set("Cache-Control", "private, max-age=3600")
    .send(doc.file_data);
};

export const getMcqEditor: RequestHandler = async (req, res) => {
  res.json(await service.getMcqEditor(res.locals.user, req.params.id));
};

export const patchMcq: RequestHandler = async (req, res) => {
  res.json(await service.patchMcq(res.locals.user, req.params.id, req.body));
};

export const postGenerate: RequestHandler = async (req, res) => {
  res.json(
    await service.generateQuestions(res.locals.user.id, req.body, req.file),
  );
};

export const postFiles: RequestHandler = async (req, res) => {
  res.json(await service.uploadFile(req.file, req.query.target));
};

export const postMaterials: RequestHandler = async (req, res) => {
  res.json(await service.saveMaterial(res.locals.user, req.body));
};

export const deleteMaterial: RequestHandler = async (req, res) => {
  res.json(await service.removeMaterial(res.locals.user, req.params.id));
};
