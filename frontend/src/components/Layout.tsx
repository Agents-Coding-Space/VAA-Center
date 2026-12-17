import React, { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { apiRequest } from '../services/api';
import {
  IconFolder,
  IconLibrary,
  IconBrain,
  IconSettings,
  IconSun,
  IconMoon,
  IconLogout,
} from './SvgIcons';
import lightLogo from '../assets/NCS_Logo_NEN_TRANG.svg';
import darkLogo from '../assets/Logo_NCS_NEN_DEN.svg';

export const Layout: React.FC = () => {
  const { user, theme, toggleTheme, logout } = useAuth();
  const [activeJobs, setActiveJobs] = useState(0);

  useEffect(() => {
    let alive = true;
    const poll = () => {
      apiRequest<{ jobs: any[] }>('/api/jobs?limit=10')
        .then((res) => {
          if (!alive) return;
          const running = (res.jobs || []).filter(
            (j) => j.status === 'QUEUED' || j.status === 'RUNNING'
          ).length;
          setActiveJobs(running);
        })
        .catch(() => {});
    };
    poll();
    const id = setInterval(poll, 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const logoSrc = theme === 'dark' ? darkLogo : lightLogo;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <img src={logoSrc} alt="NCS Logo" />
        </div>
        <nav className="nav-list">
          <NavLink to="/projects" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <IconFolder />
            <span>Dự án</span>
          </NavLink>
          <NavLink to="/library" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <IconLibrary />
            <span>Kho Checklist &amp; Script</span>
          </NavLink>
          <NavLink to="/knowledge" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <IconBrain />
            <span>Tri thức &amp; Quy tắc</span>
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <IconSettings />
            <span>Cài đặt</span>
          </NavLink>
        </nav>
        <div className="sidebar-footer">
          <div className="flex items-center justify-between">
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{user?.full_name}</div>
              <div className="text-muted">
                {user?.username} · <span className="badge badge-info">{user?.role}</span>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-sm" style={{ flex: 1 }} onClick={toggleTheme}>
              {theme === 'light' ? <IconMoon /> : <IconSun />}
              <span>{theme === 'light' ? 'Tối' : 'Sáng'}</span>
            </button>
            <button className="btn btn-sm" onClick={logout} title="Đăng xuất">
              <IconLogout />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div style={{ fontWeight: 600, fontSize: 15 }}>VA-Audit Center — NCS Workspace</div>
          <div className="flex items-center gap-3">
            {activeJobs > 0 ? (
              <span className="badge badge-warning">Đang chạy {activeJobs} tác vụ nền</span>
            ) : (
              <span className="badge badge-success">Hệ thống sẵn sàng</span>
            )}
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
