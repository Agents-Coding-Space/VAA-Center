import * as authService from '../services/authService.js';

export async function login(req, res, next) {
  try {
    const data = await authService.login(req.body.username, req.body.password);
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function me(req, res) {
  res.json({ user: req.user });
}

export async function updateTheme(req, res, next) {
  try {
    const user = await authService.updateTheme(req.user.id, req.body.theme);
    res.json({ user });
  } catch (err) {
    next(err);
  }
}

export async function listUsers(_req, res, next) {
  try {
    const users = await authService.listUsers();
    res.json({ users });
  } catch (err) {
    next(err);
  }
}

export async function createUser(req, res, next) {
  try {
    const user = await authService.createUser(req.body);
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
}
