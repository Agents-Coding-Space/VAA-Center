import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { IconCheck, IconPlus, IconTrash, IconShield } from '../components/SvgIcons';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [settings, setSettings] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>([]);
  const [mcpTools, setMcpTools] = useState<any[]>([]);
  const [mcpEnabled, setMcpEnabled] = useState<Record<string, boolean>>({});
  const [mcpTokens, setMcpTokens] = useState<any[]>([]);
  const [mcpLogs, setMcpLogs] = useState<any[]>([]);
  const [newTokenRaw, setNewTokenRaw] = useState('');
  const [msg, setMsg] = useState('');

  const [sharedAi, setSharedAi] = useState({
    provider: 'openai',
    endpoint_url: '',
    model_name: '',
    api_key: '',
  });
  const [personalAi, setPersonalAi] = useState({
    provider: 'gemini',
    endpoint_url: '',
    model_name: '',
    api_key: '',
  });
  const [tokenForm, setTokenForm] = useState({
    name: '',
    allowRead: true,
    allowDraft: false,
    projectIds: '',
  });

  const loadAll = async () => {
    const [sRes, secRes, toolsRes, tokRes, logRes] = await Promise.all([
      apiRequest<{ settings: any }>('/api/settings'),
      apiRequest<{ secrets: any[] }>('/api/settings/secrets'),
      apiRequest<{ tools: any[]; enabled: Record<string, boolean> }>('/api/mcp/tools'),
      apiRequest<{ tokens: any[] }>('/api/mcp/tokens'),
      apiRequest<{ logs: any[] }>('/api/mcp/logs'),
    ]);
    setSettings(sRes.settings);
    if (sRes.settings?.ai_shared_config) {
      setSharedAi({
        provider: sRes.settings.ai_shared_config.provider || 'openai',
        endpoint_url: sRes.settings.ai_shared_config.endpoint_url || '',
        model_name: sRes.settings.ai_shared_config.model_name || '',
        api_key: '',
      });
    }
    setSecrets(secRes.secrets || []);
    setMcpTools(toolsRes.tools || []);
    setMcpEnabled(toolsRes.enabled || {});
    setMcpTokens(tokRes.tokens || []);
    setMcpLogs(logRes.logs || []);
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  const saveSharedAi = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest<{ settings: any }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ key: 'ai_shared_config', value: sharedAi }),
    });
    setSettings(res.settings);
    setMsg('Đã lưu cấu hình AI dùng chung (API Key đã mã hóa AES-256-GCM).');
  };

  const savePersonalSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/settings/secrets', {
      method: 'POST',
      body: JSON.stringify(personalAi),
    });
    setPersonalAi({ ...personalAi, api_key: '' });
    setMsg('Đã lưu API Key cá nhân (chỉ tài khoản của bạn sử dụng).');
    await loadAll();
  };

  const resetPrompts = async () => {
    const res = await apiRequest<{ settings: any }>('/api/settings/prompts/reset', { method: 'POST' });
    setSettings(res.settings);
    setMsg('Đã khôi phục toàn bộ Prompt mặc định.');
  };

  const toggleMcpTool = async (name: string) => {
    if (!isAdmin) return;
    const next = { ...mcpEnabled, [name]: !(mcpEnabled[name] !== false) };
    setMcpEnabled(next);
    await apiRequest('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ key: 'mcp_tools_enabled', value: next }),
    });
  };

  const createToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const scopes = [];
    if (tokenForm.allowRead) scopes.push('read');
    if (tokenForm.allowDraft) scopes.push('draft');
    const pIds = tokenForm.projectIds
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n) && n > 0);
    const res = await apiRequest<{ raw_token: string }>('/api/mcp/tokens', {
      method: 'POST',
      body: JSON.stringify({
        name: tokenForm.name,
        allowed_scopes: scopes,
        allowed_project_ids: pIds,
      }),
    });
    setNewTokenRaw(res.raw_token);
    setTokenForm({ name: '', allowRead: true, allowDraft: false, projectIds: '' });
    await loadAll();
  };

  const deleteToken = async (id: number) => {
    await apiRequest(`/api/mcp/tokens/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  return (
    <div className="flex-col gap-4">
      <div>
        <h2 style={{ margin: 0, fontSize: 18 }}>Cài đặt Hệ thống &amp; MCP</h2>
        <p className="text-muted" style={{ margin: '2px 0 0' }}>
          Kết nối AI (Gemini / Anthropic / OpenAI / Nội bộ), Prompt chuẩn, Logo NCS và Token MCP Server
        </p>
      </div>

      {msg && (
        <div className="card" style={{ padding: '10px 14px', borderColor: 'var(--accent)' }}>
          {msg}
        </div>
      )}

      <div className="grid-2">
        <form onSubmit={saveSharedAi} className="card flex-col gap-3">
          <strong>Cấu hình AI Dùng chung (Admin)</strong>
          <select
            className="select"
            disabled={!isAdmin}
            value={sharedAi.provider}
            onChange={(e) => setSharedAi({ ...sharedAi, provider: e.target.value })}
          >
            <option value="openai">OpenAI Format</option>
            <option value="gemini">Google Gemini</option>
            <option value="anthropic">Anthropic Claude</option>
            <option value="custom">Endpoint Nội bộ (OpenAI-compatible)</option>
          </select>
          <input
            className="input"
            disabled={!isAdmin}
            placeholder="Endpoint URL"
            value={sharedAi.endpoint_url}
            onChange={(e) => setSharedAi({ ...sharedAi, endpoint_url: e.target.value })}
          />
          <input
            className="input"
            disabled={!isAdmin}
            placeholder="Model name"
            value={sharedAi.model_name}
            onChange={(e) => setSharedAi({ ...sharedAi, model_name: e.target.value })}
          />
          <input
            className="input"
            type="password"
            disabled={!isAdmin}
            placeholder={
              settings?.ai_shared_config?.has_api_key
                ? `Đã lưu key (${settings.ai_shared_config.api_key_preview}) — nhập mới để đổi`
                : 'API Key'
            }
            value={sharedAi.api_key}
            onChange={(e) => setSharedAi({ ...sharedAi, api_key: e.target.value })}
          />
          {isAdmin && (
            <button className="btn btn-primary btn-sm">
              <IconCheck /> Lưu AI chung
            </button>
          )}
        </form>

        <form onSubmit={savePersonalSecret} className="card flex-col gap-3">
          <strong>API Key Cá nhân ({secrets.length} nhà cung cấp đã lưu)</strong>
          <select
            className="select"
            value={personalAi.provider}
            onChange={(e) => setPersonalAi({ ...personalAi, provider: e.target.value })}
          >
            <option value="gemini">Google Gemini</option>
            <option value="anthropic">Anthropic Claude</option>
            <option value="openai">OpenAI Format</option>
            <option value="custom">Custom Endpoint</option>
          </select>
          <input
            className="input"
            placeholder="Endpoint URL (tùy chọn)"
            value={personalAi.endpoint_url}
            onChange={(e) => setPersonalAi({ ...personalAi, endpoint_url: e.target.value })}
          />
          <input
            className="input"
            placeholder="Model name"
            value={personalAi.model_name}
            onChange={(e) => setPersonalAi({ ...personalAi, model_name: e.target.value })}
          />
          <input
            className="input"
            type="password"
            required
            placeholder="Personal API Key"
            value={personalAi.api_key}
            onChange={(e) => setPersonalAi({ ...personalAi, api_key: e.target.value })}
          />
          <button className="btn btn-primary btn-sm">
            <IconCheck /> Lưu Key cá nhân
          </button>
        </form>
      </div>

      <div className="card flex-col gap-3">
        <div className="flex items-center justify-between">
          <strong>Prompt Mẫu Chuẩn</strong>
          {isAdmin && (
            <button className="btn btn-sm" onClick={resetPrompts}>
              Khôi phục mặc định
            </button>
          )}
        </div>
        <div className="grid-2">
          {Object.entries(settings?.prompts || {}).map(([k, v]: any) => (
            <div key={k} className="card" style={{ background: 'var(--bg-subtle)' }}>
              <strong style={{ fontSize: 12 }}>{k}</strong>
              <p className="text-muted" style={{ marginBottom: 0 }}>
                {v}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="card flex-col gap-3">
        <div className="flex items-center gap-2">
          <IconShield />
          <strong>MCP Server — Quản lý 9 Tools &amp; Token Truy cập</strong>
        </div>
        <div className="grid-2">
          {mcpTools.map((t) => {
            const on = mcpEnabled[t.name] !== false;
            return (
              <div
                key={t.name}
                className="flex items-center justify-between"
                style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8 }}
              >
                <div>
                  <strong style={{ fontSize: 13 }}>{t.name}</strong>
                  <div className="text-muted">{t.description}</div>
                </div>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!isAdmin}
                  onChange={() => toggleMcpTool(t.name)}
                />
              </div>
            );
          })}
        </div>

        <form onSubmit={createToken} className="flex items-center gap-2 mt-2" style={{ flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ width: 200 }}
            required
            placeholder="Tên Token MCP"
            value={tokenForm.name}
            onChange={(e) => setTokenForm({ ...tokenForm, name: e.target.value })}
          />
          <input
            className="input"
            style={{ width: 180 }}
            placeholder="Project IDs (vd: 1,2)"
            value={tokenForm.projectIds}
            onChange={(e) => setTokenForm({ ...tokenForm, projectIds: e.target.value })}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={tokenForm.allowDraft}
              onChange={(e) => setTokenForm({ ...tokenForm, allowDraft: e.target.checked })}
            />
            <span className="text-muted">Cho phép Draft</span>
          </label>
          <button className="btn btn-primary btn-sm">
            <IconPlus /> Tạo Token MCP
          </button>
        </form>

        {newTokenRaw && (
          <div className="code-block">
            Token MCP mới (chỉ hiển thị 1 lần): {newTokenRaw}
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tên Token</th>
                <th>Scopes</th>
                <th>Project IDs</th>
                <th>Lần dùng cuối</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {mcpTokens.map((tok) => (
                <tr key={tok.id}>
                  <td>{tok.name}</td>
                  <td>{(tok.allowed_scopes || []).join(', ')}</td>
                  <td>{(tok.allowed_project_ids || []).join(', ') || 'All allowed'}</td>
                  <td className="text-muted">{tok.last_used_at || 'Chưa dùng'}</td>
                  <td>
                    <button className="btn btn-sm" onClick={() => deleteToken(tok.id)}>
                      <IconTrash />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <strong>MCP Access Logs ({mcpLogs.length})</strong>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Tool</th>
                <th>Project</th>
                <th>Trạng thái</th>
                <th>Leak Blocked</th>
              </tr>
            </thead>
            <tbody>
              {mcpLogs.slice(0, 15).map((l) => (
                <tr key={l.id}>
                  <td className="text-muted">{new Date(l.created_at).toLocaleString()}</td>
                  <td>{l.tool_name}</td>
                  <td>{l.project_id ?? '-'}</td>
                  <td>
                    <span className={`badge ${l.status === 'ALLOWED' ? 'badge-success' : 'badge-danger'}`}>
                      {l.status}
                    </span>
                  </td>
                  <td>{l.leaked_blocked ? 'YES' : 'NO'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
