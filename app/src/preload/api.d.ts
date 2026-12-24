import type { FrameForgeApi } from '../shared/ipc';

declare global {
  interface Window {
    frameforge: FrameForgeApi;
  }
}
export {};
