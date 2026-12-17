import fs from 'node:fs/promises';
import path from 'node:path';
import { query, createHttpError } from '../models/db.js';
import { encryptJson, decryptJson, maskSecretValue } from '../utils/crypto.js';
import { DEFAULT_PROMPTS } from '../models/seed.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export function getEnvAiConfig() {
  const provider = process.env.AI_PROVIDER || (process.env.OPENAI_API_KEY ? 'openai_compatible' : 'openai_compatible');
  const endpoint_url = process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || '';
  const api_key = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '';
  const model_name = process.env.AI_MODEL || process.env.OPENAI_MODEL || '';
  return {
    provider,
    endpoint_url,
    api_key,
    model_name,
    available: Boolean(endpoint_url && api_key && model_name),
  };
}

export async function getAllSettings() {
  const res = await query('SELECT key, value_json, updated_at FROM system_settings');
  const out = {};
  const envAi = getEnvAiConfig();

  for (const row of res.rows) {
    if (row.key === 'ai_shared_config') {
      const cfg = { ...row.value_json };
      const dbHasKey = Boolean(cfg.encrypted_api_key);
      const useEnv = cfg.use_env === true || (!dbHasKey && envAi.available);
      let dbPreview = '';
      if (dbHasKey) {
        try {
          dbPreview = maskSecretValue(decryptJson(cfg.encrypted_api_key, false));
        } catch {
          dbPreview = '****';
        }
      }
      delete cfg.encrypted_api_key;
      out[row.key] = {
        ...cfg,
        use_env: useEnv,
        source: useEnv && envAi.available ? 'env' : dbHasKey ? 'db' : 'unconfigured',
        provider: useEnv && envAi.available ? envAi.provider : cfg.provider || envAi.provider,
        endpoint_url: useEnv && envAi.available ? envAi.endpoint_url : cfg.endpoint_url || envAi.endpoint_url,
        model_name: useEnv && envAi.available ? envAi.model_name : cfg.model_name || envAi.model_name,
        has_api_key: useEnv ? envAi.available : dbHasKey,
        api_key_preview: useEnv && envAi.available ? maskSecretValue(envAi.api_key) : dbPreview,
        env_available: envAi.available,
        env_provider: envAi.provider,
        env_base_url: envAi.endpoint_url,
        env_model: envAi.model_name,
        env_key_preview: envAi.api_key ? maskSecretValue(envAi.api_key) : '',
      };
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
      provider: value.provider || prev.provider || 'openai_compatible',
      endpoint_url: value.endpoint_url ?? prev.endpoint_url ?? '',
      model_name: value.model_name ?? prev.model_name ?? '',
      use_env: value.use_env !== undefined ? Boolean(value.use_env) : Boolean(prev.use_env),
      encrypted_api_key: prev.encrypted_api_key || '',
    };
    if (value.api_key !== undefined && value.api_key !== '') {
      nextCfg.encrypted_api_key = encryptJson(String(value.api_key));
      if (value.use_env === undefined) nextCfg.use_env = false;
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
        source: 'user_secret',
        provider: sec.rows[0].provider,
        endpoint_url: sec.rows[0].endpoint_url,
        model_name: sec.rows[0].model_name,
        api_key: decryptJson(sec.rows[0].encrypted_api_key, false),
      };
    }
  }

  const envAi = getEnvAiConfig();
  const sharedRes = await query(`SELECT value_json FROM system_settings WHERE key = 'ai_shared_config'`);
  const cfg = sharedRes.rows[0]?.value_json || {};
  const dbKey = cfg.encrypted_api_key ? decryptJson(cfg.encrypted_api_key, false) : '';

  if (cfg.use_env === true || (!dbKey && envAi.available)) {
    return {
      source: 'env',
      provider: envAi.provider,
      endpoint_url: envAi.endpoint_url,
      model_name: envAi.model_name,
      api_key: envAi.api_key,
    };
  }

  return {
    source: dbKey ? 'db' : 'env',
    provider: cfg.provider || envAi.provider || 'openai_compatible',
    endpoint_url: cfg.endpoint_url || envAi.endpoint_url || 'https://api.openai.com/v1/chat/completions',
    model_name: cfg.model_name || envAi.model_name || 'gpt-4o-mini',
    api_key: dbKey || envAi.api_key || '',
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
