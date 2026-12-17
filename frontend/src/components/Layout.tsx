import React, { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { Tooltip } from './Tooltip';
import { BackgroundJobsDrawer } from './BackgroundJobsDrawer';
import {
  IconFolder,
  IconLibrary,
  IconBrain,
  IconSettings,
  IconSun,
  IconMoon,
  IconLogout,
  IconPanelLeftClose,
  IconPanelLeftOpen,
  IconRefresh,
  IconCheck,
} from './SvgIcons';
import lightLogo from '../assets/NCS_Logo_NEN_TRANG.svg';
import darkLogo from '../assets/Logo_NCS_NEN_DEN.svg';

const NAV_ITEMS = [
  { to: '/projects', label: 'Dự án', icon: IconFolder },
  { to: '/library', label: 'Kho Checklist & Script', icon: IconLibrary },
  { to: '/knowledge', label: 'Tri thức & Quy tắc', icon: IconBrain },
  { to: '/settings', label: 'Cài đặt', icon: IconSettings },
];

export const Layout: React.FC = () => {
  const { user, theme, toggleTheme, logout } = useAuth();
  const [activeJobs, setActiveJobs] = useState(0);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => localStorage.getItem('vaa_sidebar_collapsed') === '1'
  );

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('vaa_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  };

  const logoSrc = theme === 'dark' ? darkLogo : lightLogo;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-logo">
          {collapsed ? (
            <Tooltip content="Mở rộng sidebar" side="right">
              <button
                type="button"
                className="sidebar-mark"
                style={{ border: 'none', cursor: 'pointer' }}
                onClick={toggleSidebar}
                aria-label="Mở rộng sidebar"
              >
                NCS
              </button>
            </Tooltip>
          ) : (
            <>
              <img src={logoSrc} alt="NCS Logo" />
              <Tooltip content="Thu gọn sidebar" side="right">
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={toggleSidebar}
                  aria-label="Thu gọn sidebar"
                >
                  <IconPanelLeftClose />
                </button>
              </Tooltip>
            </>
          )}
        </div>

        <nav className="nav-list">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const linkEl = (
              <NavLink
                to={to}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              >
                <Icon />
                {!collapsed && <span>{label}</span>}
              </NavLink>
            );
            return collapsed ? (
              <Tooltip key={to} content={label} side="right">
                {linkEl}
              </Tooltip>
            ) : (
              <React.Fragment key={to}>{linkEl}</React.Fragment>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {collapsed && (
            <Tooltip content="Mở rộng sidebar" side="right">
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={toggleSidebar}
                aria-label="Mở rộng sidebar"
              >
                <IconPanelLeftOpen />
              </button>
            </Tooltip>
          )}
          {!collapsed && (
            <div className="flex items-center justify-between">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user?.full_name}
                </div>
                <div className="text-muted flex items-center gap-2">
                  <span>{user?.username}</span>
                  <span className="badge badge-info">{user?.role}</span>
                </div>
              </div>
            </div>
          )}
          <div className={`flex ${collapsed ? 'flex-col' : ''} gap-2`}>
            <Tooltip content={theme === 'light' ? 'Giao diện Tối' : 'Giao diện Sáng'} side="right">
              <button
                className={`btn btn-sm ${collapsed ? 'btn-icon' : ''}`}
                style={collapsed ? undefined : { flex: 1 }}
                onClick={toggleTheme}
              >
                {theme === 'light' ? <IconMoon /> : <IconSun />}
                {!collapsed && <span>{theme === 'light' ? 'Tối' : 'Sáng'}</span>}
              </button>
            </Tooltip>
            <Tooltip content="Đăng xuất" side="right">
              <button
                className="btn btn-sm btn-icon"
                onClick={logout}
                aria-label="Đăng xuất"
              >
                <IconLogout />
              </button>
            </Tooltip>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="flex items-center gap-2" style={{ fontWeight: 600, fontSize: 14.5 }}>
            <span>VA-Audit Center</span>
            <span className="text-muted">· NCS Workspace</span>
          </div>
          <div className="flex items-center gap-3">
            <Tooltip content="Mở Trung tâm Tác vụ nền để xem, tạm dừng hoặc hủy" side="bottom">
              <button
                type="button"
                className={`btn btn-sm ${activeJobs > 0 ? 'badge-warning' : ''}`}
                onClick={() => setJobsOpen(true)}
              >
                {activeJobs > 0 ? (
                  <>
                    <IconRefresh size={14} className="spin" />
                    <span>{activeJobs} tác vụ</span>
                  </>
                ) : (
                  <>
                    <IconCheck size={14} />
                    <span>Tác vụ nền</span>
                  </>
                )}
              </button>
            </Tooltip>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      <BackgroundJobsDrawer
        open={jobsOpen}
        onClose={() => setJobsOpen(false)}
        onActiveCountChange={setActiveJobs}
      />
    </div>
  );
};
