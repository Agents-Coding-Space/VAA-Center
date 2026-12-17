import fs from 'node:fs/promises';
import path from 'node:path';
import { query, createHttpError } from '../models/db.js';
import { encryptJson, decryptJson, maskSecretValue } from '../utils/crypto.js';
import { DEFAULT_PROMPTS } from '../models/seed.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export async function getAllSettings() {
  const res = await query('SELECT key, value_json, updated_at FROM system_settings');
  const out = {};
  for (const row of res.rows) {
    if (row.key === 'ai_shared_config') {
      const cfg = { ...row.value_json };
      const hasKey = Boolean(cfg.encrypted_api_key);
      let preview = '';
      if (hasKey) {
        try {
          preview = maskSecretValue(decryptJson(cfg.encrypted_api_key, false));
        } catch {
          preview = '****';
        }
      }
      delete cfg.encrypted_api_key;
      out[row.key] = { ...cfg, has_api_key: hasKey, api_key_preview: preview };
    } else {
      out[row.key] = row.value_json;
    }
  }
  return out;
}

export async function updateSystemSetting(key, value, userId) {
  let toStore = value;
  if (key === 'ai_shared_config') {
    const existing = await query(`SELECT value_json FROM system_settings WHERE key = 'ai_shared_config'`);
    const prev = existing.rows[0]?.value_json || {};
    const nextCfg = {
      provider: value.provider || prev.provider || 'openai',
      endpoint_url: value.endpoint_url ?? prev.endpoint_url ?? '',
      model_name: value.model_name ?? prev.model_name ?? '',
      encrypted_api_key: prev.encrypted_api_key || '',
    };
    if (value.api_key !== undefined && value.api_key !== '') {
      nextCfg.encrypted_api_key = encryptJson(String(value.api_key));
    }
    nextCfg.has_api_key = Boolean(nextCfg.encrypted_api_key);
    toStore = nextCfg;
  }

  await query(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [key, JSON.stringify(toStore), userId]
  );
  return getAllSettings();
}

export async function resetDefaultPrompts(userId) {
  return updateSystemSetting('prompts', DEFAULT_PROMPTS, userId);
}

export async function listUserSecrets(userId) {
  const res = await query(
    'SELECT id, provider, endpoint_url, model_name, custom_prompts_json, updated_at FROM user_secrets WHERE user_id = $1',
    [userId]
  );
  return res.rows.map((r) => ({ ...r, has_api_key: true }));
}

export async function upsertUserSecret(userId, { provider, api_key, endpoint_url, model_name, custom_prompts_json }) {
  if (!provider) throw createHttpError(400, 'provider is required', 'BAD_REQUEST');
  const existing = await query(
    'SELECT * FROM user_secrets WHERE user_id = $1 AND provider = $2',
    [userId, provider]
  );
  let encKey = existing.rows[0]?.encrypted_api_key || '';
  if (api_key) encKey = encryptJson(String(api_key));
  if (!encKey) throw createHttpError(400, 'api_key is required', 'BAD_REQUEST');

  const res = await query(
    `INSERT INTO user_secrets (user_id, provider, encrypted_api_key, endpoint_url, model_name, custom_prompts_json, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
     ON CONFLICT (user_id, provider) DO UPDATE SET
       encrypted_api_key = EXCLUDED.encrypted_api_key,
       endpoint_url = COALESCE(NULLIF(EXCLUDED.endpoint_url,''), user_secrets.endpoint_url),
       model_name = COALESCE(NULLIF(EXCLUDED.model_name,''), user_secrets.model_name),
       custom_prompts_json = EXCLUDED.custom_prompts_json,
       updated_at = NOW()
     RETURNING id, provider, endpoint_url, model_name, updated_at`,
    [userId, provider, encKey, endpoint_url || '', model_name || '', JSON.stringify(custom_prompts_json || {})]
  );
  return res.rows[0];
}

export async function resolveAiConfigForUser(userId, preferredProvider = 'shared') {
  if (preferredProvider && preferredProvider !== 'shared') {
    const sec = await query(
      'SELECT * FROM user_secrets WHERE user_id = $1 AND provider = $2',
      [userId, preferredProvider]
    );
    if (sec.rows.length > 0) {
      return {
        provider: sec.rows[0].provider,
        endpoint_url: sec.rows[0].endpoint_url,
        model_name: sec.rows[0].model_name,
        api_key: decryptJson(sec.rows[0].encrypted_api_key, false),
      };
    }
  }
  const sharedRes = await query(`SELECT value_json FROM system_settings WHERE key = 'ai_shared_config'`);
  const cfg = sharedRes.rows[0]?.value_json || {};
  return {
    provider: cfg.provider || 'openai',
    endpoint_url: cfg.endpoint_url || 'https://api.openai.com/v1/chat/completions',
    model_name: cfg.model_name || 'gpt-4o-mini',
    api_key: cfg.encrypted_api_key ? decryptJson(cfg.encrypted_api_key, false) : '',
  };
}

export async function saveLogoFile(theme, buffer) {
  if (!['light', 'dark'].includes(theme)) {
    throw createHttpError(400, 'theme must be light or dark', 'BAD_REQUEST');
  }
  const dir = path.join(STORAGE_ROOT, 'logos');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `logo_${theme}.svg`), buffer);
  return { updated: true, theme };
}
