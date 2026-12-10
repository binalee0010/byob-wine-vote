// Start the first API read while the app script downloads; api() takes it once, and only for this exact URL.
(() => {
  try {
    const vote = location.pathname.match(/^\/v\/([^/]+)\/?$/);
    if (location.pathname.startsWith('/v/') && !vote) return;
    // A password-reset link does not read the session first.
    if (/(?:^|[?&#])reset=/.test(location.search + location.hash)) return;
    const url = vote ? '/v/' + vote[1] + '/api/bootstrap' : '/api/members/session';
    const controller = new AbortController();
    const response = fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    response.catch(() => {});
    window.__byobPrefetch = { url, response, at: Date.now(), abort: () => controller.abort() };
  } catch (error) { /* The app loads its data itself. */ }
})();
(() => {
  const retryLink = document.getElementById('startup-retry');
  const message = document.getElementById('startup-message');
  const actions = document.getElementById('startup-actions');
  if (!retryLink || !message || !actions) return;
  const marker = '__startup_retry';
  const url = new URL(location.href);
  let failedOnce = false;
  const title = /^\/admin(?:\/p\/[^/]+)?\/?$/.test(url.pathname) ? '투표 관리' : '와인 인기투표';
  document.title = title;
  const heading = document.getElementById('startup-title');
  if (heading) heading.textContent = title;
  function cleanup() {
    clearTimeout(timer);
    window.removeEventListener('error', scriptError, true);
    window.removeEventListener('vite:preloadError', failed);
    window.removeEventListener('byob:mounted', mounted);
    retryLink.removeEventListener('click', manualRetry);
  }
  function retry() {
    cleanup();
    const current = new URL(location.href);
    current.searchParams.set(marker, Date.now().toString());
    location.replace(current.href);
  }
  function failed(event) {
    if (failedOnce) return;
    failedOnce = true;
    clearTimeout(timer);
    if (event && event.type === 'vite:preloadError') event.preventDefault();
    if (!url.searchParams.has(marker)) {
      message.textContent = '최신 화면을 다시 불러오고 있어요…';
      retry();
    } else {
      message.textContent = '화면을 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.';
      actions.hidden = false;
    }
  }
  function scriptError(event) {
    const target = event.target;
    if (target && target.tagName === 'SCRIPT' && target.type === 'module') failed();
  }
  function manualRetry(event) {
    event.preventDefault();
    retry();
  }
  function mounted() {
    cleanup();
    if (url.searchParams.has(marker)) {
      const current = new URL(location.href);
      current.searchParams.delete(marker);
      history.replaceState(history.state, '', current.href);
    }
  }
  const timer = setTimeout(() => {
    message.textContent = '화면을 불러오는 데 시간이 걸리고 있습니다. 잠시 기다리거나 다시 시도해 주세요.';
    actions.hidden = false;
  }, 10000);
  retryLink.addEventListener('click', manualRetry);
  window.addEventListener('error', scriptError, true);
  window.addEventListener('vite:preloadError', failed);
  window.addEventListener('byob:mounted', mounted, { once: true });
})();
