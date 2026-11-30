// Dashboard Trilogia — Service Worker v22
// HTML:           sempre rede (no-store)
// JS/CSS com ?v=: Cache First — URL versionada, muda só no ?v=
// JS/CSS locais:  Network First → garante versão atual; fallback cache se offline
// Fontes/CDN:     Cache First (raramente mudam)
// Push:           exibe notificação + abre dashboard ao clicar
// v21: corrige crash no fetch de navegação (mode:'navigate' inválido no
// construtor de Request) e protege clone() do Response com try/catch.
// v22 (achado 31/08/2026, Flávia): a regra "?v= é imutável, Cache First" só é
// segura se TODA página que importa um arquivo compartilhado usar o MESMO
// ?v=. Nesse deploy, páginas PJ diferentes referenciavam api.js com ?v=
// diferentes (v=54, v=55, v=57, v=58, v=59) — cada uma virou uma entrada de
// cache separada, congelada no momento em que essa página específica foi
// visitada pela primeira vez. Como o servidor (GitHub Pages) ignora a query
// string e sempre serve o api.js atual, ?v= divergente não é garantia de
// nada aqui — só existe pra indicar "algo mudou", mas com números diferentes
// por página o SW não tinha como saber disso e manteve cada uma congelada
// pra sempre. Bump força o navegador a descartar TODAS as entradas antigas
// (ver 'activate' abaixo) e recomeçar do zero, sem depender de cada ?v=
// bater exatamente entre todas as páginas.
const CACHE_NAME = 'trilogia-v23';

const ASSETS_TO_CACHE = [
  '/manifest.json',
  '/icons/icon-192-v2.png',
  '/icons/icon-512-v2.png',
];

// ── Install ──────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(
        ASSETS_TO_CACHE.map((url) => cache.add(url).catch(() => {}))
      ))
      .then(() => self.skipWaiting())
  );
});

// ── Activate: remove caches antigas e força reload de todas as abas ─────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
      // Não força navigate — o controllerchange no index.html já recarrega a página
  );
});

// ── Push: recebe notificação do servidor ─────────────────────────────────────
self.addEventListener('push', (event) => {
  let data = { titulo: 'Dashboard Trilogia', corpo: '', url: '/index.html', tag: 'geral' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (e) {
    if (event.data) data.corpo = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(data.titulo, {
      body:    data.corpo,
      icon:    '/icons/icon-192-v2.png',
      // Ícone da barra de status: só o símbolo em branco com fundo transparente.
      // O Android pinta o badge numa cor só; com o ícone cheio aparecia um quadrado branco.
      badge:   '/icons/badge-96.png',
      tag:     data.tag,
      data:    { url: data.url },
      vibrate: [200, 100, 200],
    })
  );
});

// ── NotificationClick: abre ou foca o dashboard ──────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/index.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        // Se já tiver uma aba aberta do dashboard, foca ela
        const dashClient = clients.find(c => c.url.includes(self.location.origin));
        if (dashClient) {
          dashClient.focus();
          dashClient.navigate(targetUrl);
        } else {
          self.clients.openWindow(targetUrl);
        }
      })
  );
});

// ── Fetch ────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET') return;

  // ❶ HTML: SEMPRE vai à rede com cache: 'no-store'
  if (
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname === ''
  ) {
    event.respondWith(
      // mode: 'navigate' não pode ser passado ao construtor de Request — é reservado
      // para a navegação de topo do próprio navegador. Omitir deixa o mode default
      // ('cors'/'same-origin'), que funciona igual para buscar o HTML.
      fetch(new Request(event.request.url, {
        method: 'GET',
        headers: event.request.headers,
        cache: 'no-store',
        credentials: event.request.credentials,
        redirect: event.request.redirect,
      })).catch(() => caches.match(event.request))
    );
    return;
  }

  // ❷ Firebase / APIs: sempre network
  if (
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('firebase.googleapis.com') ||
    url.hostname.includes('cloudfunctions.net') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('firestore.googleapis.com')
  ) {
    return;
  }

  // ❸ Fontes e CDNs externos: Cache First
  if (
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('gstatic.com')
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200) {
            // clone() pode falhar em alguns casos de corrida no body do Response;
            // isola num try/catch pra não derrubar a resposta real servida abaixo.
            try {
              const toCache = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, toCache));
            } catch (e) { /* ignora — resposta original ainda é servida */ }
          }
          return res;
        }).catch(() => new Response('', { status: 503 }));
      })
    );
    return;
  }

  // ❹a JS/CSS locais com ?v= versionado: Cache First — URL imutável enquanto ?v= não muda
  if (
    url.hostname === self.location.hostname &&
    (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) &&
    url.search.includes('v=')
  ) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200) {
            // clone() pode falhar em alguns casos de corrida no body do Response;
            // isola num try/catch pra não derrubar a resposta real servida abaixo.
            try {
              const toCache = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, toCache));
            } catch (e) { /* ignora — resposta original ainda é servida */ }
          }
          return res;
        }).catch(() => new Response('', { status: 503 }));
      })
    );
    return;
  }

  // ❹b JS e CSS locais sem versão: Network First
  if (
    url.hostname === self.location.hostname &&
    (url.pathname.endsWith('.js') || url.pathname.endsWith('.css'))
  ) {
    event.respondWith(
      fetch(new Request(event.request.url, { cache: 'no-store' }))
        .then((res) => {
          if (res && res.status === 200) {
            // clone() pode falhar em alguns casos de corrida no body do Response;
            // isola num try/catch pra não derrubar a resposta real servida abaixo.
            try {
              const toCache = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, toCache));
            } catch (e) { /* ignora — resposta original ainda é servida */ }
          }
          return res;
        })
        .catch(() => caches.match(event.request)
          .then(cached => cached || new Response('', { status: 503 }))
        )
    );
    return;
  }

  // ❺ Imagens, manifest e demais assets: Cache First
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.status === 200) {
          try {
            const toCache = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, toCache));
          } catch (e) { /* ignora — resposta original ainda é servida */ }
        }
        return res;
      }).catch(() => new Response('', { status: 503 }));
    })
  );
});
