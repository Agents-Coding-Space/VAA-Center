import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { IconSun, IconMoon, IconShield, IconCheck } from '../components/SvgIcons';
import lightLogo from '../assets/NCS_Logo_NEN_TRANG.svg';
import darkLogo from '../assets/Logo_NCS_NEN_DEN.svg';

export const LoginPage: React.FC = () => {
  const { login, theme, toggleTheme } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const logoSrc = theme === 'dark' ? darkLogo : lightLogo;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(username, password);
      navigate('/projects');
    } catch (err: any) {
      setError(err.message || 'Đăng nhập thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-split">
      <div className="login-brand">
        <div>
          <img src={darkLogo} alt="NCS Logo" style={{ height: 40, marginBottom: 28 }} />
          <h1 style={{ color: '#FFFFFF', fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em', marginBottom: 10 }}>
            VA-Audit Center
          </h1>
          <p style={{ color: '#CBD5E1', fontSize: 14.5, maxWidth: 420, margin: 0, lineHeight: 1.55 }}>
            Nền tảng tập trung chuẩn hóa kiểm toán cấu hình CIS/TCVN, quản lý Host Master và xuất báo cáo chuẩn NCS.
          </p>
        </div>

        <div className="flex-col gap-3" style={{ maxWidth: 420 }}>
          {[
            'Kiểm toán Read-Only & đóng gói bằng chứng SHA-256',
            'Ẩn danh AI 2 chiều (Mask/Unmask) & kiểm tra rò rỉ dữ liệu',
            'Đồng bộ 2 chiều Word SAMPLE.docx & Excel 6-sheet Master',
          ].map((item) => (
            <div key={item} className="flex items-center gap-3" style={{ color: '#E2E8F0', fontSize: 13.5 }}>
              <span
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.22)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconCheck size={13} />
              </span>
              <span>{item}</span>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 12.5, color: '#94A3B8' }}>
          NCS Cyber Security Operations · Enterprise Audit Platform
        </div>
      </div>

      <div className="login-form-pane">
        <div className="card" style={{ width: '100%', maxWidth: 440, padding: 32, boxShadow: 'var(--shadow-md)' }}>
          <div className="flex items-center justify-between mb-3">
            <img src={logoSrc} alt="NCS Logo" style={{ height: 32 }} />
            <button type="button" className="btn btn-sm" onClick={toggleTheme} title="Đổi giao diện Sáng/Tối">
              {theme === 'light' ? <IconMoon /> : <IconSun />}
              <span>{theme === 'light' ? 'Tối' : 'Sáng'}</span>
            </button>
          </div>

          <h2 style={{ fontSize: 24, marginTop: 12 }}>Đăng nhập hệ thống</h2>
          <p className="page-desc" style={{ marginBottom: 20 }}>
            Tài khoản nội bộ NCS
          </p>

          {error && (
            <div
              className="badge badge-danger"
              style={{ width: '100%', padding: '9px 12px', borderRadius: 6, marginBottom: 14, fontSize: 13 }}
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex-col gap-3">
            <div>
              <label className="form-label" style={{ fontSize: 14 }}>Tên đăng nhập</label>
              <input
                className="input"
                style={{ height: 42 }}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin hoặc member"
                required
              />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: 14 }}>Mật khẩu</label>
              <input
                className="input"
                style={{ height: 42 }}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            <button
              className="btn btn-primary"
              style={{ height: 44, fontSize: 14.5, fontWeight: 600, marginTop: 6 }}
              disabled={submitting}
            >
              <IconShield />
              <span>{submitting ? 'Đang xác thực...' : 'Đăng nhập'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
