import React, { useEffect, useState } from 'react';
import { SideDrawer } from './SideDrawer';
import { IconCheck, IconCode } from './SvgIcons';

export interface TestcaseDraft {
  id?: number;
  stt: string;
  category_id?: number | string;
  custom_category_id?: number | string;
  title: string;
  title_vi: string;
  cis_mapping_id: string;
  standard_ref: string;
  check_type: string;
  is_manual: boolean;
  command_text: string;
  expected_value: string;
  description: string;
  description_vi: string;
  rationale: string;
  impact: string;
  impact_vi: string;
  solution: string;
  solution_vi: string;
  note: string;
  script_content?: string;
}

interface Props {
  open: boolean;
  mode: 'template' | 'custom';
  title: string;
  categories: Array<{ id: number; stt: string; name: string }>;
  initialData: Partial<TestcaseDraft> | null;
  readOnly?: boolean;
  scriptPreview?: string;
  onClose: () => void;
  onSave: (draft: TestcaseDraft) => Promise<void>;
}

const CHECK_TYPES = [
  'CMD_EXEC',
  'REGISTRY_SETTING',
  'PASSWORD_POLICY',
  'LOCKOUT_POLICY',
  'AUDIT_POLICY_SUBCATEGORY',
  'USER_RIGHTS_POLICY',
  'FILE_CONTENT_CHECK',
  'BANNER_CHECK',
  'MANUAL',
];

