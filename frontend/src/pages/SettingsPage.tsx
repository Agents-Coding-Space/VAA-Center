import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { useToast } from '../components/ToastContext';
import { FileDropzone } from '../components/FileDropzone';
import { IconCheck, IconPlus, IconTrash, IconShield, IconSparkles } from '../components/SvgIcons';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const [settings, setSettings] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>([]);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [mcpTools, setMcpTools] = useState<any[]>([]);
  const [mcpEnabled, setMcpEnabled] = useState<Record<string, boolean>>({});
  const [mcpTokens, setMcpTokens] = useState<any[]>([]);
  const [mcpLogs, setMcpLogs] = useState<any[]>([]);
  const [newTokenRaw, setNewTokenRaw] = useState('');

  // AI Forms & Test
  const [sharedAi, setSharedAi] = useState({
    provider: 'openai_compatible',
    endpoint_url: '',
    model_name: '',
    api_key: '',
    use_env: true,
  });
  const [aiTestResult, setAiTestResult] = useState<any>(null);
  const [testingAi, setTestingAi] = useState(false);

  const [personalAi, setPersonalAi] = useState({
    provider: 'gemini',
    endpoint_url: '',
    model_name: '',
    api_key: '',
  });

  // Editable Prompts
  const [promptsDraft, setPromptsDraft] = useState<Record<string, string>>({});

  // Admin Users
  const [newUserForm, setNewUserForm] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'MEMBER',
  });

  // Logos, Mask Rules, CVSS Thresholds
  const [lightLogoFiles, setLightLogoFiles] = useState<File[]>([]);
  const [darkLogoFiles, setDarkLogoFiles] = useState<File[]>([]);
  const [maskRules, setMaskRules] = useState<Record<string, boolean>>({});
  const [cvssThresh, setCvssThresh] = useState({ critical: 9.0, high: 7.0, medium: 4.0, low: 0.1 });

  const [tokenForm, setTokenForm] = useState({
    name: '',
    allowRead: true,
    allowDraft: false,
    projectIds: '',
  });

  const loadAll = async () => {
    const reqs: Promise<any>[] = [
      apiRequest<{ settings: any }>('/api/settings'),
      apiRequest<{ secrets: any[] }>('/api/settings/secrets'),
      apiRequest<{ tools: any[]; enabled: Record<string, boolean> }>('/api/mcp/tools'),
      apiRequest<{ tokens: any[] }>('/api/mcp/tokens'),
      apiRequest<{ logs: any[] }>('/api/mcp/logs'),
    ];
    if (isAdmin) reqs.push(apiRequest<{ users: any[] }>('/api/auth/users'));
    const [sRes, secRes, toolsRes, tokRes, logRes, uRes] = await Promise.all(reqs);

    setSettings(sRes.settings);
    if (sRes.settings?.ai_shared_config) {
      setSharedAi({
        provider: sRes.settings.ai_shared_config.provider || 'openai_compatible',
        endpoint_url: sRes.settings.ai_shared_config.endpoint_url || '',
        model_name: sRes.settings.ai_shared_config.model_name || '',
        api_key: '',
        use_env: Boolean(sRes.settings.ai_shared_config.use_env),
      });
    }
    setPromptsDraft(sRes.settings?.prompts || {});
    setMaskRules(sRes.settings?.default_mask_rules || {});
    if (sRes.settings?.cvss_thresholds) setCvssThresh(sRes.settings.cvss_thresholds);
    setSecrets(secRes.secrets || []);
    setMcpTools(toolsRes.tools || []);
    setMcpEnabled(toolsRes.enabled || {});
    setMcpTokens(tokRes.tokens || []);
    setMcpLogs(logRes.logs || []);
    if (uRes?.users) setUsersList(uRes.users);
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
    notify('Đã lưu cấu hình AI dùng chung.', 'success');
  };

  const runTestAi = async () => {
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await fetch('/api/settings/ai/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('va_audit_token')}`,
        },
        body: JSON.stringify({ use_env: sharedAi.use_env }),
      });
      const body = await res.json();
      setAiTestResult(body);
      notify(body.ok ? `Kết nối AI thành công (${body.latency_ms} ms)` : `Lỗi AI: ${body.error}`, body.ok ? 'success' : 'error');
    } finally {
      setTestingAi(false);
    }
  };

  const savePersonalSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/settings/secrets', {
      method: 'POST',
      body: JSON.stringify(personalAi),
    });
    setPersonalAi({ ...personalAi, api_key: '' });
    notify('Đã lưu API Key cá nhân.', 'success');
    await loadAll();
  };

  const savePrompts = async () => {
    const res = await apiRequest<{ settings: any }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ key: 'prompts', value: promptsDraft }),
    });
    setSettings(res.settings);
    notify('Đã lưu Prompt mẫu.', 'success');
  };

  const resetPrompts = async () => {
    const res = await apiRequest<{ settings: any }>('/api/settings/prompts/reset', { method: 'POST' });
    setSettings(res.settings);
    setPromptsDraft(res.settings.prompts || {});
    notify('Đã khôi phục Prompt mặc định.', 'success');
  };

  const createNewUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/users', { method: 'POST', body: JSON.stringify(newUserForm) });
      setNewUserForm({ username: '', full_name: '', password: '', role: 'MEMBER' });
      notify('Đã tạo tài khoản mới.', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const updateUserRow = async (uid: number, patch: any) => {
    await apiRequest(`/api/auth/users/${uid}`, { method: 'PATCH', body: JSON.stringify(patch) });
    notify('Đã cập nhật người dùng.', 'success');
    await loadAll();
  };

  const uploadLogo = async (themeMode: 'light' | 'dark', fileList: File[]) => {
    if (fileList.length === 0) return;
    const fd = new FormData();
    fd.append('logo', fileList[0]);
    await apiRequest(`/api/settings/logos/${themeMode}`, { method: 'POST', body: fd });
    notify(`Đã cập nhật Logo NCS nền ${themeMode === 'light' ? 'Sáng' : 'Tối'}.`, 'success');
    if (themeMode === 'light') setLightLogoFiles([]);
    else setDarkLogoFiles([]);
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

  return (
    <div className="flex-col gap-4">
      <div>
        <h2>Cài đặt Hệ thống, AI &amp; MCP</h2>
        <p className="page-desc">
          Kết nối AI từ .env hoặc DB, chỉnh sửa Prompt, quản lý tài khoản, Logo NCS, luật Mask và MCP Server
        </p>
      </div>

      <div className="grid-2">
        <form onSubmit={saveSharedAi} className="card flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3>Cấu hình AI Dùng chung</h3>
            <span className="badge badge-info">
              Nguồn: {settings?.ai_shared_config?.source === 'env' ? 'Biến môi trường (.env)' : 'Database'}
            </span>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={sharedAi.use_env}
              onChange={(e) => setSharedAi({ ...sharedAi, use_env: e.target.checked })}
            />
            <span style={{ fontSize: 14 }}>
              Ưu tiên dùng cấu hình từ .env ({settings?.ai_shared_config?.env_model || 'N/A'})
            </span>
          </label>
          <div>
            <label className="form-label">Nhà cung cấp</label>
            <select
              className="select"
              disabled={!isAdmin}
              value={sharedAi.provider}
              onChange={(e) => setSharedAi({ ...sharedAi, provider: e.target.value })}
            >
              <option value="openai_compatible">OpenAI-Compatible (.env / OpenRouter / Internal)</option>
              <option value="openai">OpenAI Official</option>
              <option value="gemini">Google Gemini</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>
          </div>
          <div>
            <label className="form-label">Endpoint URL</label>
            <input
              className="input"
              disabled={!isAdmin}
              value={sharedAi.endpoint_url}
              onChange={(e) => setSharedAi({ ...sharedAi, endpoint_url: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Model</label>
            <input
              className="input"
              disabled={!isAdmin}
              value={sharedAi.model_name}
              onChange={(e) => setSharedAi({ ...sharedAi, model_name: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">API Key (để trống nếu giữ key hiện tại)</label>
            <input
              className="input"
              type="password"
              disabled={!isAdmin}
              placeholder={
                settings?.ai_shared_config?.has_api_key
                  ? `Đang dùng key: ${settings.ai_shared_config.api_key_preview}`
                  : 'Nhập API Key...'
              }
              value={sharedAi.api_key}
              onChange={(e) => setSharedAi({ ...sharedAi, api_key: e.target.value })}
            />
          </div>
          <div className="flex gap-2">
            {isAdmin && (
              <button className="btn btn-primary btn-sm">
                <IconCheck /> Lưu AI chung
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={runTestAi} disabled={testingAi}>
              <IconSparkles /> {testingAi ? 'Đang test...' : 'Test kết nối AI'}
            </button>
          </div>
          {aiTestResult && (
            <div className={`badge ${aiTestResult.ok ? 'badge-success' : 'badge-danger'}`} style={{ borderRadius: 8, padding: '8px 12px', whiteSpace: 'normal' }}>
              {aiTestResult.ok
                ? `OK (${aiTestResult.source}) · Model: ${aiTestResult.model} · ${aiTestResult.latency_ms}ms · "${aiTestResult.reply_preview}"`
                : `FAIL (${aiTestResult.source}): ${aiTestResult.error}`}
            </div>
          )}
        </form>

        <form onSubmit={savePersonalSecret} className="card flex-col gap-3">
          <h3>API Key Cá nhân ({secrets.length} đã lưu)</h3>
          <div>
            <label className="form-label">Provider</label>
            <select
              className="select"
              value={personalAi.provider}
              onChange={(e) => setPersonalAi({ ...personalAi, provider: e.target.value })}
            >
              <option value="gemini">Google Gemini</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="openai_compatible">OpenAI-Compatible</option>
            </select>
          </div>
          <div>
            <label className="form-label">Endpoint URL</label>
            <input
              className="input"
              value={personalAi.endpoint_url}
              onChange={(e) => setPersonalAi({ ...personalAi, endpoint_url: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Model</label>
            <input
              className="input"
              value={personalAi.model_name}
              onChange={(e) => setPersonalAi({ ...personalAi, model_name: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">API Key cá nhân</label>
            <input
              className="input"
              type="password"
              required
              value={personalAi.api_key}
              onChange={(e) => setPersonalAi({ ...personalAi, api_key: e.target.value })}
            />
          </div>
          <button className="btn btn-primary btn-sm">
            <IconCheck /> Lưu Key cá nhân
          </button>
        </form>
      </div>

      {/* Editable Prompts */}
      <div className="card flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3>Prompt Mẫu Chuẩn</h3>
          {isAdmin && (
            <div className="flex gap-2">
              <button className="btn btn-primary btn-sm" onClick={savePrompts}>
                <IconCheck /> Lưu Prompts
              </button>
              <button className="btn btn-sm" onClick={resetPrompts}>
                Khôi phục mặc định
              </button>
            </div>
          )}
        </div>
        <div className="grid-2">
          {Object.entries(promptsDraft).map(([k, v]) => (
            <div key={k}>
              <label className="form-label">{k}</label>
              <textarea
                className="textarea"
                rows={3}
                disabled={!isAdmin}
                value={v}
                onChange={(e) => setPromptsDraft({ ...promptsDraft, [k]: e.target.value })}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Admin: Users, Logo NCS, Mask Rules & CVSS Thresholds */}
      {isAdmin && (
        <div className="grid-2">
          <div className="card flex-col gap-3">
            <h3>Quản lý Người dùng ({usersList.length})</h3>
            <form onSubmit={createNewUser} className="grid-2">
              <input
                className="input"
                required
                placeholder="Username"
                value={newUserForm.username}
                onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
              />
              <input
                className="input"
                required
                placeholder="Họ tên"
                value={newUserForm.full_name}
                onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
              />
              <input
                className="input"
                type="password"
                required
                placeholder="Mật khẩu"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
              />
              <div className="flex gap-2">
                <select
                  className="select"
                  value={newUserForm.role}
                  onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value })}
                >
                  <option value="MEMBER">MEMBER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
                <button className="btn btn-primary btn-sm">Tạo</button>
              </div>
            </form>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Vai trò</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {usersList.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.username}</strong> — {u.full_name}
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ height: 32 }}
                          value={u.role}
                          onChange={(e) => updateUserRow(u.id, { role: e.target.value })}
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="MEMBER">MEMBER</option>
                        </select>
                      </td>
                      <td>
                        <button
                          className={`btn btn-sm ${u.is_active ? '' : 'btn-danger'}`}
                          onClick={() => updateUserRow(u.id, { is_active: !u.is_active })}
                        >
                          {u.is_active ? 'Đang mở' : 'Đã khóa'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card flex-col gap-3">
            <h3>Logo NCS, Quy tắc Mask &amp; Ngưỡng CVSS</h3>
            <div className="grid-2">
              <div>
                <FileDropzone label="Logo nền Sáng (.svg)" accept=".svg" files={lightLogoFiles} onChange={setLightLogoFiles} />
                <button
                  className="btn btn-sm mt-2"
                  disabled={lightLogoFiles.length === 0}
                  onClick={() => uploadLogo('light', lightLogoFiles)}
                >
                  Cập nhật Logo Sáng
                </button>
              </div>
              <div>
                <FileDropzone label="Logo nền Tối (.svg)" accept=".svg" files={darkLogoFiles} onChange={setDarkLogoFiles} />
                <button
                  className="btn btn-sm mt-2"
                  disabled={darkLogoFiles.length === 0}
                  onClick={() => uploadLogo('dark', darkLogoFiles)}
                >
                  Cập nhật Logo Tối
                </button>
              </div>
            </div>

            <div className="grid-2">
              {Object.entries(maskRules).map(([k, v]) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(v)}
                    onChange={(e) => setMaskRules({ ...maskRules, [k]: e.target.checked })}
                  />
                  <span style={{ fontSize: 13.5 }}>{k}</span>
                </label>
              ))}
            </div>
            <button
              className="btn btn-sm"
              onClick={async () => {
                await apiRequest('/api/settings', {
                  method: 'PATCH',
                  body: JSON.stringify({ key: 'default_mask_rules', value: maskRules }),
                });
                await apiRequest('/api/settings', {
                  method: 'PATCH',
                  body: JSON.stringify({ key: 'cvss_thresholds', value: cvssThresh }),
                });
                notify('Đã lưu quy tắc Mask và ngưỡng CVSS.', 'success');
              }}
            >
              <IconCheck /> Lưu Luật Mask &amp; CVSS
            </button>
          </div>
        </div>
      )}

      {/* MCP Server */}
      <div className="card flex-col gap-3">
        <div className="flex items-center gap-2">
          <IconShield />
          <h3>MCP Server — Quản lý 9 Tools &amp; Token Truy cập</h3>
        </div>
        <div className="grid-2">
          {mcpTools.map((t) => {
            const on = mcpEnabled[t.name] !== false;
            return (
              <div
                key={t.name}
                className="flex items-center justify-between"
                style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 8 }}
              >
                <div>
                  <strong style={{ fontSize: 14 }}>{t.name}</strong>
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
            style={{ width: 220 }}
            required
            placeholder="Tên Token MCP"
            value={tokenForm.name}
            onChange={(e) => setTokenForm({ ...tokenForm, name: e.target.value })}
          />
          <input
            className="input"
            style={{ width: 190 }}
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
            <span style={{ fontSize: 14 }}>Cho phép Draft</span>
          </label>
          <button className="btn btn-primary btn-sm">
            <IconPlus /> Tạo Token MCP
          </button>
        </form>

        {newTokenRaw && <div className="code-block">Token MCP mới (hiển thị 1 lần): {newTokenRaw}</div>}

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
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        await apiRequest(`/api/mcp/tokens/${tok.id}`, { method: 'DELETE' });
                        await loadAll();
                      }}
                    >
                      <IconTrash />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3>MCP Access Logs ({mcpLogs.length})</h3>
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
