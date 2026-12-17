import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import { SideDrawer } from './SideDrawer';
import { Tooltip } from './Tooltip';
import { IconPause, IconPlay, IconStop, IconRefresh } from './SvgIcons';

export interface BackgroundJob {
  id: number;
  job_type: string;
  label: string;
  project_id: number | null;
  project_code?: string | null;
  status: 'QUEUED' | 'RUNNING' | 'PAUSED' | 'DONE' | 'FAILED' | 'CANCELLED';
  progress: number;
  progress_percent: number;
  progress_text?: string | null;
  error_message?: string | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onActiveCountChange?: (count: number) => void;
}

const JOB_STATUS_META: Record<string, { css: string; label: string }> = {
  QUEUED: { css: 'badge-neutral', label: 'Đang chờ' },
  RUNNING: { css: 'badge-info', label: 'Đang chạy' },
  PAUSED: { css: 'badge-warning', label: 'Tạm dừng' },
  DONE: { css: 'badge-success', label: 'Hoàn thành' },
  FAILED: { css: 'badge-danger', label: 'Thất bại' },
  CANCELLED: { css: 'badge-danger', label: 'Đã hủy' },
};

export const BackgroundJobsDrawer: React.FC<Props> = ({ open, onClose, onActiveCountChange }) => {
  const { notify } = useToast();
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  const fetchJobs = async () => {
    try {
      const res = await apiRequest<{ jobs: BackgroundJob[] }>('/api/jobs?limit=30');
      const list = res.jobs || [];
      setJobs(list);
      const active = list.filter((j) => ['QUEUED', 'RUNNING', 'PAUSED'].includes(j.status)).length;
      onActiveCountChange?.(active);
    } catch {
      // ignore polling error
    }
  };

  useEffect(() => {
    fetchJobs();
    const interval = open ? 2500 : 4000;
    const id = setInterval(fetchJobs, interval);
    return () => clearInterval(id);
  }, [open]);

  const act = async (jobId: number, action: 'pause' | 'resume' | 'cancel') => {
    setBusyId(jobId);
    try {
      await apiRequest(`/api/jobs/${jobId}/${action}`, { method: 'POST' });
      const msg =
        action === 'pause' ? 'Đã tạm dừng tác vụ.' : action === 'resume' ? 'Đã tiếp tục tác vụ.' : 'Đã hủy tác vụ.';
      notify(msg, 'info');
      await fetchJobs();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const fmtTime = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return iso;
    }
  };

  return (
    <SideDrawer open={open} title={`Trung tâm Tác vụ nền (${jobs.length})`} onClose={onClose}>
      <div className="flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-muted">Tự động cập nhật 2.5s</span>
          <button className="btn btn-sm" onClick={fetchJobs}>
            <IconRefresh size={14} /> Làm mới
          </button>
        </div>

        {jobs.length === 0 && (
          <div className="card text-muted" style={{ textAlign: 'center', padding: 28 }}>
            Chưa có tác vụ nền nào.
          </div>
        )}

        {jobs.map((j) => {
          const meta = JOB_STATUS_META[j.status] || JOB_STATUS_META.QUEUED;
          const pct = j.progress_percent ?? j.progress ?? 0;
          const canPause = j.status === 'QUEUED' || j.status === 'RUNNING';
          const canResume = j.status === 'PAUSED';
          const canCancel = j.status === 'QUEUED' || j.status === 'RUNNING' || j.status === 'PAUSED';
          const barClass =
            j.status === 'PAUSED'
              ? 'paused'
              : j.status === 'DONE'
              ? 'done'
              : j.status === 'FAILED' || j.status === 'CANCELLED'
              ? 'failed'
              : '';

          return (
            <div key={j.id} className="card flex-col gap-2" style={{ padding: 12 }}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
                  <span className="mono text-muted">#{j.id}</span>
                  <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {j.label}
                  </strong>
                  {j.project_code && (
                    <span className="badge badge-neutral mono">{j.project_code}</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className={`badge ${meta.css}`}>{meta.label}</span>
                  {canPause && (
                    <Tooltip content="Tạm dừng">
                      <button
                        className="btn btn-sm btn-icon"
                        disabled={busyId === j.id}
                        onClick={() => act(j.id, 'pause')}
                        aria-label="Tạm dừng"
                      >
                        <IconPause size={13} />
                      </button>
                    </Tooltip>
                  )}
                  {canResume && (
                    <Tooltip content="Tiếp tục">
                      <button
                        className="btn btn-sm btn-icon btn-primary"
                        disabled={busyId === j.id}
                        onClick={() => act(j.id, 'resume')}
                        aria-label="Tiếp tục"
                      >
                        <IconPlay size={13} />
                      </button>
                    </Tooltip>
                  )}
                  {canCancel && (
                    <Tooltip content="Tắt / Hủy">
                      <button
                        className="btn btn-sm btn-icon btn-danger"
                        disabled={busyId === j.id}
                        onClick={() => act(j.id, 'cancel')}
                        aria-label="Hủy tác vụ"
                      >
                        <IconStop size={13} />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>

              <div className="progress-track">
                <div className={`progress-fill ${barClass}`} style={{ width: `${pct}%` }} />
              </div>

              <div className="flex items-center justify-between text-muted" style={{ fontSize: 12 }}>
                <span>{j.progress_text || j.job_type}</span>
                <span className="mono">
                  {pct}% · {fmtTime(j.started_at || j.created_at)}
                  {j.finished_at ? ` → ${fmtTime(j.finished_at)}` : ''}
                </span>
              </div>

              {j.error_message && (
                <div className="badge badge-danger" style={{ whiteSpace: 'normal', width: '100%' }}>
                  {j.error_message}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SideDrawer>
  );
};
