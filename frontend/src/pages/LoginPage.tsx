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
          <img src={darkLogo} alt="NCS Logo" style={{ height: 48, marginBottom: 32 }} />
          <h1 style={{ color: '#ffffff', fontSize: 32, lineHeight: 1.25, marginBottom: 14 }}>
            VA-Audit Center
          </h1>
          <p style={{ color: '#cbd5e1', fontSize: 16, maxWidth: 460, margin: 0 }}>
            Nền tảng tập trung chuẩn hóa kiểm toán cấu hình CIS/TCVN, phân tích lỗ hổng Zero-Miss, ẩn danh AI 2 chiều và xuất báo cáo chuẩn doanh nghiệp NCS.
          </p>
        </div>

        <div className="flex-col gap-3" style={{ maxWidth: 460 }}>
          {[
            'Tự động hóa Master-Script & đóng gói bằng chứng SHA-256',
            'Cổng Mask/Unmask 2 chiều & Leak Check bảo mật dữ liệu khách hàng',
            'Xuất báo cáo Word chuẩn SAMPLE.docx, đồng bộ ngược & MCP Server 9 tools',
          ].map((item) => (
            <div key={item} className="flex items-center gap-3" style={{ color: '#e2e8f0', fontSize: 14.5 }}>
              <span
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.14)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconCheck size={15} />
              </span>
              <span>{item}</span>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 13, color: '#94a3b8' }}>
          © 2026 NCS Cyber Security Operations · Enterprise Audit Platform
        </div>
      </div>

      <div className="login-form-pane">
        <div className="card" style={{ width: '100%', maxWidth: 460, padding: 34, boxShadow: 'var(--shadow-lg)' }}>
          <div className="flex items-center justify-between mb-3">
            <img src={logoSrc} alt="NCS Logo" style={{ height: 38 }} />
            <button type="button" className="btn btn-sm" onClick={toggleTheme} title="Đổi giao diện Sáng/Tối">
              {theme === 'light' ? <IconMoon /> : <IconSun />}
              <span>{theme === 'light' ? 'Tối' : 'Sáng'}</span>
            </button>
          </div>

          <h2 style={{ fontSize: 25, marginTop: 14 }}>Đăng nhập hệ thống</h2>
          <p className="page-desc" style={{ marginBottom: 22 }}>
            Sử dụng tài khoản nội bộ để truy cập không gian làm việc VA &amp; Audit
          </p>

          {error && (
            <div
              className="badge badge-danger"
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13.5 }}
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex-col gap-4">
            <div>
              <label className="form-label">Tên đăng nhập</label>
              <input
                className="input"
                style={{ height: 44 }}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin hoặc member"
                required
              />
            </div>
            <div>
              <label className="form-label">Mật khẩu</label>
              <input
                className="input"
                style={{ height: 44 }}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            <button
              className="btn btn-primary"
              style={{ height: 44, fontSize: 15, fontWeight: 600, marginTop: 4 }}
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
