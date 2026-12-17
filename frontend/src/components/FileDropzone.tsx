import React, { useRef, useState } from 'react';
import { IconUpload, IconTrash } from './SvgIcons';

interface FileDropzoneProps {
  label: string;
  accept?: string;
  multiple?: boolean;
  files: File[];
  onChange: (files: File[]) => void;
  hint?: string;
  progress?: number | null;
  error?: string;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  label,
  accept,
  multiple = false,
  files,
  onChange,
  hint,
  progress = null,
  error = '',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const arr = Array.from(incoming);
    if (multiple) {
      const merged = [...files];
      for (const f of arr) {
        if (!merged.some((x) => x.name === f.name && x.size === f.size)) merged.push(f);
      }
      onChange(merged);
    } else {
      onChange([arr[0]]);
    }
  };

  return (
    <div className="flex-col gap-2">
      <span className="form-label" style={{ marginBottom: 0 }}>
        {label}
      </span>
      <div
        className={`dropzone ${dragging ? 'active' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          style={{ display: 'none' }}
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex items-center" style={{ justifyContent: 'center', gap: 8 }}>
          <IconUpload size={20} />
          <strong style={{ fontSize: 14 }}>Kéo &amp; thả file vào đây hoặc bấm để chọn</strong>
        </div>
        {hint && <div className="text-muted mt-2">{hint}</div>}
      </div>

      {files.length > 0 && (
        <div className="flex-col gap-2">
          {files.map((f, idx) => (
            <div
              key={`${f.name}-${idx}`}
              className="flex items-center justify-between"
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--bg-subtle)',
              }}
            >
              <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                {f.name} <span className="text-muted">({formatSize(f.size)})</span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(files.filter((_, i) => i !== idx));
                }}
              >
                <IconTrash size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {progress !== null && progress >= 0 && (
        <div style={{ background: 'var(--bg-subtle)', borderRadius: 6, height: 8, overflow: 'hidden' }}>
          <div style={{ width: `${progress}%`, background: 'var(--accent)', height: '100%' }} />
        </div>
      )}

      {error && (
        <div className="badge badge-danger" style={{ borderRadius: 6, padding: '6px 10px' }}>
          {error}
        </div>
      )}
    </div>
  );
};
