import bcrypt from 'bcryptjs';
import { query, createHttpError } from '../models/db.js';
import { signToken } from '../middlewares/auth.js';

export async function login(username, password) {
  if (!username || !password) {
    throw createHttpError(400, 'Username and password are required', 'BAD_REQUEST');
  }
  const res = await query('SELECT * FROM users WHERE username = $1', [username.trim()]);
  if (res.rows.length === 0) {
    throw createHttpError(401, 'Invalid credentials', 'UNAUTHORIZED');
  }
  const user = res.rows[0];
  if (!user.is_active) {
    throw createHttpError(403, 'Account is disabled', 'FORBIDDEN');
  }
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    throw createHttpError(401, 'Invalid credentials', 'UNAUTHORIZED');
  }
  const token = signToken(user);
  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      theme: user.theme,
    },
  };
}

export async function updateTheme(userId, theme) {
  if (!['light', 'dark'].includes(theme)) {
    throw createHttpError(400, 'Theme must be light or dark', 'BAD_REQUEST');
  }
  const res = await query(
    `UPDATE users SET theme = $1 WHERE id = $2
     RETURNING id, username, full_name, role, theme`,
    [theme, userId]
  );
  return res.rows[0];
}

export async function listUsers() {
  const res = await query(
    'SELECT id, username, full_name, role, theme, is_active, created_at FROM users ORDER BY id'
  );
  return res.rows;
}

export async function createUser({ username, password, full_name, role = 'MEMBER' }) {
  if (!username || !password || !full_name) {
    throw createHttpError(400, 'username, password, full_name required', 'BAD_REQUEST');
  }
  if (!['ADMIN', 'MEMBER'].includes(role)) {
    throw createHttpError(400, 'Invalid role', 'BAD_REQUEST');
  }
  const existing = await query('SELECT id FROM users WHERE username = $1', [username.trim()]);
  if (existing.rows.length > 0) {
    throw createHttpError(409, 'Username already exists', 'CONFLICT');
  }
  const hash = await bcrypt.hash(password, 10);
  const res = await query(
    `INSERT INTO users (username, password_hash, full_name, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, username, full_name, role, theme, is_active, created_at`,
    [username.trim(), hash, full_name.trim(), role]
  );
  await query('INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [
    res.rows[0].id,
  ]);
  return res.rows[0];
}

export async function updateUser(targetUserId, { role, is_active, full_name }) {
  const existing = await query('SELECT * FROM users WHERE id = $1', [targetUserId]);
  if (existing.rows.length === 0) throw createHttpError(404, 'User not found', 'NOT_FOUND');
  const cur = existing.rows[0];
  if (role && !['ADMIN', 'MEMBER'].includes(role)) {
    throw createHttpError(400, 'Invalid role', 'BAD_REQUEST');
  }
  const res = await query(
    `UPDATE users SET role = $1, is_active = $2, full_name = $3
     WHERE id = $4
     RETURNING id, username, full_name, role, theme, is_active, created_at`,
    [
      role ?? cur.role,
      is_active !== undefined ? Boolean(is_active) : cur.is_active,
      full_name ?? cur.full_name,
      targetUserId,
    ]
  );
  return res.rows[0];
}
