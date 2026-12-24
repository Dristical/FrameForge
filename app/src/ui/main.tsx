import { createRoot } from 'react-dom/client';

if (location.hash === '#spike') {
  void import('../spike/spike').then((m) => m.runSpike());
} else {
  void Promise.all([import('./App'), import('./state/editorStore'), import('./state/mediaStore'), import('./state/aiStore')]).then(([{ App }, { useEditor }, { useMedia }, { useAi }]) => {
    // Read-only handle for end-to-end tests and debugging.
    (window as unknown as { ffStores: unknown }).ffStores = { editor: useEditor, media: useMedia, ai: useAi };
    createRoot(document.getElementById('root')!).render(<App />);
  });
}
