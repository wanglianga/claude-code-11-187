import { setMetricsOpen, signOut, updateCatalog, useStore } from '../state/store';

function IconMetrics() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}
function IconLogout() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </svg>
  );
}
function IconRefresh() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export default function TopBar() {
  const session = useStore((s) => s.session);
  const online = useStore((s) => s.online);
  const catalogVersion = useStore((s) => s.catalogVersion);
  const catalog = useStore((s) => s.catalog);
  const updateAvailable = useStore((s) => s.updateAvailable);
  const catalogLoading = useStore((s) => s.catalogLoading);

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand-mini">
          <span className="logo">☀</span>
          <span className="brand-text">阳工配置台</span>
        </div>
        <span className="ver-chip" data-testid="catalog-version-chip" title="当前生效目录版本">
          目录 v{catalogVersion} · {catalog ? catalog.products.length.toLocaleString() : '…'} 款
        </span>
        <span className={`net-pill ${online ? '' : 'offline'}`} data-testid="net-pill">
          <span className="net-dot" />
          <span className="net-label">{online ? '在线' : '离线'}</span>
        </span>

        <span className="topbar-spacer" />

        {updateAvailable != null && online && (
          <button
            className="update-btn"
            onClick={() => void updateCatalog()}
            disabled={catalogLoading}
            data-testid="catalog-update-btn"
            aria-busy={catalogLoading}
            title="联网拉取最新两版目录中的 v2 更新"
          >
            <IconRefresh />
            <span className="update-label">{catalogLoading ? '更新中…' : `更新到 v${updateAvailable}`}</span>
          </button>
        )}

        <button className="icon-btn" onClick={() => setMetricsOpen(true)} aria-label="验证记录与性能指标" title="验证记录" data-testid="metrics-open-btn">
          <IconMetrics />
        </button>

        <div className="user-chip" title={`${session?.role ?? ''} · ${session?.org ?? ''}`}>
          <span className="avatar">{session?.name?.slice(0, 1) ?? '工'}</span>
          <span className="hide-sm">{session?.name ?? ''}</span>
        </div>
        <button className="icon-btn" onClick={signOut} aria-label="退出登录" title="退出登录" data-testid="logout-btn">
          <IconLogout />
        </button>
      </div>
    </header>
  );
}
