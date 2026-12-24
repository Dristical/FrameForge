/**
 * Parsed 3D LUTs, shared by preview and export. The UI loads a project's LUT files (through main)
 * and registers them here; the frame builder looks them up by id when building layers.
 */
import { parseCube } from '../core/color';
import type { LutData } from './compositor';

const luts = new Map<string, LutData>();
const failed = new Map<string, string>();

/** Parse and store a LUT. Throws LutError with a readable message if the file is invalid. */
export function registerLut(id: string, text: string): LutData {
  const { size, data } = parseCube(text);
  const lut = { key: `${id}:${size}:${data.length}:${data[1]}:${data[data.length - 2]}`, size, data };
  luts.set(id, lut);
  failed.delete(id);
  return lut;
}

export function markLutFailed(id: string, reason: string) { failed.set(id, reason); }
export const getLut = (id: string): LutData | null => luts.get(id) ?? null;
export const lutError = (id: string): string | undefined => failed.get(id);
export const hasLut = (id: string) => luts.has(id);
