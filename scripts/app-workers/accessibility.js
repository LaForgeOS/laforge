// Included only in the verification frame. The DOM comes from cleanView;
// neither the generated app nor an npm module can see or supply this report.
async function inspectAccessibility(root) {
  const rules = [
    'label', 'label-title-only', 'label-content-name-mismatch', 'select-name',
    'button-name', 'input-button-name', 'summary-name', 'nested-interactive',
    'aria-allowed-attr', 'aria-allowed-role', 'aria-hidden-focus', 'aria-input-field-name',
    'aria-required-attr', 'aria-required-children', 'aria-required-parent', 'aria-roles',
    'aria-valid-attr', 'aria-valid-attr-value', 'aria-prohibited-attr',
    'color-contrast', 'empty-heading', 'list', 'listitem',
  ];
  const findings = new Set();
  function note(message) {
    if (findings.size < 8) findings.add(message.replace(/\s+/g, ' ').trim().slice(0, 240));
  }
  const ids = new Map();
  for (const el of root.querySelectorAll('[id]')) {
    if (el.id) ids.set(el.id, (ids.get(el.id) || 0) + 1);
  }
  // Browser fallback names (especially placeholders) can mask an inert
  // label. A visible label must also activate the intended native control.
  for (const el of root.querySelectorAll('label,input,textarea,select,[aria-labelledby],[aria-describedby]')) {
    if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue;
    const tag = el.localName;
    const name = el.getAttribute('name') || el.getAttribute('id');
    const target = tag + (name ? ' "' + name.slice(0, 55) + '"' : '');
    if (tag === 'label') {
      if (!el.control || (el.htmlFor && ids.get(el.htmlFor) !== 1))
        note('Unconnected label. Wrap its control in the label or match for to a unique input, select or textarea id.');
    } else if (['input', 'textarea', 'select'].includes(tag) && !['hidden', 'submit'].includes(el.type)) {
      const labelled = Array.from(el.labels || []).some(label => label.textContent.trim());
      if (!labelled && !el.getAttribute('aria-label')?.trim() && !el.getAttribute('aria-labelledby')?.trim())
        note(target + ' needs a nonempty label. Use a wrapping label or matching for and id. A placeholder is insufficient.');
    }
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const value = el.getAttribute(attr);
      if (value !== null && value.trim().split(/\s+/).some(id => ids.get(id) !== 1))
        note(target + ' has a broken ' + attr + ' reference. Each id must identify exactly one element in the view.');
    }
  }
  const report = await axe.run(root, {
    runOnly: { type: 'rule', values: rules }, iframes: false,
    resultTypes: ['violations'], selectors: true,
  });
  // The model needs a location and remediation, never the whole DOM.
  for (const item of report.violations) {
    const node = item.nodes[0];
    const where = node.target.flat().join(' ').slice(0, 70);
    note(item.id + ' at ' + where + ': ' + item.help +
      (item.id === 'color-contrast' ? '. Use higher contrast text and background colors.' : '.'));
  }
  return [...findings];
}
