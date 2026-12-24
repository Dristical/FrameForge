import { useEffect } from 'react';
import './styles/global.css';
import { useEditor } from './state/editorStore';
import { StartScreen } from './screens/StartScreen';
import { Editor } from './editor/Editor';
import { Toasts } from './components/Toasts';
import { listenForMediaJobs } from './media/importer';
import { startAutosave } from './project/projectIO';
import { listenForAi } from './editor/ai';
import { loadPacks } from './state/packStore';

export function App() {
  const hasProject = useEditor((s) => s.doc !== null);
  useEffect(() => listenForMediaJobs(), []);
  useEffect(() => startAutosave(), []);
  useEffect(() => listenForAi(), []);
  useEffect(() => { void loadPacks(); }, []);
  return (
    <>
      {hasProject ? <Editor /> : <StartScreen />}
      <Toasts />
    </>
  );
}
