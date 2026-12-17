import jwt from 'jsonwebtoken';
import { query, createHttpError } from '../models/db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'va_audit_center_jwt_secret_2026_production_key_9f8e7d6c5b4a';

export function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) {
      return next(createHttpError(401, 'Authentication token required', 'UNAUTHORIZED'));
    }
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch {
      return next(createHttpError(401, 'Invalid or expired token', 'UNAUTHORIZED'));
    }
    const res = await query(
      'SELECT id, username, full_name, role, theme, is_active FROM users WHERE id = $1',
      [decoded.id]
    );
    if (res.rows.length === 0 || !res.rows[0].is_active) {
      return next(createHttpError(401, 'Account inactive or not found', 'UNAUTHORIZED'));
    }
    req.user = res.rows[0];
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(createHttpError(401, 'Authentication required', 'UNAUTHORIZED'));
    }
    if (!roles.includes(req.user.role)) {
      return next(
        createHttpError(
          403,
          `Forbidden: requires role ${roles.join(' or ')}`,
          'FORBIDDEN'
        )
      );
    }
    next();
  };
}

export async function ensureProjectAccess(req, _res, next) {
  try {
    const projectId = Number(req.params.id || req.params.projectId);
    if (!projectId || Number.isNaN(projectId)) {
      return next(createHttpError(400, 'Invalid project id', 'BAD_REQUEST'));
    }
    const pRes = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
    if (pRes.rows.length === 0) {
      return next(createHttpError(404, 'Project not found', 'NOT_FOUND'));
    }
    const project = pRes.rows[0];
    if (req.user.role === 'ADMIN' || project.visibility === 'TEAM' || project.created_by === req.user.id) {
      req.project = project;
      return next();
    }
    const mRes = await query(
      'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
      [projectId, req.user.id]
    );
    if (mRes.rows.length === 0) {
      return next(createHttpError(403, 'Access denied to restricted project', 'FORBIDDEN'));
    }
    req.project = project;
    next();
  } catch (err) {
    next(err);
  }
}