export const TestcaseEditorDrawer: React.FC<Props> = ({
  open,
  mode,
  title,
  categories,
  initialData,
  readOnly = false,
  scriptPreview = '',
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<TestcaseDraft>({
    stt: '',
    category_id: '',
    custom_category_id: '',
    title: '',
    title_vi: '',
    cis_mapping_id: '',
    standard_ref: 'CIS',
    check_type: 'CMD_EXEC',
    is_manual: false,
    command_text: '',
    expected_value: '',
    description: '',
    description_vi: '',
    rationale: '',
    impact: '',
    impact_vi: '',
    solution: '',
    solution_vi: '',
    note: '',
    script_content: '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!initialData) return;
    setForm({
      id: initialData.id,
      stt: initialData.stt || '',
      category_id: initialData.category_id ?? categories[0]?.id ?? '',
      custom_category_id: initialData.custom_category_id ?? categories[0]?.id ?? '',
      title: initialData.title || '',
      title_vi: initialData.title_vi || '',
      cis_mapping_id: initialData.cis_mapping_id || initialData.stt || '',
      standard_ref: initialData.standard_ref || 'CIS',
      check_type: initialData.check_type || (initialData.is_manual ? 'MANUAL' : 'CMD_EXEC'),
      is_manual: Boolean(initialData.is_manual),
      command_text: initialData.command_text ?? (initialData as any).command_or_condition ?? '',
      expected_value: initialData.expected_value || '',
      description: initialData.description || '',
      description_vi: initialData.description_vi || '',
      rationale: initialData.rationale || '',
      impact: initialData.impact || '',
      impact_vi: initialData.impact_vi || '',
      solution: initialData.solution || '',
      solution_vi: initialData.solution_vi || '',
      note: initialData.note || '',
      script_content: initialData.script_content || '',
    });
  }, [initialData, categories]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer open={open} title={title} onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex-col gap-3">
        <div className="grid-3">
          <div>
            <label className="form-label">STT *</label>
            <input
              className="input mono"
              required
              disabled={readOnly}
              value={form.stt}
              onChange={(e) => setForm({ ...form, stt: e.target.value })}
              placeholder="1.1.1"
            />
          </div>
          <div>
            <label className="form-label">CIS ID Mapping</label>
            <input
              className="input mono"
              disabled={readOnly}
              value={form.cis_mapping_id}
              onChange={(e) => setForm({ ...form, cis_mapping_id: e.target.value })}
              placeholder="VD: 1.1.1"
            />
          </div>
          <div>
            <label className="form-label">Tiêu chuẩn</label>
            <input
              className="input"
              disabled={readOnly}
              value={form.standard_ref}
              onChange={(e) => setForm({ ...form, standard_ref: e.target.value })}
              placeholder="CIS / TCVN / STIG"
            />
          </div>
        </div>

        <div className="grid-3">
          <div>
            <label className="form-label">Category</label>
            <select
              className="select"
              disabled={readOnly}
              value={mode === 'template' ? form.category_id : form.custom_category_id}
              onChange={(e) =>
                setForm(
                  mode === 'template'
                    ? { ...form, category_id: e.target.value }
                    : { ...form, custom_category_id: e.target.value }
                )
              }
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.stt} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label">Loại kiểm tra (Check Type)</label>
            <select
              className="select mono"
              disabled={readOnly}
              value={CHECK_TYPES.includes(form.check_type) ? form.check_type : 'CMD_EXEC'}
              onChange={(e) => setForm({ ...form, check_type: e.target.value })}
            >
              {CHECK_TYPES.map((ct) => (
                <option key={ct} value={ct}>
                  {ct}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center" style={{ paddingTop: 22 }}>
            <label className="flex items-center gap-2" style={{ cursor: 'pointer', fontSize: 13.5 }}>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={form.is_manual}
                onChange={(e) => setForm({ ...form, is_manual: e.target.checked })}
              />
              <span>Kiểm tra thủ công (Manual)</span>
            </label>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label className="form-label">Tiêu đề gốc (EN) *</label>
            <input
              className="input"
              required
              disabled={readOnly}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Tiêu đề tiếng Việt (VI)</label>
            <input
              className="input"
              value={form.title_vi}
              onChange={(e) => setForm({ ...form, title_vi: e.target.value })}
            />
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label className="form-label">Command / Condition</label>
            <textarea
              className="textarea mono"
              rows={3}
              disabled={readOnly}
              value={form.command_text}
              onChange={(e) => setForm({ ...form, command_text: e.target.value })}
              placeholder="sysctl / PowerShell / Registry key..."
            />
          </div>
          <div>
            <label className="form-label">Expected Value / Regex</label>
            <textarea
              className="textarea mono"
              rows={3}
              disabled={readOnly}
              value={form.expected_value}
              onChange={(e) => setForm({ ...form, expected_value: e.target.value })}
              placeholder="VD: ^[1-9]\d*$ hoặc >= 14"
            />
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label className="form-label">Mô tả (EN)</label>
            <textarea
              className="textarea"
              rows={2}
              disabled={readOnly}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Mô tả tiếng Việt (VI)</label>
            <textarea
              className="textarea"
              rows={2}
              value={form.description_vi}
              onChange={(e) => setForm({ ...form, description_vi: e.target.value })}
            />
          </div>
        </div>

        <div>
          <label className="form-label">Rationale</label>
          <textarea
            className="textarea"
            rows={2}
            disabled={readOnly}
            value={form.rationale}
            onChange={(e) => setForm({ ...form, rationale: e.target.value })}
          />
        </div>

        <div className="grid-2">
          <div>
            <label className="form-label">Ảnh hưởng (EN)</label>
            <textarea
              className="textarea"
              rows={2}
              disabled={readOnly}
              value={form.impact}
              onChange={(e) => setForm({ ...form, impact: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Ảnh hưởng (VI)</label>
            <textarea
              className="textarea"
              rows={2}
              value={form.impact_vi}
              onChange={(e) => setForm({ ...form, impact_vi: e.target.value })}
            />
          </div>
        </div>

        <div className="grid-2">
          <div>
            <label className="form-label">Khuyến nghị (EN)</label>
            <textarea
              className="textarea"
              rows={2}
              disabled={readOnly}
              value={form.solution}
              onChange={(e) => setForm({ ...form, solution: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Khuyến nghị khắc phục (VI)</label>
            <textarea
              className="textarea"
              rows={2}
              value={form.solution_vi}
              onChange={(e) => setForm({ ...form, solution_vi: e.target.value })}
            />
          </div>
        </div>

        <div>
          <label className="form-label">Ghi chú kỹ thuật</label>
          <input
            className="input"
            disabled={readOnly && mode === 'template'}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="Ghi chú ngoại lệ / tương thích hệ thống..."
          />
        </div>

        {mode === 'custom' && (
          <div>
            <label className="form-label">Ghi đè mã Sub-Script (PowerShell / Bash — tùy chọn)</label>
            <textarea
              className="textarea mono"
              rows={4}
              value={form.script_content || ''}
              onChange={(e) => setForm({ ...form, script_content: e.target.value })}
              placeholder="Dán script tùy chỉnh nếu cần ghi đè file sub-script..."
            />
          </div>
        )}

        {scriptPreview && (
          <div>
            <div className="flex items-center gap-2 mb-2">
              <IconCode size={15} />
              <span className="form-label" style={{ marginBottom: 0 }}>
                Module Sub-Script hiện tại
              </span>
            </div>
            <pre className="code-block" style={{ margin: 0, maxHeight: 180 }}>
              {scriptPreview}
            </pre>
          </div>
        )}

        <div className="flex justify-between items-center mt-2">
          <button type="button" className="btn" onClick={onClose}>
            Đóng
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <IconCheck size={15} />
            <span>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
          </button>
        </div>
      </form>
    </SideDrawer>
  );
};
