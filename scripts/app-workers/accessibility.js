// Included only in the verification frame. The DOM comes from cleanView;
// neither the generated app nor an npm module can see or supply this report.
// Compare adjacent keyboard stops inside the same layout. Only diagnose
// concrete reversals, not line wraps, columns, or a right-to-left row.
function checkOrder(root, stops, note) {
  const groups = new Map();
  for (const stop of stops) {
    for (let child = stop; child !== root; child = parentOf.call(child)) {
      const parent = parentOf.call(child);
      if (!groups.has(parent)) groups.set(parent, new Set());
      groups.get(parent).add(child);
    }
  }
  for (const [parent, children] of groups) {
    if (children.size < 2) continue;
    const layout = getComputedStyle(parent);
    if (!/flex|grid/.test(layout.display) || layout.writingMode !== 'horizontal-tb') continue;
    const rtl = layout.direction === 'rtl';
    let last;
    for (const child of children) {
      const rect = child.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (last) {
        const sameRow = Math.min(rect.bottom, last.bottom) > Math.max(rect.top, last.top);
        const reversed = rtl ? rect.left >= last.right : rect.right <= last.left;
        if ((sameRow && reversed) || (rect.bottom <= last.top && !layout.flexDirection.startsWith('column'))) {
          note('Focus order in ' + parent.localName + ' disagrees with the visual layout. Keep fields and buttons in reading order. Remove CSS order, reverse directions or reordered grid placement.');
          break;
        }
        if (rect.bottom <= last.top && rect.left < last.right && rect.right > last.left) {
          note('Focus order in ' + parent.localName + ' runs against the vertical layout. Remove column-reverse or CSS order and use the natural field and button sequence.');
          break;
        }
      }
      last = rect;
    }
  }
}

// The off-screen audit must never take keyboard focus from the composer.
// Mirror focus selectors at the same specificity and cascade position,
// then restore the sheets before running axe. No generated scripts run.
function checkFocusStyles(root, stops, note) {
  if (!stops.length) return;
  const marker = 'data-laforge-focus';
  const within = marker + '-within';
  const ancestors = new Set();
  const changes = [];
  function mirror(rules) {
    for (const rule of rules) {
      if (rule.selectorText) {
        const saved = rule.selectorText;
        const probe = saved.replace(/:focus(-within|-visible)?(?![\w-])/gi,
          (_, suffix) => '[' + (suffix === '-within' ? within : marker) + ']');
        if (probe !== saved) {
          changes.push([rule, saved]);
          rule.selectorText = probe;
        }
      }
      if (rule.cssRules) mirror(rule.cssRules);
    }
  }
  function indicator(el) {
    const css = getComputedStyle(el);
    const ring = !['none', 'hidden'].includes(css.outlineStyle) && parseFloat(css.outlineWidth) > 0 &&
      !/transparent|, 0\)$/.test(css.outlineColor);
    return JSON.stringify([ring && css.outline, css.boxShadow, css.backgroundColor, css.border, css.color, css.textDecoration]);
  }
  const before = stops.map(indicator);
  try {
    for (const style of root.getRootNode().querySelectorAll('style')) mirror(style.sheet.cssRules);
    for (const el of stops) {
      el.setAttribute(marker, '');
      for (let node = el; node && !ancestors.has(node); node = parentOf.call(node)) {
        ancestors.add(node);
        node.setAttribute(within, '');
      }
    }
    const memo = new WeakMap();
    for (const [i, el] of stops.entries()) {
      if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible' || transparent(el, memo))
        note('Keyboard focus becomes invisible on ' + el.localName + '. Keep the focused control visible.');
      else if (before[i] === indicator(el))
        note('Keyboard focus has no visible indicator on ' + el.localName + '. Remove outline suppression or provide a contrasting :focus-visible outline in style.css.');
    }
  } finally {
    for (const el of stops) el.removeAttribute(marker);
    for (const el of ancestors) el.removeAttribute(within);
    for (const [rule, saved] of changes) rule.selectorText = saved;
  }
}

function checkNavigation(root, note) {
  const stops = [];
  const forms = new Set();
  const live = '[aria-live="polite" i],[aria-live="assertive" i],[role="status" i],[role="alert" i],[role="log" i]';
  const widgets = new Set('button link checkbox radio switch slider spinbutton textbox combobox menuitem tab treeitem'.split(' '));
  for (const el of root.querySelectorAll('input,button,select,textarea,summary,[role]')) {
    if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible' || el.matches(':disabled')) continue;
    const role = el.getAttribute('role')?.trim().toLowerCase().split(/\s+/)[0];
    if (!el.matches('input,button,select,textarea,summary')) {
      if (widgets.has(role))
        note('Keyboard users cannot operate ' + el.localName + ' with role=' + role + '. Use a native button or form field with the same action and name.');
      continue;
    }
    const target = el.localName + (el.name ? ' "' + el.name + '"' : '');
    // The entire form is rebuilt after an action. Making its controls
    // live competes with the runner's focused control and confirmation.
    const region = el.closest(live);
    if (region && region.getAttribute('aria-live')?.toLowerCase() !== 'off')
      note('Screen reader announcements: remove live region attributes or status/alert roles around interactive controls. Keep forms outside live regions. The host already announces completed actions.');
    if (el.form && el.localName === 'input' && ['text','search','number'].includes(el.type))
      forms.add(el.form);
    if (el.closest('[aria-hidden="true" i]') || role === 'presentation' || role === 'none')
      note('Screen reader access to ' + target + ' is suppressed. Remove aria-hidden and presentation roles from controls and their containers.');
    if (el.tabIndex < 0)
      note('Keyboard navigation cannot reach ' + target + '. Use a native control in the Tab sequence.');
    else stops.push(el);
  }
  for (const form of forms) {
    const button = defaultSubmit(form);
    if (!button || !(button.hasAttribute('data-action') || form.hasAttribute('data-action')))
      note('Keyboard Enter cannot submit this form. Supply an enabled native button type="submit" for its primary data-action.');
  }
  checkOrder(root, stops, note);
  checkFocusStyles(root, stops, note);
}

async function inspectAccessibility(root) {
  const rules = [
    'label', 'label-title-only', 'label-content-name-mismatch', 'select-name',
    'button-name', 'input-button-name', 'summary-name', 'nested-interactive',
    'aria-allowed-attr', 'aria-allowed-role', 'aria-hidden-focus', 'aria-input-field-name',
    'aria-required-attr', 'aria-required-children', 'aria-required-parent', 'aria-roles',
    'aria-valid-attr', 'aria-valid-attr-value', 'aria-prohibited-attr',
    'color-contrast', 'empty-heading', 'list', 'listitem',
    'aria-command-name', 'aria-dialog-name', 'aria-toggle-field-name', 'aria-meter-name',
    'aria-progressbar-name', 'aria-treeitem-name', 'aria-text', 'role-img-alt',
    'presentation-role-conflict', 'focus-order-semantics', 'heading-order',
    'empty-table-header', 'definition-list', 'dlitem', 'duplicate-id-aria',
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
  checkNavigation(root, note);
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
