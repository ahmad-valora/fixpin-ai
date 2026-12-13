(() => {
  if (matchMedia('(display-mode: standalone)').matches) return;
  if (!document.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = 'manifest.json';
    document.head.appendChild(link);
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Install App';
  btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;padding:14px 20px;border:0;border-radius:10px;background:#15803d;color:#fff;font:600 16px sans-serif;max-width:80vw;cursor:pointer';
  document.body.appendChild(btn);

  let prompt = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; btn.textContent = 'Install App'; });
  btn.addEventListener('click', async () => {
    if (!prompt) {
      btn.textContent = 'Chrome menu (⋮) kholein aur "Install" chunein';
      return;
    }
    prompt.prompt();
    await prompt.userChoice;
    prompt = null;
  });
  addEventListener('appinstalled', () => btn.remove());
})();
