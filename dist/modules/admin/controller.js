import * as service from "./service.js";
export const postReset = async (req, res) => {
    res.json(await service.resetUserPassword(res.locals.user.id, req.body.id));
};
export const postStudent = async (req, res) => {
    res.json(await service.updateStudent(res.locals.user.id, req.body));
};
export const postTeacher = async (req, res) => {
    res.json(await service.saveTeacher(res.locals.user.id, req.body));
};
export const postSchool = async (req, res) => {
    res.json(await service.saveSchool(res.locals.user.id, req.body));
};
export const getSystem = async (_req, res) => {
    res.json(await service.getSystem());
};
export const postKeys = async (req, res) => {
    res.json(await service.manageKey(res.locals.user.id, req.body));
};
