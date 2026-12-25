/**
 * Utils.saveFile, dataUrlBlob, publicOrigin and here. Pinned here: a file
 * is a download in a browser and goes to the phone's own way of saving in
 * the phone app, a link made for other people opens for them, wherever it
 * was made, and the apps don't call themselves a browser.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); delete window.NiceDesktop; vi.useRealTimers(); });

describe('Utils.saveFile', () => {
  it('downloads the file under its name, and lets go of it later', async () => {
    vi.useFakeTimers();
    const made = vi.fn(() => 'blob:x'), gone = vi.fn();
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: made, revokeObjectURL: gone }));
    const clicked = [], click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicked.push([this.download, this.href, this.isConnected]); });
    const blob = new Blob(['x']);
    await expect(Utils.saveFile('a.txt', blob)).resolves.toBe(true);
    click.mockRestore();
    expect(made).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([['a.txt', 'blob:x', true]]);
    expect(document.querySelector('a[download]')).toBeNull();
    // Not at once: Safari reads the file after the click.
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60000);
    expect(gone).toHaveBeenCalledWith('blob:x');
  });

  it('leaves it to the phone in the phone app', async () => {
    const save = vi.fn(async () => false), blob = new Blob(['x']);
    vi.stubGlobal('NativeApp', { isApp: () => true, save });
    await expect(Utils.saveFile('a.txt', blob)).resolves.toBe(false);
    expect(save).toHaveBeenCalledWith('a.txt', blob);
  });
});

describe('Utils.dataUrlBlob', () => {
  it('is the file a data: address holds, byte for byte', async () => {
    const b = Utils.dataUrlBlob('data:image/png;base64,' + btoa('\u0089PNG\u0000\u00ff'));
    expect(b.type).toBe('image/png');
    const got = await new Promise((r) => { const f = new FileReader(); f.onload = () => r([...new Uint8Array(f.result)]); f.readAsArrayBuffer(b); });
    expect(got).toEqual([0x89, 0x50, 0x4e, 0x47, 0, 255]);
  });
});

describe('Utils.publicOrigin', () => {
  it('is this site in a browser, and laforgeos.com from the desktop and phone apps', () => {
    const says = () => [Utils.publicOrigin(), Utils.here()];
    expect(says()).toEqual([location.origin, 'browser']);
    window.NiceDesktop = { isDesktop: true };
    expect(says()).toEqual(['https://laforgeos.com', 'app']);
    delete window.NiceDesktop;
    vi.stubGlobal('NativeApp', { isApp: () => true });
    expect(says()).toEqual(['https://laforgeos.com', 'app']);
  });
});
