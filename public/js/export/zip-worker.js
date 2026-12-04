import { makeZip } from './downloads.js';

self.onmessage = async ({ data: files }) => {
  try {
    self.postMessage({ archive: await makeZip(files) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
