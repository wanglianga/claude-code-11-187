// 本地演示账号（纯前端校验，无后端；README 中给出测试账号）。

export interface Account {
  login: string;
  password: string;
  name: string;
  role: string;
  org: string;
}

export const ACCOUNTS: Account[] = [
  {
    login: 'installer@sunfield.cn',
    password: 'solar2026',
    name: '林晓峰',
    role: '安装工程师',
    org: '阳光乡服安装队',
  },
  {
    login: 'reviewer@sunfield.cn',
    password: 'solar2026',
    name: '陈敏',
    role: '方案审核员',
    org: 'SunField 运维中心',
  },
];

export interface Session {
  login: string;
  name: string;
  role: string;
  org: string;
  loginAt: string;
}

const SESSION_KEY = 'solar-console.session.v1';

export function login(loginId: string, password: string): Session | null {
  const acc = ACCOUNTS.find((a) => a.login.toLowerCase() === loginId.trim().toLowerCase());
  if (!acc || acc.password !== password) return null;
  const session: Session = {
    login: acc.login,
    name: acc.name,
    role: acc.role,
    org: acc.org,
    loginAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* 隐私模式下仍可在本次会话使用 */
  }
  return session;
}

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function logout(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}
