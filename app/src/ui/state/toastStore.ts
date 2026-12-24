import { create } from 'zustand';

export interface Toast { id: number; tone: 'info' | 'error' | 'success'; message: string }

interface ToastState {
  toasts: Toast[];
  push(tone: Toast['tone'], message: string): void;
  dismiss(id: number): void;
}

let next = 1;
export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push(tone, message) {
    const id = next++;
    set({ toasts: [...get().toasts.slice(-3), { id, tone, message }] });
    setTimeout(() => get().dismiss(id), tone === 'error' ? 6000 : 3500);
  },
  dismiss(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },
}));

export const toast = {
  info: (m: string) => useToasts.getState().push('info', m),
  error: (m: string) => useToasts.getState().push('error', m),
  success: (m: string) => useToasts.getState().push('success', m),
};
