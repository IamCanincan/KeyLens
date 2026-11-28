import { open } from 'node:fs/promises';

export async function readBoundedFile(path, label) {
  const maxBytes = 1_048_576;
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error(`${label} must be a regular file of at most 1 MiB.`);
    const chunks = [];
    for await (const chunk of file.createReadStream({ start: 0, end: maxBytes, autoClose: false })) chunks.push(chunk);
    const data = Buffer.concat(chunks);
    if (data.length > maxBytes) throw new Error(`${label} must be at most 1 MiB.`);
    return data;
  } finally {
    await file.close();
  }
}
