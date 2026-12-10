import type { ReactNode } from 'react';

export default function BootScreen({ error }: { error?: string | null }) {
  return (
    <div className="boot-screen">
      <div className="boot-card">
        <div className="boot-logo">☀</div>
        <h1>阳工 · 屋顶太阳能配置台</h1>
        <p className="sub">18,000 种板 / 逆变器 / 储能 · 兼容校验 · 布局与报价离线复演</p>
        {error ? (
          <div className="login-card" style={{ marginTop: 22 }}>
            <div className="compat-banner err" style={{ padding: 14 }}>
              <div className="compat-icon">!</div>
              <div>
                <div className="compat-title">启动数据加载失败</div>
                <div className="compat-desc">{error}</div>
                <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => location.reload()}>
                  重新加载
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="spinner" aria-label="启动中" />
        )}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  variant,
  title,
  icon,
  children,
  footer,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  variant: 'bottom' | 'right' | 'full';
  title: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}) {
  if (!open) return null;
  const sheetClass = variant === 'bottom' ? 'sheet sheet-bottom' : variant === 'right' ? 'sheet sheet-right' : 'sheet sheet-full';
  return (
    <>
      <div className="mask" onClick={onClose} aria-hidden="true" />
      <div className={sheetClass} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : '面板'} data-testid={testId}>
        <div className="sheet-head">
          {icon}
          <h3>{title}</h3>
          <button className="icon-btn dark" onClick={onClose} aria-label="关闭" data-testid={`${testId?.replace(/[^a-z]/gi, '') ?? 'drawer'}-close`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div style={{ padding: '10px 14px calc(14px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)', background: 'var(--card)' }}>{footer}</div> : null}
      </div>
    </>
  );
}
