import '../public/model-resource-store.js';
import type { ModelResourceStore } from './domain';

/** Adapter: presents split model downloads through Transformers.js's cache hook.
 * Small files retain the library's existing cache; model pieces stay optional.
 */
export class TranslationModelCache {
  constructor(private resources: ModelResourceStore, private splitPaths: ReadonlySet<string>) {}
  async match(request: string): Promise<Response | undefined> {
    const url = new URL(request, globalThis.location.href);
    if (url.origin === globalThis.location.origin && this.splitPaths.has(url.pathname)) {
      const result = await this.resources.load(url.pathname);
      return new Response(result.bytes, {headers:{'Content-Type':'application/octet-stream','Content-Length':String(result.bytes.byteLength)}});
    }
    try { return await (await caches.open('transformers-cache')).match(request); }
    catch { return undefined; }
  }
  async put(request: string, response: Response): Promise<void> {
    const url = new URL(request, globalThis.location.href);
    if (url.origin === globalThis.location.origin && this.splitPaths.has(url.pathname)) return;
    try { await (await caches.open('transformers-cache')).put(request, response); }
    catch { /* Cache Storage may be unavailable; current online use can continue. */ }
  }
}
