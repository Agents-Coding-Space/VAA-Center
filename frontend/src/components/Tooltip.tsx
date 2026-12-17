import React, { useState } from 'react';
import { IconInfo } from './SvgIcons';

interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'right' | 'bottom';
}

export const Tooltip: React.FC<TooltipProps> = ({ content, children, side = 'top' }) => {
  const [visible, setVisible] = useState(false);

  if (!content) return <>{children}</>;

  return (
    <span
      className="tooltip-wrap"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      {visible && (
        <span className={`tooltip-box tooltip-${side}`} role="tooltip">
          {content}
        </span>
      )}
    </span>
  );
};

export const InfoTip: React.FC<{ text: string; side?: 'top' | 'right' | 'bottom' }> = ({
  text,
  side = 'top',
}) => (
  <Tooltip content={text} side={side}>
    <button type="button" className="info-tip-btn" aria-label={text} tabIndex={0}>
      <IconInfo size={14} />
    </button>
  </Tooltip>
);
