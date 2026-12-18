import * as service from "./service.js";
export const getTests = async (_req, res) => {
    res.json(await service.listTests(res.locals.user));
};
export const postAttemptStart = async (req, res) => {
    res.json(await service.startAttempt(res.locals.user, req.body.code));
};
export const patchInProgress = async (req, res) => {
    res.json(await service.saveProgress(res.locals.user.id, req.body));
};
export const postAttemptSubmit = async (req, res) => {
    res.json(await service.submitAttempt(res.locals.user.id, req.body));
};
export const getAttempts = async (_req, res) => {
    res.json(await service.listAttempts(res.locals.user));
};
export const getAttempt = async (req, res) => {
    res.json(await service.getAttemptDetail(res.locals.user, req.params.id));
};
export const getMaterials = async (_req, res) => {
    res.json(await service.listMaterials(res.locals.user));
};
export const getFile = async (req, res) => {
    const filePath = await service.resolveFilePath(res.locals.user, String(req.params.name));
    res.set("Cache-Control", "private, no-store").sendFile(filePath);
};
export const getPeople = async (_req, res) => {
    res.json(await service.getPeople(res.locals.user));
};
export const postSignupRequest = async (req, res) => {
    res.json(await service.handleSignupRequest(res.locals.user, req.params.id, req.body.status));
};
export const getChat = async (req, res) => {
    res.json(await service.getChatMessages(res.locals.user, String(req.params.id)));
};
export const postChat = async (req, res) => {
    res.json(await service.sendChatMessage(res.locals.user, req.body));
};
