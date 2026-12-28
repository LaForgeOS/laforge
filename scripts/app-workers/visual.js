// Only in the audit frame. Render both sizes from the SAME app state.
// The parent owns the sandbox's dimensions. A private reply port lets it
// acknowledge the resize without satisfying the pending app action.
async function inspectView(root, includeImages) {
  const visual = { issues: [] };
  const accessibility = new Set();
  async function resize(size) {
    const channel = new MessageChannel();
    try {
      await new Promise(resolve => {
        channel.port1.onmessage = resolve;
        control.postMessage({ viewport: size }, [channel.port2]);
      });
    } finally { channel.port1.close(); }
  }
  async function inspectAt(size, width, height) {
    if (innerWidth !== width || innerHeight !== height) throw new Error('Viewport unavailable.');
    const label = size + ' ' + width + '×' + height;
    const canvas = await captureAppPixels(root);
    try {
      if (canvas.width !== width || canvas.height !== height) throw new Error('Screenshot size mismatch.');
      for (const issue of inspectAppPixels(root, canvas).slice(0, 6))
        visual.issues.push(label + ' · ' + issue);
      if (includeImages) {
        const png = canvas.toDataURL('image/png');
        if (!png.startsWith('data:image/png;base64,')) throw new Error('Screenshot unavailable.');
        visual[size] = png;
      }
    } finally { canvas.width = canvas.height = 0; }
    for (const issue of await inspectAccessibility(root)) {
      if (size === 'desktop' || !accessibility.has(issue))
        accessibility.add(size === 'desktop' ? issue : issue + ' (mobile)');
    }
    // A CSS breakpoint can remove an action that passed the desktop
    // interaction test. Equivalent responsive controls may replace it.
    return new Set(routes().map(route => route.action));
  }

  const desktop = await inspectAt('desktop', 1280, 800);
  await resize('mobile');
  const mobile = await inspectAt('mobile', 390, 844);
  await resize('desktop');
  if ([...desktop].some(action => !mobile.has(action)))
    visual.issues.push('mobile 390×844 · A desktop action is hidden. Keep every action available at narrow widths.');
  return { visual, accessibility: [...accessibility] };
}
