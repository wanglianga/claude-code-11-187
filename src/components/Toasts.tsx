import { useStore } from '../state/store';

export default function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toast-stack" aria-live="polite" data-testid="toast-stack">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} role="status" data-testid="toast">
          <span aria-hidden>{t.tone === 'ok' ? '✓' : t.tone === 'err' ? '✕' : 'ℹ'}</span>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
