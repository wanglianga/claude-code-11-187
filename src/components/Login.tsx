import { useState } from 'react';
import { signIn, useStore } from '../state/store';
import { ACCOUNTS } from '../data/accounts';

export default function Login() {
  const [loginId, setLoginId] = useState(ACCOUNTS[0].login);
  const [password, setPassword] = useState(ACCOUNTS[0].password);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useStore((s) => s.online);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    // 本地校验，无网络请求；短暂让出一帧以呈现按压状态。
    window.setTimeout(() => {
      const ok = signIn(loginId, password);
      if (!ok) setError('账号或密码不正确，请使用下方测试账号');
      setBusy(false);
    }, 120);
  };

  const fill = (i: number) => {
    setLoginId(ACCOUNTS[i].login);
    setPassword(ACCOUNTS[i].password);
    setError('');
  };

  return (
    <div className="boot-screen">
      <div className="boot-card">
        <div className="login-card">
          <div className="login-brand">
            <div className="logo">☀</div>
            <div>
              <h1>阳工 · 屋顶太阳能配置台</h1>
              <div className="sub">安装员现场选型 / 兼容校验 / 报价复演</div>
            </div>
          </div>

          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="login-id">工号 / 邮箱</label>
              <input
                id="login-id"
                data-testid="login-account"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                autoComplete="username"
                inputMode="email"
                placeholder="installer@sunfield.cn"
              />
            </div>
            <div className="field">
              <label htmlFor="login-pw">口令</label>
              <input
                id="login-pw"
                data-testid="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="solar2026"
              />
            </div>
            <div className="login-error" data-testid="login-error">{error}</div>
            <button className="btn btn-primary btn-block" type="submit" data-testid="login-submit" aria-busy={busy}>
              {busy ? '正在进入…' : '进入配置台'}
            </button>
          </form>

          <div className="login-hint">
            <div><strong>测试账号（纯本地校验，无需后端）</strong></div>
            <div>安装工程师：<code>installer@sunfield.cn</code> / <code>solar2026</code></div>
            <div>方案审核员：<code>reviewer@sunfield.cn</code> / <code>solar2026</code></div>
            <div style={{ marginTop: 6 }}>
              {ACCOUNTS.map((a, i) => (
                <button key={a.login} type="button" className="btn btn-outline btn-sm" style={{ marginRight: 6, marginTop: 4 }} onClick={() => fill(i)} data-testid={`login-fill-${i}`}>
                  填入{a.role}账号
                </button>
              ))}
            </div>
            <div style={{ marginTop: 6, color: online ? 'var(--green-700)' : '#92600a' }}>
              {online ? '● 当前在线：可加载两版目录与更新' : '● 当前离线：仍可核对本机已确认方案'}
            </div>
          </div>
        </div>
        <p className="sub" style={{ marginTop: 16, fontSize: 12 }}>
          React + TypeScript + Vite 静态构建 · 数据与方案保存在本机 IndexedDB
        </p>
      </div>
    </div>
  );
}
