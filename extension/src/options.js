const DEFAULTS = globalThis.BETTERSHOP_DEFAULTS;
const $ = (id) => document.getElementById(id);

async function load() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $('enabled').checked = s.enabled;
  $('backendUrl').value = s.backendUrl;
  document.querySelector(`input[name="mode"][value="${s.mode}"]`).checked = true;
}

async function save() {
  const status = $('status');
  let backendUrl;
  try {
    const u = new URL($('backendUrl').value.trim());
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    backendUrl = u.origin;
  } catch {
    status.textContent = 'Enter a valid http or https URL.';
    return;
  }

  // Ask for access to a custom domain. *.vercel.app and localhost are already allowed.
  const origin = `${backendUrl}/*`;
  if (!(await chrome.permissions.contains({ origins: [origin] }))) {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      status.textContent = 'Access to the backend URL was not granted.';
      return;
    }
  }

  await chrome.storage.sync.set({
    enabled: $('enabled').checked,
    backendUrl,
    mode: document.querySelector('input[name="mode"]:checked').value,
  });
  status.textContent = 'Saved.';
  setTimeout(() => (status.textContent = ''), 2000);
}

async function clearCache() {
  const res = await chrome.runtime.sendMessage({ type: 'bettershop:clear-cache' });
  $('cacheStatus').textContent = res && res.ok ? ` Removed ${res.removed} saved verdicts.` : ' Could not clear the cache.';
}

$('save').addEventListener('click', save);
$('clearCache').addEventListener('click', clearCache);
load();
