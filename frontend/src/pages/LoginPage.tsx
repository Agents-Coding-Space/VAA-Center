import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { IconSun, IconMoon, IconShield } from '../components/SvgIcons';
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
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div className="card" style={{ width: 400, padding: 28 }}>
        <div className="flex items-center justify-between mb-3">
          <img src={logoSrc} alt="NCS Logo" style={{ height: 38 }} />
          <button type="button" className="btn btn-sm" onClick={toggleTheme}>
            {theme === 'light' ? <IconMoon /> : <IconSun />}
          </button>
        </div>

        <h2 style={{ margin: '12px 0 4px', fontSize: 18 }}>VA-Audit Center</h2>
        <p className="text-muted" style={{ marginTop: 0, marginBottom: 18 }}>
          Nền tảng kiểm toán cấu hình an toàn &amp; đánh giá lỗ hổng NCS
        </p>

        {error && (
          <div
            className="badge badge-danger"
            style={{ width: '100%', padding: '8px 12px', borderRadius: 6, marginBottom: 12 }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex-col gap-3">
          <div>
            <label className="text-muted">Tên đăng nhập</label>
            <input
              className="input mt-2"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin hoặc member"
              required
            />
          </div>
          <div>
            <label className="text-muted">Mật khẩu</label>
            <input
              className="input mt-2"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </div>
          <button className="btn btn-primary mt-2" style={{ justifyContent: 'center' }} disabled={submitting}>
            <IconShield />
            <span>{submitting ? 'Đang xác thực...' : 'Đăng nhập'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
