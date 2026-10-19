import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { PreviewPane } from './components/PreviewPane';
import { RenderDock } from './components/RenderDock';
import { useIpcBootstrap } from './hooks/useIpcBootstrap';

export default function App() {
  useIpcBootstrap();

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0a0a0c] text-zinc-200">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <PreviewPane />
      </div>
      <RenderDock />
    </div>
  );
}
