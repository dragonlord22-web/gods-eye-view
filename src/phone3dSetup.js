const STORAGE_KEY = 'gev:cesium-ion-token';

export function storedCesiumToken() {
  try {
    return String(window.localStorage.getItem(STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

/**
 * Phone-copy 3D setup.
 *
 * Photorealistic Google 3D Tiles are not keyless: Cesium ion's free
 * Community plan can serve them, but only with the account holder's access
 * token. The upstream POWER UP panel writes keys through a loopback-only
 * dev server, which a public Vercel deployment deliberately does not expose.
 * This small surface lets the phone owner paste a read-only Cesium token
 * into this browser only. It is never sent to the app's API; Cesium/Google
 * tile requests use it directly, as browser tokens are designed to do.
 */
export function installPhone3dSetup({ configuredToken = '' } = {}) {
  if (String(configuredToken || '').trim()) return;
  if (document.getElementById('gev-phone-3d-setup')) return;

  const savedToken = storedCesiumToken();
  const button = document.createElement('button');
  button.id = 'gev-phone-3d-setup';
  button.type = 'button';
  button.textContent = savedToken ? '3D TOKEN SAVED' : '3D SETUP';
  button.title = savedToken
    ? 'Change or remove the Cesium ion token saved on this phone'
    : 'Add a free Cesium ion token to enable photorealistic 3D';
  button.style.cssText = [
    'position:fixed',
    'right:1.5rem',
    'bottom:3.4rem',
    'z-index:150',
    'padding:.5rem .7rem',
    'color:rgba(225,244,248,.95)',
    'font:600 .62rem/1 ui-monospace,SFMono-Regular,Menlo,monospace',
    'letter-spacing:.09rem',
    'background:linear-gradient(145deg,rgba(10,27,37,.94),rgba(7,13,22,.92))',
    'border:1px solid rgba(54,220,255,.45)',
    'border-radius:.42rem',
    'box-shadow:0 .4rem 1.6rem rgba(0,0,0,.5)',
    'cursor:pointer',
  ].join(';');

  const dialog = document.createElement('dialog');
  dialog.id = 'gev-phone-3d-dialog';
  dialog.style.cssText = [
    'width:min(34rem,calc(100vw - 2rem))',
    'max-height:calc(100dvh - 2rem)',
    'overflow:auto',
    'padding:1.15rem',
    'color:#e8f6f8',
    'background:linear-gradient(145deg,rgba(10,27,37,.98),rgba(7,13,22,.97))',
    'border:1px solid rgba(54,220,255,.45)',
    'border-radius:.65rem',
    'box-shadow:0 1.4rem 4.5rem rgba(0,0,0,.72)',
    'font:400 .95rem/1.5 Inter,system-ui,sans-serif',
  ].join(';');
  dialog.innerHTML = `
    <form method="dialog" style="margin:0">
      <div style="display:flex;justify-content:space-between;gap:1rem;align-items:start">
        <div>
          <div style="font:600 .65rem/1 ui-monospace,monospace;letter-spacing:.12rem;color:#55dff5">PHOTOREALISTIC 3D</div>
          <h2 style="margin:.45rem 0 .5rem;font-size:1.35rem;line-height:1.15">Turn on Google 3D</h2>
        </div>
        <button value="cancel" aria-label="Close" style="border:0;background:transparent;color:#e8f6f8;font-size:1.4rem;cursor:pointer">×</button>
      </div>
      <p style="margin:.5rem 0">The flat satellite globe is keyless. Real 3D buildings need a free Cesium ion Community token — Cesium includes 1,000 Google Photorealistic 3D Tiles root sessions a month for personal use.</p>
      <ol style="margin:.75rem 0;padding-left:1.25rem">
        <li>Create/sign in to a free Cesium ion account.</li>
        <li>In <strong>Asset Depot</strong>, add <strong>Google Photorealistic 3D Tiles</strong> to My Assets.</li>
        <li>In <strong>Access Tokens</strong>, create a read-only token. If Cesium offers URL restrictions, allow only <strong>${window.location.hostname}</strong>.</li>
        <li>Paste that token below. It stays in this phone browser; do not send it in chat.</li>
      </ol>
      <p style="margin:.75rem 0"><a href="https://ion.cesium.com/" target="_blank" rel="noopener noreferrer" style="color:#55dff5">Open Cesium ion</a></p>
      <label style="display:block;font-weight:600;margin:.8rem 0 .35rem" for="gev-cesium-token">Cesium ion access token</label>
      <input id="gev-cesium-token" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Paste token here" style="box-sizing:border-box;width:100%;padding:.75rem;color:#e8f6f8;background:rgba(0,0,0,.35);border:1px solid rgba(54,220,255,.4);border-radius:.45rem">
      <p id="gev-cesium-token-error" role="alert" style="display:none;color:#ff8f8f;margin:.5rem 0 0"></p>
      <div style="display:flex;flex-wrap:wrap;gap:.6rem;margin-top:1rem">
        <button id="gev-cesium-token-save" type="button" style="padding:.7rem 1rem;border:0;border-radius:.45rem;background:#22c7e8;color:#03141b;font-weight:700;cursor:pointer">Save token &amp; reload</button>
        ${savedToken ? '<button id="gev-cesium-token-remove" type="button" style="padding:.7rem 1rem;border:1px solid rgba(255,143,143,.55);border-radius:.45rem;background:transparent;color:#ffb1b1;font-weight:700;cursor:pointer">Remove saved token</button>' : ''}
      </div>
    </form>`;

  button.addEventListener('click', () => {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });

  dialog
    .querySelector('#gev-cesium-token-save')
    .addEventListener('click', () => {
      const input = dialog.querySelector('#gev-cesium-token');
      const error = dialog.querySelector('#gev-cesium-token-error');
      const token = String(input.value || '').trim();
      if (token.length < 50 || /\s/.test(token)) {
        error.textContent =
          'That does not look like a complete Cesium ion token. Copy the whole token and try again.';
        error.style.display = 'block';
        return;
      }
      try {
        window.localStorage.setItem(STORAGE_KEY, token);
      } catch {
        error.textContent =
          'This browser would not save the token. Allow site storage and try again.';
        error.style.display = 'block';
        return;
      }
      window.location.reload();
    });

  dialog
    .querySelector('#gev-cesium-token-remove')
    ?.addEventListener('click', () => {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Reload either way; a token that could not be removed will be
        // reported by the button label on the next load.
      }
      window.location.reload();
    });

  document.body.append(button, dialog);
}
