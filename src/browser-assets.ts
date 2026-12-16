import type { AssetStore, ReleaseStatus } from './updates';

/** Adapter: static metadata and the service worker's versioned message protocol. */
export class BrowserAssetStore implements AssetStore {
  private worker?: Promise<ServiceWorker>;
  private connect(): Promise<ServiceWorker> {
    return this.worker ??= (async () => {
      if (!('serviceWorker' in navigator) || !window.isSecureContext) throw Error('Offline updates require HTTPS or localhost and service-worker support.');
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      if (registration.active) return registration.active;
      return new Promise<ServiceWorker>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Offline setup timed out. Please retry.')), 30000);
        void navigator.serviceWorker.ready.then(ready => { clearTimeout(timer); resolve(ready.active!); }, reject);
      });
    })().catch(error => { this.worker = undefined; throw error; });
  }
  private async request<T>(type: string, version?: string, progress?: (message: string) => void, onlyIfUnselected = false): Promise<T> {
    const worker = await this.connect();
    return new Promise<T>((resolve, reject) => {
      const channel = new MessageChannel();
      let timer: ReturnType<typeof setTimeout>;
      const close = () => { clearTimeout(timer); channel.port1.close(); };
      const renew = () => { clearTimeout(timer); timer = setTimeout(() => { close(); reject(Error('Update timed out. Your current app is unchanged; retry when connected.')); }, 120000); };
      channel.port1.onmessage = ({ data }) => {
        renew();
        if (data.progress) { progress?.(data.progress); return; }
        close();
        if (data.error) reject(Error(data.error)); else resolve(data.result as T);
      };
      renew();
      worker.postMessage({ protocol: 1, type, version, onlyIfUnselected }, [channel.port2]);
    });
  }
  status() { return this.request<ReleaseStatus>('status'); }
  async latest() {
    const response = await fetch('/latest.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('Could not check the latest version. Reconnect and retry.');
    const data = await response.json();
    if (data.schema !== 1 || !/^[a-f0-9]{64}$/.test(data.version)) throw Error('The server returned invalid version information.');
    return data.version as string;
  }
  install(version: string, progress: (message: string) => void) { return this.request<void>('install', version, progress); }
  select(version: string, onlyIfUnselected = false) { return this.request<void>('select', version, undefined, onlyIfUnselected); }
}
