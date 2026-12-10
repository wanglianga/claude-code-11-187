import type { Catalog, CompatReport, Plan } from '../domain/core';
import { unifyAllPanels } from '../state/store';

export default function CompatPanel({ report, plan, catalog }: { report: CompatReport; plan: Plan; catalog: Catalog }) {
  const mixError = report.errors.find((e) => e.code.startsWith('MIX_'));
  const firstLine = plan.config.panelLines[0];
  const firstProduct = firstLine ? catalog.byCode.get(firstLine.code) : undefined;
  const statusClass = report.errors.length > 0 ? 'err' : report.warnings.length > 0 ? 'warn' : 'ok';
  const icon = report.errors.length > 0 ? '✕' : report.warnings.length > 0 ? '!' : '✓';
  const title = report.errors.length > 0
    ? `存在 ${report.errors.length} 项兼容问题，不能混装/并网`
    : report.warnings.length > 0
      ? '配置兼容，有提醒事项'
      : '实际兼容校验通过';

  return (
    <section className="card" data-testid="compat-card">
      <div className="card-head">
        <h2>兼容结果</h2>
        <span className={`badge ${report.ok ? 'badge-ok' : 'badge-err'}`} data-testid="compat-status" data-ok={report.ok ? 'true' : 'false'}>
          {report.ok ? 'COMPATIBLE' : 'BLOCKED'}
        </span>
      </div>

      <div className={`compat-banner ${statusClass}`} data-testid="compat-banner">
        <div className="compat-icon" aria-hidden>{icon}</div>
        <div style={{ minWidth: 0 }}>
          <div className="compat-title" data-testid="compat-title">{title}</div>
          <div className="compat-desc">
            按当前目录 v{catalog.version} 的接口编号、额定功率与屋顶 J 接口实时计算；替换后即刻刷新。
          </div>
          {mixError && firstProduct && plan.status === 'draft' && (
            <button
              className="btn btn-amber btn-sm"
              style={{ marginTop: 10 }}
              onClick={() => unifyAllPanels(firstLine.code)}
              data-testid="unify-panels-btn"
            >
              一键把所有光伏串统一为 {firstProduct.model}
            </button>
          )}
        </div>
      </div>

      {report.issues.length > 0 && (
        <div className="issue-list" data-testid="issue-list">
          {report.issues.map((issue, i) => (
            <div key={`${issue.code}-${i}`} className={`issue-item ${issue.level}`} data-testid="issue-item" data-code={issue.code}>
              <span className="code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="cap-grid" data-testid="capacity-grid">
        <div className="cap-cell">
          <div className="v mono" data-testid="cap-kwp">{report.capacity.kwp.toFixed(2)}</div>
          <div className="l">光伏装机 kWp（{report.capacity.panelCount} 块）</div>
        </div>
        <div className="cap-cell">
          <div className="v mono" data-testid="cap-ac">{report.capacity.acKw.toFixed(1)}</div>
          <div className="l">逆变器额定 kW</div>
        </div>
        <div className="cap-cell">
          <div className="v mono" data-testid="cap-kwh">{report.capacity.kwh.toFixed(1)}</div>
          <div className="l">储能容量 kWh</div>
        </div>
      </div>
    </section>
  );
}
