import { useStore } from './state/store';
import BootScreen from './components/BootScreen';
import Login from './components/Login';
import Console from './components/Console';

export default function App() {
  const stage = useStore((s) => s.stage);
  const bootError = useStore((s) => s.bootError);
  const session = useStore((s) => s.session);

  if (stage === 'booting') return <BootScreen />;
  if (stage === 'error') return <BootScreen error={bootError ?? '启动失败'} />;
  if (stage === 'login' || !session) return <Login />;
  return <Console />;
}
