(() => {
  'use strict';

  // Install + update prompts. Both are dismissible, never steal focus, and
  // never interrupt a game: an update only activates when the player taps
  // Refresh (or on a later visit), instead of swapping assets mid-game.
  const INSTALL_DISMISSED_KEY = 'mahjong-pwa-install-dismissed-at';
  const INSTALL_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;
  const UPDATE_CHECK_MS = 60 * 60 * 1000;

  let deferredInstallPrompt = null;
  let banner = null;
  let updateRequested = false;
  let reloading = false;

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  // Ask the browser to keep saved games/stats instead of evicting them under
  // storage pressure. Only on a strong engagement signal (installed app), so
  // casual visitors never see a permission prompt (Firefox) for a game they
  // have not committed to. Denial/unsupported is a silent no-op.
  async function requestPersistentStorage() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return;
      if (navigator.storage.persisted && await navigator.storage.persisted()) return;
      await navigator.storage.persist();
    } catch (error) {}
  }
  if (isStandalone()) requestPersistentStorage();

  // Relaunching the installed app (icon or shortcut) focuses this window
  // instead of opening a duplicate that could diverge on saved state
  // (manifest launch_handler: focus-existing). The launch URL arrives here:
  // honour only a known style deep link (an app shortcut) by switching the
  // hash, which style-selector.js already routes; a plain relaunch has no
  // style hash and must leave the game in progress exactly as it is.
  const LAUNCH_STYLES = ['american', 'solitaire', 'riichi', 'hong-kong',
    'chinese-classical', 'taiwanese', 'sichuan', 'singapore'];
  if ('launchQueue' in window && window.launchQueue.setConsumer) {
    window.launchQueue.setConsumer(params => {
      try {
        if (!params || !params.targetURL) return;
        const target = new URL(params.targetURL);
        if (target.origin !== window.location.origin) return;
        const match = target.hash.match(/^#\/([a-z-]+)\/?$/);
        if (!match || !LAUNCH_STYLES.includes(match[1])) return;
        const routed = `#/${match[1]}`;
        if (window.location.hash !== routed) window.location.hash = routed;
      } catch (error) {}
    });
  }

  function installDismissedRecently() {
    try {
      const dismissedAt = Number(localStorage.getItem(INSTALL_DISMISSED_KEY));
      return Number.isFinite(dismissedAt) && dismissedAt > 0 &&
        Date.now() - dismissedAt < INSTALL_DISMISS_MS;
    } catch (error) {
      return false;
    }
  }

  function rememberInstallDismissal() {
    try { localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now())); } catch (error) {}
  }

  function hideBanner() {
    if (banner) banner.hidden = true;
  }

  function showBanner(message, actionLabel, onAction, onDismiss) {
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'pwa-prompt';
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      const text = document.createElement('span');
      text.className = 'pwa-prompt-text';
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'pwa-prompt-action';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'pwa-prompt-dismiss';
      dismiss.setAttribute('aria-label', 'Dismiss');
      dismiss.textContent = '×';
      banner.append(text, action, dismiss);
      document.body.appendChild(banner);
    }
    banner.querySelector('.pwa-prompt-text').textContent = message;
    const actionButton = banner.querySelector('.pwa-prompt-action');
    actionButton.textContent = actionLabel;
    actionButton.onclick = onAction;
    banner.querySelector('.pwa-prompt-dismiss').onclick = () => {
      hideBanner();
      if (onDismiss) onDismiss();
    };
    banner.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (isStandalone() || installDismissedRecently()) return;
    showBanner(
      'Install Mahjong to play offline and resume right where you left off.',
      'Install',
      async () => {
        hideBanner();
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        if (!promptEvent) return;
        try {
          await promptEvent.prompt();
          const choice = await promptEvent.userChoice;
          if (choice && choice.outcome !== 'accepted') rememberInstallDismissal();
        } catch (error) {
          rememberInstallDismissal();
        }
      },
      rememberInstallDismissal
    );
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    requestPersistentStorage();
    try { localStorage.removeItem(INSTALL_DISMISSED_KEY); } catch (error) {}
    hideBanner();
  });

  if (!('serviceWorker' in navigator)) return;

  function showUpdatePrompt(worker) {
    showBanner(
      'A new version of Mahjong is ready. Refresh when you reach a good stopping point — your saved game is kept.',
      'Refresh',
      () => {
        updateRequested = true;
        hideBanner();
        worker.postMessage({ type: 'SKIP_WAITING' });
      },
      null
    );
  }

  // Reload only after the player asked for the update. The first install
  // also fires controllerchange (clients.claim) and must not reload.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested || reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', {
      scope: './',
      updateViaCache: 'none'
    }).then(registration => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdatePrompt(registration.waiting);
      }
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdatePrompt(installing);
          }
        });
      });
      let lastUpdateCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - lastUpdateCheck < UPDATE_CHECK_MS) return;
        lastUpdateCheck = Date.now();
        registration.update().catch(() => {});
      });
    }).catch(() => {});
  });
})();
