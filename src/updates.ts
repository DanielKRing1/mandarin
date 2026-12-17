/** Models: version identifies one immutable, complete app release. */
export interface ReleaseStatus { selected: string | null; pending: string | null; complete: boolean }
export interface AssetStore {
  status(): Promise<ReleaseStatus>;
  latest(): Promise<string>;
  install(version: string, progress: (message: string) => void): Promise<void>;
  select(version: string, onlyIfUnselected?: boolean): Promise<void>;
}

/** Service: no browser dependencies; failed download/save/select never restarts. */
export class UpdateService {
  private busy = false;
  constructor(private assets: AssetStore, readonly runningVersion: string) {}

  async initialize(progress: (message: string) => void): Promise<void> {
    if (this.busy) throw Error('An update is already in progress.');
    this.busy = true;
    try {
      const status = await this.assets.status();
      if (!status.selected) {
        await this.assets.install(this.runningVersion, progress);
        await this.assets.select(this.runningVersion, true);
        progress('Ready to open offline. Voice and translation need their first download.');
      } else {
        progress(status.complete ? 'App saved for offline use.' : 'Offline files are incomplete. Check for updates to repair them.');
      }
    } finally { this.busy = false; }
  }

  /** Select only a completely saved release; open tabs keep their current code. */
  async stageUpdate(progress: (message: string) => void): Promise<'current' | 'staged'> {
    if (this.busy) throw Error('An update is already in progress.');
    this.busy = true;
    try {
      const latest = await this.assets.latest();
      if (latest === this.runningVersion) return 'current';
      const status = await this.assets.status();
      if (status.selected !== latest || !status.complete) {
        await this.assets.install(latest, progress);
        // A newer deployment could arrive while files are downloading.
        if (await this.assets.latest() !== latest) return 'current';
        await this.assets.select(latest);
      }
      return 'staged';
    } finally { this.busy = false; }
  }

  async update(save: () => Promise<void>, restart: () => void, progress: (message: string) => void): Promise<void> {
    if (this.busy) throw Error('An update is already in progress.');
    this.busy = true;
    try {
      progress('Checking for updates…');
      const latest = await this.assets.latest();
      const status = await this.assets.status();
      if (latest === this.runningVersion && status.selected === latest && status.complete) {
        progress('Already up to date.');
        return;
      }
      await this.assets.install(latest, progress);
      progress('Saving your place…');
      await save();
      await this.assets.select(latest);
      progress('Update ready. Restarting…');
      restart();
    } finally { this.busy = false; }
  }
}
