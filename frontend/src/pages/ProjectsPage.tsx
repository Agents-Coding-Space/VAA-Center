import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { SideDrawer } from '../components/SideDrawer';
import { IconPlus, IconFolder } from '../components/SvgIcons';

export const ProjectsPage: React.FC = () => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', customer_name: '', visibility: 'TEAM' });
  const [err, setErr] = useState('');

  const load = () => {
    apiRequest<{ projects: any[] }>('/api/projects')
      .then((res) => setProjects(res.projects || []))
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiRequest<{ project: any }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setOpen(false);
      setForm({ code: '', name: '', customer_name: '', visibility: 'TEAM' });
      navigate(`/projects/${res.project.id}`);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Dự án Đánh giá ATTT (VA &amp; Audit)</h2>
          <p className="text-muted" style={{ margin: '2px 0 0' }}>
            Quản lý thiết bị, rà soát Audit trực tiếp, gom nhóm VA Zero-Miss &amp; xuất báo cáo
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen(true)}>
          <IconPlus />
          <span>Tạo Dự án mới</span>
        </button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Mã DA</th>
              <th>Tên dự án</th>
              <th>Khách hàng</th>
              <th>Phạm vi</th>
              <th>Thiết bị</th>
              <th>Lỗ hổng VA</th>
              <th>Nhóm VA</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id} onClick={() => navigate(`/projects/${p.id}`)} style={{ cursor: 'pointer' }}>
                <td>
                  <strong>{p.code}</strong>
                </td>
                <td>
                  <div className="flex items-center gap-2">
                    <IconFolder />
                    <span>{p.name}</span>
                  </div>
                </td>
                <td>{p.customer_name}</td>
                <td>
                  <span className="badge badge-info">{p.visibility}</span>
                </td>
                <td>{p.host_count}</td>
                <td>{p.va_count}</td>
                <td>{p.va_group_count}</td>
              </tr>
            ))}
            {projects.length === 0 && (
              <tr>
                <td colSpan={7} className="text-muted">
                  Chưa có dự án nào. Nhấn "Tạo Dự án mới" để bắt đầu.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <SideDrawer open={open} title="Tạo Dự án mới" onClose={() => setOpen(false)}>
        <form onSubmit={handleCreate} className="flex-col gap-3">
          {err && <div className="badge badge-danger">{err}</div>}
          <div>
            <label className="text-muted">Mã dự án *</label>
            <input
              className="input mt-2"
              required
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="VD: NCS-2026-01"
            />
          </div>
          <div>
            <label className="text-muted">Tên dự án *</label>
            <input
              className="input mt-2"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="text-muted">Khách hàng *</label>
            <input
              className="input mt-2"
              required
              value={form.customer_name}
              onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
            />
          </div>
          <div>
            <label className="text-muted">Phạm vi</label>
            <select
              className="select mt-2"
              value={form.visibility}
              onChange={(e) => setForm({ ...form, visibility: e.target.value })}
            >
              <option value="TEAM">TEAM</option>
              <option value="RESTRICTED">RESTRICTED</option>
            </select>
          </div>
          <button className="btn btn-primary mt-2">Tạo Dự án</button>
        </form>
      </SideDrawer>
    </div>
  );
};
