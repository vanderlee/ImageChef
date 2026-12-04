import type { EncodeOptions } from '@jsquash/webp/codec/enc/webp_enc.js';

export default function createEncoder(options: { noInitialRun: boolean }): Promise<{
  encode(data: Uint8ClampedArray, width: number, height: number, options: EncodeOptions): Uint8Array<ArrayBuffer> | null;
}>;
