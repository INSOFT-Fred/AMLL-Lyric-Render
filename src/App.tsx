import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { PreviewPane } from './components/PreviewPane';

export default function App() {
  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0b0b0d]">
      <TitleBar />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar />
        <PreviewPane />
      </div>
    </div>
  );
}
