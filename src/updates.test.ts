import { describe, expect, it, vi } from 'vitest';
import { UpdateService, type AssetStore } from './updates';

function setup() {
  let selected = 'old';
  const assets = {
    status: vi.fn(async () => ({ selected, pending: null, complete: true })),
    latest: vi.fn(async () => 'new'),
    install: vi.fn<AssetStore['install']>(async () => {}),
    select: vi.fn<AssetStore['select']>(async version => { selected = version; }),
  } satisfies AssetStore;
  return { assets, updates: new UpdateService(assets, 'old') };
}
const progress = () => {};

describe('automatic offline release updates', () => {
  it('does not install or inspect cached assets for the unchanged running release', async () => {
    const { assets, updates } = setup();
    assets.latest.mockResolvedValue('old');
    await expect(updates.stageUpdate(progress)).resolves.toBe('current');
    expect(assets.status).not.toHaveBeenCalled();
    expect(assets.install).not.toHaveBeenCalled();
    expect(assets.select).not.toHaveBeenCalled();
  });
  it('installs then selects for the next navigation; another check skips the saved release', async () => {
    const { assets, updates } = setup();
    await expect(updates.stageUpdate(progress)).resolves.toBe('staged');
    expect(assets.install).toHaveBeenCalledWith('new', progress);
    expect(assets.install.mock.invocationCallOrder[0]).toBeLessThan(assets.select.mock.invocationCallOrder[0]!);
    await expect(updates.stageUpdate(progress)).resolves.toBe('staged');
    expect(assets.install).toHaveBeenCalledTimes(1);
    expect(assets.select).toHaveBeenCalledTimes(1);
  });
  it('retains the old version on install failure and allows another attempt', async () => {
    const { assets, updates } = setup();
    assets.install.mockRejectedValueOnce(Error('offline'));
    await expect(updates.stageUpdate(progress)).rejects.toThrow('offline');
    expect(assets.select).not.toHaveBeenCalled();
    await expect(updates.stageUpdate(progress)).resolves.toBe('staged');
  });
  it('does not select a deployment that was superseded while downloading', async () => {
    const { assets, updates } = setup();
    assets.latest.mockResolvedValueOnce('new').mockResolvedValueOnce('newer');
    await expect(updates.stageUpdate(progress)).resolves.toBe('current');
    expect(assets.select).not.toHaveBeenCalled();
  });
});
