import type { Progress } from './domain';

/** Adapter infrastructure: one operation at a time; cancellation destroys the worker. */
export class WorkerClient {
  private worker?: Worker;
  private pending?: { id: number; resolve: (value: unknown) => void; reject: (error: Error) => void; progress?: Progress; timer: ReturnType<typeof setTimeout> };
  private nextId = 0;
  constructor(private create: () => Worker) {}
  run<T>(payload: Record<string, unknown>, progress?: Progress): Promise<T> {
    if (this.pending) return Promise.reject(Error('Please wait for the current operation.'));
    if (!this.worker) {
      this.worker = this.create();
      this.worker.onmessage = ({data}) => {
        const pending = this.pending;
        if (!pending || data.id !== pending.id) return;
        if (data.type === 'progress') { pending.progress?.(data.message); return; }
        clearTimeout(pending.timer); this.pending = undefined;
        if (data.type === 'error') { this.worker?.terminate(); this.worker = undefined; pending.reject(Error(data.message)); }
        else pending.resolve(data.result);
      };
      this.worker.onerror = () => this.fail(Error('The local engine could not start. Reload and try again.'));
      this.worker.onmessageerror = () => this.fail(Error('The local engine returned unreadable data.'));
    }
    return new Promise<T>((resolve,reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => this.fail(Error('The local engine took too long. Try a shorter phrase or retry.')),240000);
      this.pending = {id,resolve: value => resolve(value as T),reject,progress,timer};
      this.worker!.postMessage({...payload,id});
    });
  }
  get busy() { return !!this.pending; }
  cancel() { this.fail(new DOMException('Cancelled','AbortError')); }
  private fail(error: Error) {
    this.worker?.terminate(); this.worker = undefined;
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = undefined; }
  }
}
