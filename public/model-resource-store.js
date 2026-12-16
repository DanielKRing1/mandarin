/* Classic-worker adapter. ModelResourceStore contract is defined in src/domain.ts. */
/** @implements {import('../src/domain').ModelResourceStore} */
class ChunkedModelResourceStore {
  constructor(cacheName, legacyCacheName, chunkBytes = 16 * 1024 * 1024, descriptors = {}) {
    this.cacheName = cacheName;
    this.legacyCacheName = legacyCacheName;
    this.chunkBytes = chunkBytes;
    this.descriptors = descriptors;
  }
  key(url, part) {
    const key = new URL(url, globalThis.location.href);
    key.searchParams.set('say-less-model-cache', part);
    return key.href;
  }
  async digest(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  }
  async read(cache, url) {
    const response = await cache.match(this.key(url, 'index-v1'));
    if (!response) return;
    const index = await response.json();
    if (index.version !== 1 || !Number.isSafeInteger(index.bytes) || index.bytes <= 0 || index.bytes > 1024 ** 3 || !Array.isArray(index.chunks) || !index.chunks.length
      || index.chunks.some(chunk => !/^[a-f0-9]{64}$/.test(chunk.sha256) || !Number.isSafeInteger(chunk.bytes) || chunk.bytes <= 0 || chunk.bytes > this.chunkBytes)
      || index.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) !== index.bytes) return;
    const bytes = new Uint8Array(index.bytes);
    let offset = 0;
    for (const chunk of index.chunks) {
      const response = await cache.match(this.key(url, chunk.sha256));
      if (!response) return;
      const part = await response.arrayBuffer();
      if (part.byteLength !== chunk.bytes || await this.digest(part) !== chunk.sha256) return;
      bytes.set(new Uint8Array(part), offset); offset += part.byteLength;
    }
    return bytes.buffer;
  }
  async save(cache, url, bytes) {
    const chunks = [];
    for (let offset = 0; offset < bytes.byteLength; offset += this.chunkBytes) {
      const part = bytes.slice(offset, offset + this.chunkBytes);
      const sha256 = await this.digest(part);
      await cache.put(this.key(url, sha256), new Response(part));
      chunks.push({sha256, bytes:part.byteLength});
    }
    // Publish completeness last. Content-addressed parts also make concurrent
    // workers and interrupted writes safe without overwriting a valid index.
    await cache.put(this.key(url, 'index-v1'), new Response(JSON.stringify({version:1, bytes:bytes.byteLength, chunks}), {headers:{'Content-Type':'application/json'}}));
  }
  async load(url) {
    const descriptor = this.descriptors[new URL(url, globalThis.location.href).pathname];
    if (descriptor) return this.loadSplit(url, descriptor);
    let cache;
    try {
      cache = await caches.open(this.cacheName);
      const bytes = await this.read(cache, url);
      if (bytes) return {bytes, cached:true};
    } catch { /* Eviction, corrupt metadata, or unavailable storage: try network. */ }
    let bytes;
    // Reuse full-file caches from earlier app releases, if the browser saved them.
    try {
      if (this.legacyCacheName && await caches.has(this.legacyCacheName)) {
        const response = await (await caches.open(this.legacyCacheName)).match(url);
        if (response?.ok) bytes = await response.arrayBuffer();
      }
    } catch { /* A legacy cache is optional. */ }
    if (!bytes) {
      let response;
      try { response = await fetch(url); }
      catch { throw Error('This voice file is not fully saved on this device. Connect to the internet and tap Hear it once to download it.'); }
      if (!response.ok) throw Error('The voice download failed. Reconnect and retry.');
      bytes = await response.arrayBuffer();
      if (!bytes.byteLength) throw Error('The voice download was empty. Please retry.');
    }
    try {
      if (!cache) throw Error('Storage unavailable');
      await this.save(cache, url, bytes);
      return {bytes, cached:true};
    } catch {
      // Speech still works online; the caller must show that offline saving failed.
      return {bytes, cached:false};
    }
  }
  async loadSplit(url, descriptor) {
    const digestPattern = /^[a-f0-9]{64}$/;
    if (!Number.isSafeInteger(descriptor.bytes) || descriptor.bytes <= 0 || descriptor.bytes > 1024 ** 3 || !digestPattern.test(descriptor.sha256)
      || !Array.isArray(descriptor.chunks) || !descriptor.chunks.length
      || descriptor.chunks.some(part => !digestPattern.test(part.sha256) || part.url !== `/model-parts/${part.sha256}.bin` || !Number.isSafeInteger(part.bytes) || part.bytes <= 0 || part.bytes > this.chunkBytes)
      || descriptor.chunks.reduce((sum, part) => sum + part.bytes, 0) !== descriptor.bytes) throw Error('Invalid model download manifest.');
    let cache, legacy;
    try { cache = await caches.open(this.cacheName); } catch { /* Online use can continue without persistence. */ }
    // Existing voice chunks use the same per-part hashes, so they are reusable.
    // Older whole-file translation caches can also be migrated without downloads.
    try {
      if (this.legacyCacheName && await caches.has(this.legacyCacheName)) {
        const response = await (await caches.open(this.legacyCacheName)).match(url);
        if (response?.ok) legacy = await response.arrayBuffer();
      }
    } catch { /* Legacy data is optional and every reused piece is checked below. */ }
    const bytes = new Uint8Array(descriptor.bytes);
    let offset = 0, cached = !!cache;
    for (const part of descriptor.chunks) {
      const key = this.key(url, part.sha256);
      const valid = async candidate => candidate?.byteLength === part.bytes && await this.digest(candidate) === part.sha256;
      let payload, saved = false;
      try {
        const response = await cache?.match(key);
        const candidate = response && await response.arrayBuffer();
        if (await valid(candidate)) { payload = candidate; saved = true; }
      } catch { /* Missing or corrupt pieces are fetched again individually. */ }
      if (!payload && legacy?.byteLength === descriptor.bytes) {
        const candidate = legacy.slice(offset, offset + part.bytes);
        if (await valid(candidate)) payload = candidate;
      }
      if (!payload) {
        let response;
        try { response = await fetch(part.url, {cache:'no-store'}); }
        catch { throw Error('This model is not fully saved on this device. Reconnect and retry to download its missing pieces.'); }
        if (!response.ok) throw Error(`Model download failed (${response.status}). Reconnect and retry.`);
        payload = await response.arrayBuffer();
        if (!await valid(payload)) throw Error('Model download failed verification. Retry to download the damaged piece.');
      }
      bytes.set(new Uint8Array(payload), offset); offset += part.bytes;
      if (!saved) {
        try { if (!cache) throw Error('Storage unavailable'); await cache.put(key, new Response(payload)); }
        catch { cached = false; }
      }
    }
    if (cached) {
      try {
        await cache.put(this.key(url, 'index-v1'), new Response(JSON.stringify({version:1,bytes:descriptor.bytes,chunks:descriptor.chunks.map(({bytes,sha256})=>({bytes,sha256}))}),{headers:{'Content-Type':'application/json'}}));
      } catch { cached = false; }
    }
    return {bytes:bytes.buffer, cached};
  }
}
globalThis.ChunkedModelResourceStore = ChunkedModelResourceStore;
