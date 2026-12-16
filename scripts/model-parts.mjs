import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const HOST_FILE_LIMIT = 25 * 1024 * 1024;
export const MODEL_PART_BYTES = 16 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function splitModel(bytes, chunkBytes = MODEL_PART_BYTES) {
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
    const data = bytes.subarray(offset, offset + chunkBytes);
    const sha256 = hash(data);
    parts.push({url:`/model-parts/${sha256}.bin`,bytes:data.length,sha256});
  }
  return {bytes:bytes.length,sha256:hash(bytes),chunks:parts};
}
function walk(dir) {
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry => entry.isDirectory() ? walk(join(dir,entry.name)) : [join(dir,entry.name)]);
}
/** Build adapter: pinned model inputs -> immutable optional network pieces. */
export function prepareModelParts(root = 'public', specsPath = 'model-assets.json') {
  const specs = JSON.parse(readFileSync(specsPath,'utf8'));
  const descriptors = {};
  for (const [folder, files] of [['models/opus-mt-en-zh',specs.translation.files],['vendor/sherpa',specs.speech.files]]) {
    for (const spec of files) {
      if (spec.bytes <= HOST_FILE_LIMIT) continue;
      const bytes = readFileSync(join(root,folder,spec.path));
      if (bytes.length !== spec.bytes || hash(bytes) !== spec.sha256) throw Error(`Model verification failed: ${folder}/${spec.path}. Run npm run setup:models.`);
      descriptors[`/${folder}/${spec.path}`] = splitModel(bytes);
    }
  }
  // Fail clearly if an unregistered oversized public file would slip into hosting.
  for (const path of walk(root)) {
    const url = '/' + path.slice(root.length + 1).replaceAll('\\','/');
    // Only the three known large files are removed by the publishing adapter.
    if (statSync(path).size > HOST_FILE_LIMIT && !descriptors[url]) throw Error(`Oversized public file lacks a model descriptor: ${url}`);
  }
  return descriptors;
}
/** Replace copied originals in dist; every final deploy file must fit the host. */
export function writeModelParts(outDir, descriptors) {
  mkdirSync(join(outDir,'model-parts'),{recursive:true});
  for (const [url, descriptor] of Object.entries(descriptors)) {
    const original = join(outDir,url.slice(1));
    const bytes = readFileSync(original);
    if (hash(bytes) !== descriptor.sha256) throw Error(`Model changed during build: ${url}`);
    let offset = 0;
    for (const part of descriptor.chunks) {
      writeFileSync(join(outDir,part.url.slice(1)),bytes.subarray(offset,offset+part.bytes));
      offset += part.bytes;
    }
    unlinkSync(original);
  }
  for (const path of walk(outDir)) if (statSync(path).size > HOST_FILE_LIMIT) throw Error(`Deploy file exceeds 25 MiB: ${path}`);
}
