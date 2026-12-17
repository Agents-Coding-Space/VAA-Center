import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useToast } from '../components/ToastContext';
import { SideDrawer } from '../components/SideDrawer';
import { InfoTip } from '../components/Tooltip';
import { IconPlus, IconFolder } from '../components/SvgIcons';

export const ProjectsPage: React.FC = () => {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [projects, setProjects] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', customer_name: '', visibility: 'TEAM' });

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
    try {
      const res = await apiRequest<{ project: any }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setOpen(false);
      setForm({ code: '', name: '', customer_name: '', visibility: 'TEAM' });
      notify('Đã tạo dự án mới.', 'success');
      navigate(`/projects/${res.project.id}`);
    } catch (e: any) {
      notify(e.message, 'error');
    }
  };

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2>Dự án Đánh giá ATTT</h2>
          <InfoTip text="Quản lý Host Master, rà soát Audit trực tiếp, gom nhóm VA Zero-Miss và xuất báo cáo chuẩn NCS." />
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
                <td className="mono">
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
                <td colSpan={7} className="text-muted" style={{ textAlign: 'center', padding: 30 }}>
                  Chưa có dự án nào. Nhấn "Tạo Dự án mới" để bắt đầu.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <SideDrawer open={open} title="Tạo Dự án mới" onClose={() => setOpen(false)}>
        <form onSubmit={handleCreate} className="flex-col gap-4">
          <div>
            <label className="form-label">Mã dự án *</label>
            <input
              className="input"
              required
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="VD: NCS-2026-01"
            />
          </div>
          <div>
            <label className="form-label">Tên dự án *</label>
            <input
              className="input"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Khách hàng *</label>
            <input
              className="input"
              required
              value={form.customer_name}
              onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Phạm vi</label>
            <select
              className="select"
              value={form.visibility}
              onChange={(e) => setForm({ ...form, visibility: e.target.value })}
            >
              <option value="TEAM">TEAM</option>
              <option value="RESTRICTED">RESTRICTED</option>
            </select>
          </div>
          <button className="btn btn-primary">Tạo Dự án</button>
        </form>
      </SideDrawer>
    </div>
  );
};
