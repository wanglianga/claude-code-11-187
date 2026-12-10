import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { debugSnapshot, initApp } from './state/store';
import { metrics, netLog, snapshotStorage } from './metrics';
import { dbEstimateBytes, resetAllLocalData } from './data/db';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

void initApp();

// 离线 Service Worker（仅 http(s) 静态托管下注册；file:// 直接打开时跳过）。
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}

// 验证脚本与现场调试使用的只读/控制接口。
window.__SOLAR__ = {
  metrics: () => metrics.all(),
  netRequests: () => netLog.all(),
  storage: async () => snapshotStorage(await dbEstimateBytes()),
  state: () => debugSnapshot(),
  waitForEvent: async (kind: string, timeoutMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const ev = metrics.last(kind as never);
      if (ev) return ev;
      await new Promise((r) => window.setTimeout(r, 150));
    }
    return null;
  },
  reset: async () => {
    await resetAllLocalData();
    location.reload();
  },
};

declare global {
  interface Window {
    __SOLAR__?: {
      metrics: () => ReturnType<typeof metrics.all>;
      netRequests: () => ReturnType<typeof netLog.all>;
      storage: () => Promise<Awaited<ReturnType<typeof snapshotStorage>>>;
      state: () => ReturnType<typeof debugSnapshot>;
      waitForEvent: (kind: string, timeoutMs?: number) => Promise<unknown>;
      reset: () => Promise<void>;
    };
  }
}
