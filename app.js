/* ==========================================================================
   PureTube - Core Application Logic
   ========================================================================== */

// Global Application State
const state = {
  activeInstance: 'https://api.piped.projectsegfau.lt',
  currentView: 'home',
  activeCategory: 'Default',
  currentVideo: null,
  currentChannel: null,
  history: [],
  subscriptions: {},
  playlists: {},
  watchLater: [],
  theme: 'default',
  searchQuery: '',
  volume: 50,
  muted: false,
  playing: true,
  theaterMode: false,
  shortsList: [],
  currentShortIndex: 0,
  localComments: {},
  activeCommentSort: 'top',
  lastCurrentTime: 0,
  bgPlaying: false,
  currentStreamsData: null,
  selectedSuggestionIndex: -1,
};

// Public CORS proxy URLs (used as fallback when direct fetch fails from file://)
const CORS_PROXIES = [
  url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
  url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  url => `https://thingproxy.freeboard.io/fetch/${url}`,
];

// Smart fetch: tries direct first, then CORS proxies on failure
async function apiFetch(url, options = {}) {
  const timeout = options.timeout || 8000;
  const sig = { signal: AbortSignal.timeout(timeout) };

  // 1. Try direct fetch
  try {
    const res = await fetch(url, { ...sig });
    if (res.ok) return res;
  } catch (_) {}

  // 2. Try each CORS proxy in order
  for (const proxyFn of CORS_PROXIES) {
    try {
      const res = await fetch(proxyFn(url), { signal: AbortSignal.timeout(timeout) });
      if (res.ok) return res;
    } catch (_) {}
  }

  throw new Error(`All fetch attempts failed for: ${url}`);
}

// Piped API Instances (CORS-enabled, work from file:// and web origins)
const FALLBACK_INSTANCES = [
  'https://api.piped.projectsegfau.lt',
  'https://piped.video/api',
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://piped-api.privacy.com.de',
  'https://watchapi.whatever.social',
  'https://api.piped.yt',
];

/* ==========================================================================
   Piped API - Video Normalizer
   Converts Piped stream/video objects to the internal format used by the app.
   ========================================================================== */
function normalizePipedVideo(v) {
  // Extract videoId from url like "/watch?v=xxx" or full youtube URL
  let videoId = v.videoId || '';
  if (!videoId && v.url) {
    const m = v.url.match(/[?&]v=([^&]+)/);
    if (m) videoId = m[1];
  }

  // Extract channelId from uploaderUrl like "/channel/UCxxx"
  let authorId = v.authorId || v.uploaderUrlId || '';
  if (!authorId && v.uploaderUrl) {
    const m = v.uploaderUrl.match(/\/channel\/([^/?]+)/);
    if (m) authorId = m[1];
  }

  const thumb = v.thumbnail || v.thumbnailUrl || '';
  return {
    videoId,
    title: v.title || 'Untitled',
    author: v.uploaderName || v.uploader || v.author || 'Unknown',
    authorId,
    authorUrl: v.uploaderUrl || '',
    authorThumbnails: v.uploaderAvatar ? [{ url: v.uploaderAvatar }] : (v.authorThumbnails || []),
    viewCount: v.views || v.viewCount || 0,
    viewCountText: v.views ? formatViews(v.views) : (v.viewCountText || ''),
    publishedText: v.uploadedDate || v.publishedText || '',
    lengthSeconds: v.duration || v.lengthSeconds || 0,
    liveNow: v.liveStream || v.liveNow || false,
    videoThumbnails: thumb ? [{ quality: 'high', url: thumb }] : (v.videoThumbnails || []),
    isShort: v.isShort || false,
    shortDescription: v.shortDescription || '',
    // preserve raw piped fields too
    ...v,
    // keep computed fields from above (don't let spread override)
    videoId, authorId,
  };
}

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
  loadLocalStorage();
  applyTheme(state.theme);
  setupEventHandlers();
  setupMiniPlayerControls();
  lucide.createIcons();
  
  // Detect iOS
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    document.body.classList.add('is-ios');
  }
  
  // Verify/Select working API instance
  initAPIInstance();
});

/* ==========================================================================
   Storage & State Management
   ========================================================================== */

function loadLocalStorage() {
  // Load API Instance (clear old Invidious instances, force Piped)
  const storedInstance = localStorage.getItem('puretube_instance');
  if (storedInstance && storedInstance.includes('piped')) {
    state.activeInstance = storedInstance;
  } else {
    // Reset to Piped if stored instance is an old Invidious URL
    localStorage.removeItem('puretube_instance');
  }
  
  // Load Theme
  const storedTheme = localStorage.getItem('puretube_theme');
  if (storedTheme) {
    state.theme = storedTheme;
  }
  
  // Load History
  const storedHistory = localStorage.getItem('puretube_history');
  state.history = storedHistory ? JSON.parse(storedHistory) : [];
  
  // Load Subscriptions
  const storedSubs = localStorage.getItem('puretube_subscriptions');
  state.subscriptions = storedSubs ? JSON.parse(storedSubs) : {};
  updateSubBadge();
  
  // Load Playlists
  const storedPlaylists = localStorage.getItem('puretube_playlists');
  state.playlists = storedPlaylists ? JSON.parse(storedPlaylists) : {};
  
  // Load Watch Later
  const storedWL = localStorage.getItem('puretube_watchlater');
  state.watchLater = storedWL ? JSON.parse(storedWL) : [];

  // Load Local Comments
  const storedLocalComments = localStorage.getItem('puretube_local_comments');
  state.localComments = storedLocalComments ? JSON.parse(storedLocalComments) : {};
  
  // Load Volume & Mute State
  const storedVolume = localStorage.getItem('puretube_volume');
  state.volume = storedVolume ? parseInt(storedVolume) : 50;
  
  const storedMuted = localStorage.getItem('puretube_muted');
  state.muted = storedMuted === 'true';

  const storedTheater = localStorage.getItem('puretube_theater');
  state.theaterMode = storedTheater === 'true';
}

function saveToStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function updateSubBadge() {
  const badge = document.getElementById('sub-badge');
  const bottomBadge = document.getElementById('bottom-sub-badge');
  const count = Object.keys(state.subscriptions).length;
  if (count > 0) {
    badge.textContent = count;
    badge.classList.remove('hidden');
    if (bottomBadge) {
      bottomBadge.textContent = count;
      bottomBadge.classList.remove('hidden');
    }
  } else {
    badge.classList.add('hidden');
    if (bottomBadge) {
      bottomBadge.classList.add('hidden');
    }
  }
  renderSidebarSubscriptions();
}

function renderSidebarSubscriptions() {
  const container = document.getElementById('sidebar-subs-list');
  const header = document.getElementById('sidebar-subs-header');
  const divider = document.getElementById('sidebar-subs-divider');
  if (!container) return;

  container.innerHTML = '';
  const channelIds = Object.keys(state.subscriptions);

  if (channelIds.length === 0) {
    if (header) header.style.display = 'none';
    if (divider) divider.style.display = 'none';
    return;
  }

  if (header) header.style.display = '';
  if (divider) divider.style.display = '';

  channelIds.forEach(id => {
    const sub = state.subscriptions[id];
    const item = document.createElement('a');
    item.href = '#';
    item.className = 'sidebar-sub-item nav-item';
    item.dataset.channelId = sub.channelId;

    let avatar = sub.avatarUrl || '';
    if (avatar.startsWith('/')) {
      avatar = state.activeInstance + avatar;
    }
    if (!avatar) {
      avatar = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
    }

    item.innerHTML = `
      <img src="${avatar}" alt="${escapeHTML(sub.channelName)}" style="width:24px; height:24px; border-radius:50%; object-fit:cover; flex-shrink:0;" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'24\' height=\'24\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%23888\' stroke-width=\'2\'%3E%3Ccircle cx=\'12\' cy=\'8\' r=\'4\'/%3E%3Cpath d=\'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2\'/%3E%3C/svg%3E';">
      <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1;">${escapeHTML(sub.channelName)}</span>
    `;

    item.addEventListener('click', (e) => {
      e.preventDefault();
      viewChannel(sub.channelId);
    });

    container.appendChild(item);
  });
}

/* ==========================================================================
   API Instance Control & Status
   ========================================================================== */

async function initAPIInstance() {
  updateInstanceUI('Connecting...', 'testing');
  
  // Test current active Piped instance first
  const isOk = await testInstanceConnection(state.activeInstance);
  if (isOk) {
    updateInstanceUI(new URL(state.activeInstance).hostname, 'online');
    loadHomeFeed();
    return;
  }
  
  showToast('Finding a working server...', 'info');

  const candidates = FALLBACK_INSTANCES.filter(url => url !== state.activeInstance);
  for (const fallback of candidates) {
    updateInstanceUI('Trying fallback...', 'testing');
    const ok = await testInstanceConnection(fallback);
    if (ok) {
      state.activeInstance = fallback;
      localStorage.setItem('puretube_instance', fallback);
      updateInstanceUI(new URL(fallback).hostname, 'online');
      showToast(`Connected to: ${new URL(fallback).hostname}`, 'success');
      loadHomeFeed();
      return;
    }
  }
  
  // All down
  updateInstanceUI('All Servers Offline', 'offline');
  showToast('All API servers are currently down. Try entering a custom server in Settings.', 'error');
  loadHomeFeed();
}

async function testInstanceConnection(url) {
  try {
    // Try using apiFetch to bypass CORS / network block issues
    const res = await apiFetch(`${url}/trending?region=US`, { timeout: 6000 });
    const data = await res.json();
    return Array.isArray(data);
  } catch (e) {
    return false;
  }
}

function updateInstanceUI(text, status) {
  const label = document.getElementById('active-instance-label');
  const dot = document.querySelector('.status-dot');
  
  label.textContent = text;
  dot.className = 'status-dot';
  
  if (status === 'online') {
    dot.classList.add('online');
  } else if (status === 'testing') {
    dot.classList.add('testing');
  } else {
    // offline
  }
}

/* ==========================================================================
   Views Router / Navigation
   ========================================================================== */

function switchView(viewName) {
  state.currentView = viewName;
  
  // Kill media streams on routing switch
  if (viewName !== 'player' && viewName !== 'shorts') {
    killActivePlayback();
  }
  if (viewName !== 'shorts') {
    killActiveShort();
  }
  
  // Hide all views
  document.querySelectorAll('.app-view').forEach(view => {
    view.classList.add('hidden');
  });
  
  // Show target view
  let targetViewId = 'view-home';
  if (viewName === 'home' || viewName === 'trending') {
    targetViewId = 'view-home';
  } else if (viewName === 'shorts') {
    targetViewId = 'view-shorts';
  } else if (viewName === 'search-results') {
    targetViewId = 'view-search-results';
  } else if (viewName === 'player') {
    targetViewId = 'view-player';
  } else if (viewName === 'channel') {
    targetViewId = 'view-channel';
  } else if (viewName === 'subscriptions') {
    targetViewId = 'view-subscriptions-list';
  } else if (viewName === 'library') {
    targetViewId = 'view-library';
  } else if (viewName === 'history') {
    targetViewId = 'view-history-list';
  } else if (viewName === 'settings') {
    targetViewId = 'view-settings-panel';
  }
  
  const viewEl = document.getElementById(targetViewId);
  if (viewEl) {
    viewEl.classList.remove('hidden');
    viewEl.scrollIntoView({ behavior: 'smooth' });

    // Apply persistent theater mode
    if (viewName === 'player') {
      const playerView = document.getElementById('view-player');
      if (playerView) {
        if (state.theaterMode) {
          playerView.classList.add('theater-mode');
        } else {
          playerView.classList.remove('theater-mode');
        }
      }
    }
  }
  
  // Update Active Nav Link
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.remove('active');
  });
  
  if (viewName === 'home' || viewName === 'trending') {
    document.getElementById(viewName === 'home' ? 'nav-home' : 'nav-trending').classList.add('active');
  } else if (viewName === 'subscriptions') {
    document.getElementById('nav-subscriptions').classList.add('active');
  } else if (viewName === 'library') {
    document.getElementById('nav-library').classList.add('active');
  } else if (viewName === 'history') {
    document.getElementById('nav-history').classList.add('active');
  } else if (viewName === 'settings') {
    document.getElementById('nav-settings').classList.add('active');
  }

  // Update Active Bottom Nav Link
  document.querySelectorAll('.bottom-nav-item').forEach(item => {
    item.classList.remove('active');
  });
  
  if (viewName === 'home' || viewName === 'trending') {
    const bHome = document.getElementById('bottom-nav-home');
    if (bHome) bHome.classList.add('active');
  } else if (viewName === 'shorts') {
    const bShorts = document.getElementById('bottom-nav-shorts');
    if (bShorts) bShorts.classList.add('active');
  } else if (viewName === 'subscriptions') {
    const bSubs = document.getElementById('bottom-nav-subscriptions');
    if (bSubs) bSubs.classList.add('active');
  } else if (viewName === 'library') {
    const bLib = document.getElementById('bottom-nav-library');
    if (bLib) bLib.classList.add('active');
  }
  
  // Close mobile sidebar if open
  document.getElementById('app-sidebar').classList.remove('show');

  // Sync the bottom mini-player bar
  syncMiniPlayerUI();
}

/* ==========================================================================
   Home & Trending Feed Logic
   ========================================================================== */

async function loadHomeFeed(category = state.activeCategory) {
  state.activeCategory = category;
  
  const grid = document.getElementById('home-video-grid');
  const loader = document.getElementById('home-loader');
  
  grid.innerHTML = '';
  loader.classList.remove('hidden');
  
  // Render skeletons
  for (let i = 0; i < 8; i++) {
    grid.appendChild(createSkeletonCard());
  }
  
  try {
    // Piped: GET /trending?region=US  (no category filter support, use region)
    const url = `${state.activeInstance}/trending?region=US`;
    
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('Failed to fetch trending videos');
    const raw = await res.json();
    
    grid.innerHTML = '';
    loader.classList.add('hidden');
    
    if (!raw || raw.length === 0) {
      grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                          <i data-lucide="alert-circle" class="empty-icon"></i>
                          <h3>No Trending Videos Available</h3>
                          <p>The current server might be experiencing issues. Try changing server in Settings.</p>
                        </div>`;
      lucide.createIcons();
      return;
    }
    
    raw.map(v => normalizePipedVideo(v)).forEach(video => {
      grid.appendChild(createVideoCard(video));
    });
  } catch (error) {
    grid.innerHTML = '';
    loader.classList.add('hidden');
    grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                        <i data-lucide="wifi-off" class="empty-icon"></i>
                        <h3>Connection Error</h3>
                        <p>Unable to connect to the API server. Please check your internet connection or switch server in Settings.</p>
                        <button class="action-btn btn-primary" onclick="initAPIInstance()"><i data-lucide="refresh-cw"></i> Retry Connection</button>
                      </div>`;
    lucide.createIcons();
  }
}

function createVideoCard(video) {
  const card = document.createElement('div');
  card.className = 'video-card animate-scale';
  
  const videoId = video.videoId;
  const title = escapeHTML(video.title);
  const uploader = escapeHTML(video.author);
  const uploaderUrl = video.authorUrl || '';
  const channelId = video.authorId || uploaderUrl.split('/channel/')[1] || '';
  const views = video.viewCountText || formatViews(video.viewCount);
  const date = video.publishedText || 'Recent';
  const duration = formatDuration(video.lengthSeconds);
  const isLive = video.liveNow || false;
  
  // Find suitable thumbnail
  let thumbUrl = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 24 24" fill="none" stroke="%23333" stroke-width="1"%3E%3Crect width="20" height="12" x="2" y="3" rx="2"/%3E%3Cpath d="M12 17h.01M17 17h.01"/%3E%3C/svg%3E';
  if (video.videoThumbnails && video.videoThumbnails.length > 0) {
    const high = video.videoThumbnails.find(t => t.quality === 'high' || t.quality === 'medium');
    thumbUrl = high ? high.url : video.videoThumbnails[0].url;
  }
  
  if (thumbUrl.startsWith('/')) {
    thumbUrl = state.activeInstance + thumbUrl;
  }
  
  // Get uploader avatar if available
  let avatarUrl = '';
  if (video.authorThumbnails && video.authorThumbnails.length > 0) {
    avatarUrl = video.authorThumbnails[0].url;
  } else if (video.authorThumbnail) {
    avatarUrl = video.authorThumbnail;
  }
  
  if (avatarUrl && avatarUrl.startsWith('/')) {
    avatarUrl = state.activeInstance + avatarUrl;
  }
  
  const avatarImgHtml = avatarUrl 
    ? `<img class="card-channel-avatar" src="${avatarUrl}" alt="${uploader}" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
    : '';
    
  const avatarFallbackHtml = `<div class="card-channel-avatar fallback-avatar" style="display:${avatarUrl ? 'none' : 'flex'}; align-items:center; justify-content:center; background-color:var(--pill-bg); color:var(--text-primary); font-weight:700; font-size:14px; border-radius:50%; width:36px; height:36px; min-width:36px; flex-shrink:0;">${uploader ? uploader.charAt(0).toUpperCase() : '?'}</div>`;
  
  const avatarContainerHtml = `<div class="card-avatar-wrapper" style="width:36px; height:36px; min-width:36px; border-radius:50%; overflow:hidden; flex-shrink:0; cursor:pointer;" onclick="event.stopPropagation(); window.location.hash=''; viewChannel('${channelId}');">
    ${avatarImgHtml}
    ${avatarFallbackHtml}
  </div>`;
  
  card.innerHTML = `
    <div class="thumbnail-wrapper">
      <img class="video-thumbnail" src="${thumbUrl}" alt="${title}" loading="lazy">
      ${isLive ? '<span class="live-tag">Live</span>' : `<span class="duration-tag">${duration}</span>`}
    </div>
    <div class="card-details" style="position: relative;">
      ${avatarContainerHtml}
      <div class="card-text">
        <h3 class="card-title" title="${title}" style="padding-right: 24px;">${title}</h3>
        <div class="card-uploader" data-channel-id="${channelId}">
          <span>${uploader}</span>
          ${video.authorVerified ? '<i data-lucide="check-circle" class="verified-icon"></i>' : ''}
        </div>
        <div class="card-meta">
          <span>${views}</span>
          <span class="card-meta-sep">â€¢</span>
          <span>${date}</span>
        </div>
      </div>
      <button type="button" class="card-menu-btn" title="Options">
        <i data-lucide="more-vertical"></i>
      </button>
    </div>
  `;

  // Wire options dropdown menu click listener
  const menuBtn = card.querySelector('.card-menu-btn');
  if (menuBtn) {
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCardDropdownMenu(card, video, menuBtn);
    });
  }
  
  // Click on Card plays video
  card.addEventListener('click', (e) => {
    if (e.target.closest('.card-uploader')) {
      e.stopPropagation();
      const channelId = e.target.closest('.card-uploader').dataset.channelId;
      if (channelId) {
        viewChannel(channelId);
      }
      return;
    }
    playVideo(video);
  });
  
  lucide.createIcons({ attrs: { class: 'verified-icon' }, name: ['check-circle'], element: card });
  return card;
}

function createSkeletonCard() {
  const card = document.createElement('div');
  card.className = 'video-card skeleton-card';
  card.innerHTML = `
    <div class="skeleton-thumb"></div>
    <div class="card-details" style="padding-top: 8px">
      <div style="width: 100%">
        <div class="skeleton-text" style="width: 90%; height: 16px"></div>
        <div class="skeleton-text" style="width: 70%; height: 12px"></div>
        <div class="skeleton-text" style="width: 50%; height: 10px"></div>
      </div>
    </div>
  `;
  return card;
}

/* ==========================================================================
   Search Functionality & Autocomplete Suggestions
   ========================================================================== */

async function performSearch(query) {
  if (!query || query.trim() === '') return;
  state.searchQuery = query.trim();
  
  // Show input clear button
  document.getElementById('clear-search-btn').classList.remove('hidden');
  document.getElementById('search-input').value = query;
  
  switchView('search-results');
  
  const grid = document.getElementById('search-video-grid');
  const loader = document.getElementById('search-loader');
  const highlight = document.getElementById('search-query-highlight');
  
  grid.innerHTML = '';
  loader.classList.remove('hidden');
  highlight.textContent = `"${query}"`;
  
  // Render skeletons
  for (let i = 0; i < 8; i++) {
    grid.appendChild(createSkeletonCard());
  }
  
  try {
    // Piped: GET /search?q=query&filter=videos  â†’ {items: [...], nextpage: "..."}
    const searchUrl = `${state.activeInstance}/search?q=${encodeURIComponent(query)}&filter=videos`;
    const res = await fetch(searchUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Search failed');
    const data = await res.json();
    
    // Piped returns {items: [...]} or an array directly
    const rawItems = Array.isArray(data) ? data : (data.items || []);
    
    grid.innerHTML = '';
    loader.classList.add('hidden');
    
    if (!rawItems || rawItems.length === 0) {
      grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                          <i data-lucide="search" class="empty-icon"></i>
                          <h3>No Results Found</h3>
                          <p>We couldn't find any videos matching "${escapeHTML(query)}". Try different keywords or double check spelling.</p>
                        </div>`;
      lucide.createIcons();
      return;
    }
    
    // Filter for type 'stream' (Piped's video type)
    const videos = rawItems
      .filter(item => item.type === 'stream' || item.type === 'video' || item.url)
      .map(v => normalizePipedVideo(v));
    videos.forEach(video => {
      grid.appendChild(createVideoCard(video));
    });
  } catch (error) {
    grid.innerHTML = '';
    loader.classList.add('hidden');
    grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                        <i data-lucide="alert-triangle" class="empty-icon"></i>
                        <h3>Search Error</h3>
                        <p>Something went wrong while retrieving search results. Try testing your server connection in settings.</p>
                      </div>`;
    lucide.createIcons();
  }
}

// Autocomplete suggestions using JSONP on YouTube's public API
async function loadSearchSuggestions(query) {
  state.selectedSuggestionIndex = -1;
  const suggestionsBox = document.getElementById('search-suggestions');
  if (!query || query.trim() === '') {
    suggestionsBox.classList.add('hidden');
    return;
  }
  
  try {
    // CORS bypass using dynamic script insertion (JSONP)
    const suggestions = await fetchSuggestionsJSONP(query);
    suggestionsBox.innerHTML = '';
    
    if (suggestions && suggestions.length > 0) {
      suggestionsBox.classList.remove('hidden');
      suggestions.slice(0, 7).forEach(sug => {
        const row = document.createElement('div');
        row.className = 'suggestion-row';
        row.innerHTML = `<i data-lucide="search"></i><span>${escapeHTML(sug)}</span>`;
        row.addEventListener('click', () => {
          document.getElementById('search-input').value = sug;
          suggestionsBox.classList.add('hidden');
          performSearch(sug);
        });
        suggestionsBox.appendChild(row);
      });
      lucide.createIcons({ element: suggestionsBox });
    } else {
      suggestionsBox.classList.add('hidden');
    }
  } catch (e) {
    // Silent fail
  }
}

function fetchSuggestionsJSONP(query) {
  return new Promise((resolve) => {
    // Generate unique callback function name
    const callbackName = 'jsonp_autocomplete_' + Math.round(100000 * Math.random());
    
    window[callbackName] = function(data) {
      delete window[callbackName];
      document.body.removeChild(script);
      // Format of response: [original_query, [suggestion1, suggestion2, ...], ...]
      if (data && Array.isArray(data) && data[1]) {
        resolve(data[1]);
      } else {
        resolve([]);
      }
    };
    
    const script = document.createElement('script');
    script.src = `https://suggestqueries.google.com/complete/search?client=youtube&ds=yt&q=${encodeURIComponent(query)}&jsonp=${callbackName}`;
    script.onerror = function() {
      delete window[callbackName];
      document.body.removeChild(script);
      resolve([]);
    };
    document.body.appendChild(script);
  });
}

/* ==========================================================================
   Video Playback Page Logic
   ========================================================================== */

function playVideo(video) {
  state.currentVideo = video;
  
  // Reset Background Play state, stop background audio, and instantly prime it with an infinite silent WAV loop
  // under the user's touch gesture. This activates the native audio session in the foreground, allowing
  // mobile browsers (Safari, Chrome) to seamlessly swap sources in the background when the phone is locked.
  const bgAudio = document.getElementById('bg-audio-player');
  if (bgAudio) {
    bgAudio.pause();
    bgAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    bgAudio.loop = true;
    bgAudio.volume = 0;
    bgAudio.play().catch(e => console.log('Silent audio priming skipped:', e));
  }
  state.bgPlaying = false;
  state.currentStreamsData = null;
  
  // Sync Background Play button UI
  const bgBtn = document.getElementById('player-bg-audio-btn');
  if (bgBtn) {
    bgBtn.classList.remove('active');
    bgBtn.innerHTML = '<i data-lucide="headphones"></i><span id="player-bg-audio-text">Background Play</span>';
    lucide.createIcons({ element: bgBtn });
  }
  
  switchView('player');
  
  // Sync custom controls UI and trigger initial control visibility
  syncCustomControlsUI();
  if (typeof globalShowControls === 'function') {
    globalShowControls();
  }
  
  const videoId = video.videoId;
  
  // Set Iframe src (youtube-nocookie for privacy and fewer/no ads, enablejsapi to allow play/volume control)
  // origin= is REQUIRED to prevent Error 153 — YouTube validates the embedding page's origin
  const pageOrigin = encodeURIComponent(window.location.origin || 'http://localhost:3000');
  const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1&controls=1&enablejsapi=1&origin=${pageOrigin}`;
  
  // Update the existing Iframe directly in the same synchronous click handler to preserve the user's touch gesture.
  // Replacing the element asynchronously or with a timeout breaks browser gesture tracking, causing autoplay blocking on mobile.
  const iframe = document.getElementById('video-iframe');
  if (iframe) {
    iframe.src = embedUrl;
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-presentation allow-pointer-lock allow-top-navigation-by-user-activation');
    iframe.allowFullscreen = true;
    
    iframe.onload = () => {
      // Send immediate play settings to capture the mobile browser's user activation window
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [state.volume] }), '*');
        if (state.muted) {
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'mute', args: [] }), '*');
        } else {
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unmute', args: [] }), '*');
        }
        iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
      }
      
      // Successive rapid backup play triggers to ensure playback starts as soon as YouTube API initializes
      [150, 400, 800].forEach(delay => {
        setTimeout(() => {
          if (iframe.contentWindow) {
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
          }
        }, delay);
      });
    };
  }
  
  state.playing = true; // reset playing state to true on load
  
  // Populate basic info instantly from card
  document.getElementById('player-title').textContent = video.title;
  document.getElementById('player-views').textContent = video.viewCountText || formatViews(video.viewCount);
  document.getElementById('player-date').textContent = video.publishedText || 'Recent';
  document.getElementById('player-likes').textContent = 'Like';
  document.getElementById('player-channel-name').textContent = video.author;
  
  // Default values
  const avatarEl = document.getElementById('player-channel-avatar');
  avatarEl.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
  
  const channelLink = document.getElementById('player-channel-link');
  channelLink.onclick = () => {
    const uploaderUrl = video.authorUrl || '';
    const channelId = video.authorId || uploaderUrl.split('/channel/')[1] || '';
    if (channelId) viewChannel(channelId);
  };
  
  document.getElementById('player-description').textContent = 'Loading video description...';
  document.getElementById('player-channel-subs').textContent = '... subscribers';
  
  // Reset Description Box height
  const descBox = document.getElementById('description-box');
  const descContent = document.getElementById('player-description');
  const descBtn = document.getElementById('desc-toggle-btn');
  descContent.classList.remove('expanded');
  descBtn.textContent = 'Show More';
  
  // Save to Watch History
  addToHistory(video);
  
  // Load uploader stats, full description, and related streams
  loadFullVideoMetadata(videoId);
  
  // Load Comments
  loadComments(videoId);
  
  // Update Like and Subscribe buttons statuses
  updatePlayerActionButtonsState(videoId, video.authorId);
}

async function loadFullVideoMetadata(videoId) {
  const descEl = document.getElementById('player-description');
  const subEl = document.getElementById('player-channel-subs');
  const likesEl = document.getElementById('player-likes');
  const avatarEl = document.getElementById('player-channel-avatar');
  const relatedContainer = document.getElementById('related-videos-container');
  
  relatedContainer.innerHTML = '<div class="spinner" style="margin: 32px auto"></div>';
  
  try {
    // Piped: GET /streams/{videoId}
    const videoUrl = `${state.activeInstance}/streams/${videoId}`;
    const res = await fetch(videoUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Metadata load failed');
    const data = await res.json();
    state.currentStreamsData = data;
    
    // Piped streams response fields
    document.getElementById('player-title').textContent = data.title || state.currentVideo?.title || '';
    document.getElementById('player-views').textContent = data.views ? formatViews(data.views) : '';
    document.getElementById('player-date').textContent = data.uploadDate || '';
    
    // Likes
    if (data.likes) {
      likesEl.textContent = formatCompact(data.likes);
    }
    
    // Description
    descEl.innerHTML = data.description ? escapeHTML(data.description).replace(/\n/g, '<br>') : 'No description.';
    
    // Channel Subs & Avatar
    if (data.uploaderSubscriberCount) {
      subEl.textContent = `${formatCompact(data.uploaderSubscriberCount)} subscribers`;
    }
    
    if (data.uploaderAvatar) {
      avatarEl.src = data.uploaderAvatar;
    }
    
    // Extract channelId from uploaderUrl
    let channelId = '';
    if (data.uploaderUrl) {
      const m = data.uploaderUrl.match(/\/channel\/([^/?]+)/);
      if (m) channelId = m[1];
    }
    
    // Sub count state sync for channel links
    if (state.currentVideo) {
      state.currentVideo.authorId = channelId;
      state.currentVideo.authorThumbnails = [{ url: data.uploaderAvatar }];
      state.currentVideo.subCount = data.uploaderSubscriberCount;
      updatePlayerActionButtonsState(videoId, channelId);
    }
    
    // Related Videos (Piped: relatedStreams array)
    relatedContainer.innerHTML = '';
    const related = data.relatedStreams || [];
    if (related.length > 0) {
      related.slice(0, 24).map(v => normalizePipedVideo(v)).forEach(relVideo => {
        relatedContainer.appendChild(createRelatedVideoRow(relVideo));
      });
    } else {
      relatedContainer.innerHTML = '<p class="empty-state-small">No recommended videos found.</p>';
    }
  } catch (error) {
    // Fallback: If Invidious metadata fails, fetch from search based on title/author for recommendations
    descEl.textContent = 'Unable to load detailed uploader description. Playback continues normally.';
    subEl.textContent = 'Uploader stats temporarily unavailable';
    
    // Fallback recommendations search
    loadFallbackRecommendations(state.currentVideo ? state.currentVideo.author : '');
  }
}

async function loadFallbackRecommendations(authorName) {
  const relatedContainer = document.getElementById('related-videos-container');
  if (!authorName) {
    relatedContainer.innerHTML = '<p class="empty-state-small">No recommended videos found.</p>';
    return;
  }
  
  try {
    const fallbackUrl = `${state.activeInstance}/search?q=${encodeURIComponent(authorName)}&filter=videos`;
    const res = await fetch(fallbackUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error();
    const payload = await res.json();
    const rawItems = Array.isArray(payload) ? payload : (payload.items || []);
    
    relatedContainer.innerHTML = '';
    const videos = rawItems
      .filter(item => (item.type === 'stream' || item.type === 'video' || item.url))
      .map(v => normalizePipedVideo(v))
      .filter(v => v.videoId !== state.currentVideo?.videoId);
    
    if (videos.length > 0) {
      videos.forEach(v => {
        relatedContainer.appendChild(createRelatedVideoRow(v));
      });
    } else {
      relatedContainer.innerHTML = '<p class="empty-state-small">No recommended videos found.</p>';
    }
  } catch (e) {
    relatedContainer.innerHTML = '<p class="empty-state-small">No recommendations available offline.</p>';
  }
}

function createRelatedVideoRow(video) {
  const row = document.createElement('div');
  row.className = 'video-row-item animate-scale';
  
  const title = escapeHTML(video.title);
  const uploader = escapeHTML(video.author);
  const duration = formatDuration(video.lengthSeconds);
  
  const views = video.viewCountText || (video.viewCount ? formatViews(video.viewCount) : '');
  const date = video.publishedText || '';
  
  const metaHtml = (views || date)
    ? `<span class="row-meta">${views}${views && date ? ' â€¢ ' : ''}${date}</span>`
    : '';
  
  let thumbUrl = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="68" viewBox="0 0 24 24" fill="none" stroke="%23333" stroke-width="1"%3E%3Crect width="20" height="12" x="2" y="3" rx="2"/%3E%3C/svg%3E';
  if (video.videoThumbnails && video.videoThumbnails.length > 0) {
    thumbUrl = video.videoThumbnails[0].url;
  }
  if (thumbUrl.startsWith('/')) {
    thumbUrl = state.activeInstance + thumbUrl;
  }
  
  row.innerHTML = `
    <div class="row-thumb-wrapper">
      <img class="row-thumb" src="${thumbUrl}" alt="${title}" loading="lazy">
      <span class="duration-tag" style="font-size: 9px; padding: 1px 4px">${duration}</span>
    </div>
    <div class="row-details">
      <h4 class="row-title" title="${title}">${title}</h4>
      <span class="row-uploader">${uploader}</span>
      ${metaHtml}
    </div>
  `;
  
  row.addEventListener('click', () => {
    playVideo(video);
  });
  
  return row;
}

// Comments Loader
async function loadComments(videoId) {
  const loader = document.getElementById('comments-loader');
  const container = document.getElementById('comments-container');
  const countEl = document.getElementById('comments-count');
  
  // Reset comments collapsible state to collapsed by default
  const collapsible = document.getElementById('comments-collapsible');
  const toggleBtn = document.getElementById('toggle-comments-btn');
  const toggleText = document.getElementById('toggle-comments-text');
  if (collapsible && toggleBtn && toggleText) {
    collapsible.classList.add('collapsed');
    toggleBtn.classList.remove('expanded');
    toggleText.textContent = 'Show Comments';
  }
  
  container.innerHTML = '';
  loader.classList.remove('hidden');
  countEl.textContent = '0';
  
  // Set sort button active styling
  document.querySelectorAll('.sort-option').forEach(opt => {
    opt.classList.remove('active');
    if (opt.dataset.sort === state.activeCommentSort) {
      opt.classList.add('active');
    }
  });
  
  let commentsList = [];
  let fetchedCount = 0;
  
  try {
    // Piped: GET /comments/{videoId}  â†’ {comments: [...], commentCount: N}
    const commentsUrl = `${state.activeInstance}/comments/${videoId}`;
    const res = await fetch(commentsUrl, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const data = await res.json();
      // Normalize Piped comment fields to expected format
      const raw = data.comments || [];
      commentsList = raw.map(c => ({
        author: c.author || 'Anonymous',
        content: c.commentText || c.content || '',
        contentHtml: c.commentText || '',
        publishedText: c.commentedTime || c.publishedText || '',
        likeCount: c.likeCount || 0,
        authorIsChannelOwner: c.pinned || false,
        authorThumbnails: c.thumbnail ? [{ url: c.thumbnail }] : [],
        isLocal: false,
      }));
      fetchedCount = data.commentCount || commentsList.length;
    }
  } catch (error) {
    // Connection failed - we'll still render local comments
  }
  
  loader.classList.add('hidden');
  
  // Retrieve and inject local comments
  const localList = state.localComments[videoId] || [];
  
  // Merge lists
  let allComments = [...localList, ...commentsList];
  
  // Update count indicator
  countEl.textContent = formatCompact(fetchedCount + localList.length);
  
  if (toggleText && collapsible) {
    if (collapsible.classList.contains('collapsed')) {
      toggleText.textContent = `Show Comments (${countEl.textContent})`;
    } else {
      toggleText.textContent = 'Hide Comments';
    }
  }
  
  // Apply sorting
  if (state.activeCommentSort === 'top') {
    // Sort by likes descending
    allComments.sort((a, b) => (b.likeCount || 0) - (a.likeCount || 0));
  } else {
    // Sort by newest first: local first, then by date (or estimate timestamp)
    allComments.sort((a, b) => {
      const timeA = a.timestamp || (a.isLocal ? Date.now() : 0);
      const timeB = b.timestamp || (b.isLocal ? Date.now() : 0);
      return timeB - timeA;
    });
  }
  
  if (allComments.length > 0) {
    allComments.forEach(com => {
      container.appendChild(createCommentRow(com));
    });
  } else {
    container.innerHTML = '<p class="empty-state-small">No comments on this video.</p>';
  }
}

function createCommentRow(comment) {
  const row = document.createElement('div');
  row.className = 'comment-row';
  
  const author = escapeHTML(comment.author);
  const content = comment.contentHtml || escapeHTML(comment.content).replace(/\n/g, '<br>');
  const date = comment.publishedText || 'Some time ago';
  const isOwner = comment.authorIsChannelOwner || false;
  const likes = comment.likeCount ? formatCompact(comment.likeCount) : '0';
  
  let avatar = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='36' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
  if (comment.authorThumbnails && comment.authorThumbnails.length > 0) {
    avatar = comment.authorThumbnails[0].url;
  }
  if (avatar.startsWith('/')) {
    avatar = state.activeInstance + avatar;
  }
  
  let heartHtml = '';
  if (comment.creatorHeart) {
    let heartCreatorAvatar = comment.creatorHeart.creatorAvatar || '';
    if (heartCreatorAvatar.startsWith('/')) {
      heartCreatorAvatar = state.activeInstance + heartCreatorAvatar;
    }
    heartHtml = `
      <div class="creator-heart" title="Liked by creator">
        <img class="heart-avatar" src="${heartCreatorAvatar}" alt="Heart avatar">
        <i data-lucide="heart" class="heart-icon"></i>
      </div>
    `;
  }
  
  row.innerHTML = `
    <img class="comment-avatar" src="${avatar}" alt="${author}" loading="lazy">
    <div class="comment-body">
      <div class="comment-author-bar">
        <span class="comment-author ${isOwner ? 'owner' : ''}">${author}</span>
        <span class="comment-date">${date}</span>
      </div>
      <div class="comment-content">${content}</div>
      <div class="comment-actions">
        <span class="comment-like-btn">
          <i data-lucide="thumbs-up"></i>
          <span>${likes}</span>
        </span>
        ${heartHtml}
      </div>
    </div>
  `;
  
  lucide.createIcons({ element: row });
  return row;
}

function updatePlayerActionButtonsState(videoId, channelId) {
  // Update Subscribe status
  const subBtn = document.getElementById('player-subscribe-btn');
  if (channelId && state.subscriptions[channelId]) {
    subBtn.innerHTML = `<i data-lucide="bell"></i><span>Subscribed</span>`;
    subBtn.classList.add('subscribed');
  } else {
    subBtn.innerHTML = `<span>Subscribe</span>`;
    subBtn.classList.remove('subscribed');
  }
  lucide.createIcons({ element: subBtn });
  
  // Watch later state checkbox inside modal
  const wlCheckbox = document.getElementById('watch-later-checkbox');
  wlCheckbox.checked = state.watchLater.some(v => v.videoId === videoId);
}

/* ==========================================================================
   Channel Page Logic
   ========================================================================== */

async function viewChannel(channelId) {
  if (!channelId) return;
  switchView('channel');
  
  const grid = document.getElementById('channel-video-grid');
  const nameTitle = document.getElementById('channel-name-title');
  const subsCount = document.getElementById('channel-subs-count');
  const aboutDesc = document.getElementById('channel-about-desc');
  const avatarEl = document.getElementById('channel-avatar');
  const bannerEl = document.getElementById('channel-banner');
  const bannerWrap = document.getElementById('channel-banner-wrap');
  const subBtn = document.getElementById('channel-subscribe-btn');
  
  grid.innerHTML = '';
  // Set temporary placeholders
  nameTitle.textContent = 'Loading creator...';
  subsCount.textContent = '... subscribers';
  aboutDesc.textContent = '';
  avatarEl.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
  bannerWrap.style.display = 'none';
  
  // Reset tabs to default active Videos tab
  const tabVideos = document.getElementById('channel-tab-videos');
  const tabAbout = document.getElementById('channel-tab-about');
  const contentVideos = document.getElementById('channel-content-videos');
  const contentAbout = document.getElementById('channel-content-about');
  if (tabVideos && tabAbout && contentVideos && contentAbout) {
    tabVideos.classList.add('active');
    tabAbout.classList.remove('active');
    contentVideos.classList.remove('hidden');
    contentAbout.classList.add('hidden');
  }
  
  // Render skeletons
  for (let i = 0; i < 8; i++) {
    grid.appendChild(createSkeletonCard());
  }
  
  try {
    // Piped: GET /channel/{channelId}  â†’ {name, description, subscribers, avatarUrl, bannerUrl, relatedStreams: [...]}
    const channelUrl = `${state.activeInstance}/channel/${channelId}`;
    const res = await fetch(channelUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Channel loading failed');
    const data = await res.json();
    
    state.currentChannel = { ...data, authorId: channelId };
    
    // Piped channel fields: name, description, subscribers, avatarUrl, bannerUrl, relatedStreams
    const channelName = data.name || data.author || 'Unknown Channel';
    const channelDesc = data.description || '';
    const channelSubs = data.subscriberCount || data.subscribers || data.subCount || 0;
    
    // Header Info
    nameTitle.textContent = channelName;
    subsCount.textContent = `${formatCompact(channelSubs)} subscribers`;
    aboutDesc.textContent = channelDesc || 'No channel description available.';
    
    // Populate About tab
    const fullDescEl = document.getElementById('channel-about-full-desc');
    if (fullDescEl) fullDescEl.textContent = channelDesc || 'No channel description available.';
    
    const aboutSubs = document.getElementById('channel-about-subs');
    const aboutVideos = document.getElementById('channel-about-videos');
    const aboutViews = document.getElementById('channel-about-views');
    
    if (aboutSubs) aboutSubs.textContent = `${formatCompact(channelSubs)} subscribers`;
    if (aboutViews) aboutViews.textContent = '';
    const videosCount = (data.relatedStreams || []).length;
    if (aboutVideos) aboutVideos.textContent = videosCount ? `${videosCount}+ videos` : '';
    
    // Avatar
    if (data.avatarUrl) {
      avatarEl.src = data.avatarUrl;
    }
    
    // Banner
    if (data.bannerUrl) {
      bannerEl.src = data.bannerUrl;
      bannerWrap.style.display = 'block';
    } else {
      bannerWrap.style.display = 'none';
    }
    
    // Subscribe Button State
    if (state.subscriptions[channelId]) {
      subBtn.innerHTML = `<i data-lucide="bell"></i><span>Subscribed</span>`;
      subBtn.classList.add('subscribed');
    } else {
      subBtn.innerHTML = `<span>Subscribe</span>`;
      subBtn.classList.remove('subscribed');
    }
    lucide.createIcons({ element: subBtn });
    
    // Latest Videos from relatedStreams
    grid.innerHTML = '';
    const videos = (data.relatedStreams || []).map(v => normalizePipedVideo(v));
    if (videos.length > 0) {
      videos.forEach(v => {
        grid.appendChild(createVideoCard(v));
      });
    } else {
      grid.innerHTML = '<p class="empty-state-small" style="grid-column:1/-1; text-align:center">No videos uploaded by this creator.</p>';
    }
  } catch (error) {
    grid.innerHTML = '';
    nameTitle.textContent = 'Error Loading Channel';
    subsCount.textContent = '';
    grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                        <i data-lucide="alert-circle" class="empty-icon"></i>
                        <h3>Channel Load Error</h3>
                        <p>We could not fetch this channel's information. Check settings to verify your server connection.</p>
                      </div>`;
    lucide.createIcons();
  }
}

/* ==========================================================================
   Offline Subscriptions System
   ========================================================================== */

function toggleSubscription(channelId, channelName, avatarUrl, subCount) {
  if (!channelId) return;
  
  if (state.subscriptions[channelId]) {
    // Unsubscribe
    delete state.subscriptions[channelId];
    showToast(`Unsubscribed from ${channelName}`, 'info');
  } else {
    // Subscribe
    state.subscriptions[channelId] = {
      channelId,
      channelName,
      avatarUrl,
      subCount
    };
    showToast(`Subscribed to ${channelName}`, 'success');
  }
  
  saveToStorage('puretube_subscriptions', state.subscriptions);
  updateSubBadge();
  
  // Re-sync UI states
  if (state.currentVideo && state.currentVideo.authorId === channelId) {
    updatePlayerActionButtonsState(state.currentVideo.videoId, channelId);
  }
  if (state.currentChannel && state.currentChannel.authorId === channelId) {
    const subBtn = document.getElementById('channel-subscribe-btn');
    if (state.subscriptions[channelId]) {
      subBtn.innerHTML = `<i data-lucide="bell"></i><span>Subscribed</span>`;
      subBtn.classList.add('subscribed');
      lucide.createIcons({ element: subBtn });
      // Trigger bell shake
      subBtn.classList.add('bell-ring');
      subBtn.addEventListener('animationend', () => subBtn.classList.remove('bell-ring'), { once: true });
    } else {
      subBtn.innerHTML = `<span>Subscribe</span>`;
      subBtn.classList.remove('subscribed');
      lucide.createIcons({ element: subBtn });
    }
  }

  // Also shake bell on player subscribe btn if newly subscribed
  if (state.currentVideo && state.currentVideo.authorId === channelId && state.subscriptions[channelId]) {
    const playerSubBtn = document.getElementById('player-subscribe-btn');
    if (playerSubBtn && playerSubBtn.classList.contains('subscribed')) {
      playerSubBtn.classList.add('bell-ring');
      playerSubBtn.addEventListener('animationend', () => playerSubBtn.classList.remove('bell-ring'), { once: true });
    }
  }
  
  // If we are currently viewing the subscriptions page, refresh lists
  if (state.currentView === 'subscriptions') {
    renderSubscriptionsPage();
  }
}

function renderSubscriptionsPage() {
  const noSubs = document.getElementById('no-subs-message');
  const subsLayout = document.getElementById('subs-layout');
  const channelUl = document.getElementById('subs-channels-ul');
  const feedGrid = document.getElementById('subs-video-grid');
  const feedTitle = document.getElementById('subs-feed-title');
  const loader = document.getElementById('subs-feed-loader');
  
  const count = Object.keys(state.subscriptions).length;
  
  if (count === 0) {
    noSubs.classList.remove('hidden');
    subsLayout.classList.add('hidden');
    return;
  }
  
  noSubs.classList.add('hidden');
  subsLayout.classList.remove('hidden');
  
  channelUl.innerHTML = '';
  feedGrid.innerHTML = '';
  
  // Populate subscribed channels list
  const channelIds = Object.keys(state.subscriptions);
  
  // First item "All Subscriptions"
  const allItem = document.createElement('li');
  allItem.className = 'subs-channel-item active';
  allItem.innerHTML = `
    <i data-lucide="layers" style="width: 20px; height: 20px; color: var(--accent-color)"></i>
    <span class="subs-channel-name">All Uploads</span>
  `;
  allItem.onclick = () => {
    document.querySelectorAll('.subs-channel-item').forEach(el => el.classList.remove('active'));
    allItem.classList.add('active');
    feedTitle.textContent = 'Latest Uploads';
    loadCombinedSubscriptionsFeed();
  };
  channelUl.appendChild(allItem);
  lucide.createIcons({ element: allItem });
  
  channelIds.forEach(id => {
    const sub = state.subscriptions[id];
    const li = document.createElement('li');
    li.className = 'subs-channel-item';
    
    let avatar = sub.avatarUrl || '';
    if (avatar.startsWith('/')) {
      avatar = state.activeInstance + avatar;
    }
    if (!avatar) {
      avatar = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
    }
    
    li.innerHTML = `
      <img class="subs-channel-avatar" src="${avatar}" alt="${escapeHTML(sub.channelName)}">
      <span class="subs-channel-name">${escapeHTML(sub.channelName)}</span>
    `;
    
    li.onclick = () => {
      document.querySelectorAll('.subs-channel-item').forEach(el => el.classList.remove('active'));
      li.classList.add('active');
      feedTitle.textContent = `${sub.channelName}'s Feed`;
      loadChannelFeed(sub.channelId);
    };
    channelUl.appendChild(li);
  });
  
  // Default to load all uploads
  loadCombinedSubscriptionsFeed();
}

async function loadChannelFeed(channelId) {
  const grid = document.getElementById('subs-video-grid');
  const loader = document.getElementById('subs-feed-loader');
  
  grid.innerHTML = '';
  loader.classList.remove('hidden');
  
  try {
    const channelUrl = `${state.activeInstance}/api/v1/channels/${channelId}`;
    const res = await fetch(channelUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error();
    const data = await res.json();
    
    loader.classList.add('hidden');
    const videos = data.latestVideos || [];
    
    if (videos.length > 0) {
      videos.forEach(v => {
        grid.appendChild(createVideoCard(v));
      });
    } else {
      grid.innerHTML = '<p class="empty-state-small" style="grid-column: 1/-1; text-align: center">No videos found.</p>';
    }
  } catch (e) {
    loader.classList.add('hidden');
    grid.innerHTML = '<p class="empty-state-small" style="grid-column: 1/-1; text-align: center">Failed to load channel videos. Verify server instance connection.</p>';
  }
}

async function loadCombinedSubscriptionsFeed() {
  const grid = document.getElementById('subs-video-grid');
  const loader = document.getElementById('subs-feed-loader');
  
  grid.innerHTML = '';
  loader.classList.remove('hidden');
  
  const subIds = Object.keys(state.subscriptions);
  if (subIds.length === 0) {
    loader.classList.add('hidden');
    return;
  }
  
  // Load top 4 subscribed channels' latest videos in parallel and merge them
  const fetchPromises = subIds.slice(0, 4).map(async (id) => {
    try {
      const res = await fetch(`${state.activeInstance}/api/v1/channels/${id}`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = await res.json();
        return data.latestVideos || [];
      }
    } catch (e) {
      // Ignored
    }
    return [];
  });
  
  try {
    const results = await Promise.all(fetchPromises);
    loader.classList.add('hidden');
    
    // Merge & Sort by publish date
    let merged = [];
    results.forEach(videosList => {
      merged = merged.concat(videosList);
    });
    
    // Remove duplicates
    const seen = new Set();
    merged = merged.filter(v => {
      const duplicate = seen.has(v.videoId);
      seen.add(v.videoId);
      return !duplicate;
    });
    
    // Sort (recent first)
    merged.sort((a, b) => (b.published || 0) - (a.published || 0));
    
    if (merged.length > 0) {
      merged.slice(0, 24).forEach(v => {
        grid.appendChild(createVideoCard(v));
      });
    } else {
      grid.innerHTML = '<p class="empty-state-small" style="grid-column: 1/-1; text-align: center">No recent videos found. Check individual channel lists.</p>';
    }
  } catch (error) {
    loader.classList.add('hidden');
    grid.innerHTML = '<p class="empty-state-small" style="grid-column: 1/-1; text-align: center">Failed to merge subscriptions feed. Connection problem.</p>';
  }
}

/* ==========================================================================
   Library & Watch Later & Playlists Logic
   ========================================================================== */

function addToHistory(video) {
  // Remove duplicate
  state.history = state.history.filter(item => item.videoId !== video.videoId);
  
  // Add to top of list
  const historyItem = {
    videoId: video.videoId,
    title: video.title,
    author: video.author,
    viewCountText: video.viewCountText || formatViews(video.viewCount),
    publishedText: video.publishedText || 'Recent',
    lengthSeconds: video.lengthSeconds,
    videoThumbnails: video.videoThumbnails,
    timestamp: Date.now()
  };
  
  state.history.unshift(historyItem);
  
  // Limit to 100 entries
  if (state.history.length > 100) {
    state.history.pop();
  }
  
  saveToStorage('puretube_history', state.history);
}

function clearHistory() {
  state.history = [];
  saveToStorage('puretube_history', state.history);
  showToast('Watch history cleared', 'info');
  if (state.currentView === 'history') {
    renderHistoryPage();
  }
}

function renderHistoryPage() {
  const grid = document.getElementById('history-video-grid');
  const noHist = document.getElementById('no-history-message');
  
  grid.innerHTML = '';
  
  if (state.history.length === 0) {
    noHist.classList.remove('hidden');
    return;
  }
  
  noHist.classList.add('hidden');
  
  state.history.forEach(video => {
    grid.appendChild(createVideoCard(video));
  });
}

function toggleWatchLater(video) {
  const index = state.watchLater.findIndex(v => v.videoId === video.videoId);
  if (index > -1) {
    state.watchLater.splice(index, 1);
    showToast('Removed from Watch Later', 'info');
  } else {
    state.watchLater.push(video);
    showToast('Saved to Watch Later', 'success');
  }
  saveToStorage('puretube_watchlater', state.watchLater);
  
  // Update active UI details
  if (state.currentVideo && state.currentVideo.videoId === video.videoId) {
    updatePlayerActionButtonsState(video.videoId, video.authorId);
  }
}

function renderLibraryPage() {
  const plContainer = document.getElementById('playlists-container-div');
  const plEmpty = document.getElementById('no-playlists-message');
  const wlContainer = document.getElementById('watch-later-container');
  const wlEmpty = document.getElementById('no-watch-later-message');
  
  // Render Playlists
  plContainer.innerHTML = '';
  const playlistNames = Object.keys(state.playlists);
  if (playlistNames.length === 0) {
    plEmpty.classList.remove('hidden');
  } else {
    plEmpty.classList.add('hidden');
    playlistNames.forEach(name => {
      const pl = state.playlists[name];
      const card = document.createElement('div');
      card.className = 'playlist-card';
      card.innerHTML = `
        <div class="playlist-info">
          <h3>${escapeHTML(pl.name)}</h3>
          <span>${pl.videos.length} videos</span>
        </div>
        <button class="playlist-delete-btn" data-name="${escapeHTML(pl.name)}">
          <i data-lucide="trash-2"></i>
        </button>
      `;
      
      card.addEventListener('click', (e) => {
        if (e.target.closest('.playlist-delete-btn')) {
          e.stopPropagation();
          const targetName = e.target.closest('.playlist-delete-btn').dataset.name;
          deletePlaylist(targetName);
          return;
        }
        
        // Load playlist videos into Search results to play them as search items
        loadPlaylistVideosToView(pl);
      });
      plContainer.appendChild(card);
    });
    lucide.createIcons({ element: plContainer });
  }
  
  // Render Watch Later
  wlContainer.innerHTML = '';
  if (state.watchLater.length === 0) {
    wlEmpty.classList.remove('hidden');
  } else {
    wlEmpty.classList.add('hidden');
    state.watchLater.forEach(video => {
      const row = document.createElement('div');
      row.className = 'video-row-item';
      
      const title = escapeHTML(video.title);
      const uploader = escapeHTML(video.author);
      
      let thumbUrl = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="68" viewBox="0 0 24 24" fill="none" stroke="%23333" stroke-width="1"%3E%3Crect width="20" height="12" x="2" y="3" rx="2"/%3E%3C/svg%3E';
      if (video.videoThumbnails && video.videoThumbnails.length > 0) {
        thumbUrl = video.videoThumbnails[0].url;
      }
      if (thumbUrl.startsWith('/')) {
        thumbUrl = state.activeInstance + thumbUrl;
      }
      
      row.innerHTML = `
        <div class="row-thumb-wrapper">
          <img class="row-thumb" src="${thumbUrl}" alt="${title}">
        </div>
        <div class="row-details">
          <h4 class="row-title" title="${title}">${title}</h4>
          <span class="row-uploader">${uploader}</span>
        </div>
      `;
      row.addEventListener('click', () => {
        playVideo(video);
      });
      wlContainer.appendChild(row);
    });
  }
}

function createPlaylist(name) {
  if (!name || name.trim() === '') return;
  const plName = name.trim();
  if (state.playlists[plName]) {
    showToast('Playlist already exists', 'error');
    return;
  }
  
  state.playlists[plName] = {
    name: plName,
    created: Date.now(),
    videos: []
  };
  
  saveToStorage('puretube_playlists', state.playlists);
  showToast(`Playlist "${plName}" created`, 'success');
  
  if (state.currentView === 'library') {
    renderLibraryPage();
  }
}

function deletePlaylist(name) {
  if (state.playlists[name]) {
    delete state.playlists[name];
    saveToStorage('puretube_playlists', state.playlists);
    showToast(`Playlist "${name}" deleted`, 'info');
    if (state.currentView === 'library') {
      renderLibraryPage();
    }
  }
}

function addVideoToPlaylist(playlistName, video) {
  const pl = state.playlists[playlistName];
  if (!pl) return;
  
  const alreadyIn = pl.videos.some(v => v.videoId === video.videoId);
  if (alreadyIn) {
    // Remove from playlist
    pl.videos = pl.videos.filter(v => v.videoId !== video.videoId);
    showToast(`Removed from playlist "${playlistName}"`, 'info');
  } else {
    // Add to playlist
    pl.videos.push(video);
    showToast(`Added to playlist "${playlistName}"`, 'success');
  }
  
  saveToStorage('puretube_playlists', state.playlists);
  if (state.currentView === 'library') {
    renderLibraryPage();
  }
}

function loadPlaylistVideosToView(playlist) {
  switchView('search-results');
  
  const grid = document.getElementById('search-video-grid');
  const loader = document.getElementById('search-loader');
  const highlight = document.getElementById('search-query-highlight');
  
  loader.classList.add('hidden');
  highlight.textContent = `Playlist: "${playlist.name}"`;
  
  grid.innerHTML = '';
  if (playlist.videos.length === 0) {
    grid.innerHTML = `<div class="empty-state-panel glass-panel" style="grid-column: 1/-1">
                        <i data-lucide="folder-open" class="empty-icon"></i>
                        <h3>This Playlist is Empty</h3>
                        <p>Save videos to this playlist by clicking "Save" while playing a video.</p>
                      </div>`;
    lucide.createIcons();
    return;
  }
  
  playlist.videos.forEach(v => {
    grid.appendChild(createVideoCard(v));
  });
}

function renderPlaylistModalList() {
  const container = document.getElementById('modal-playlists-container');
  container.innerHTML = '';
  
  const playlistNames = Object.keys(state.playlists);
  if (playlistNames.length === 0) {
    container.innerHTML = '<p class="empty-state-small" style="padding: 10px 0">No playlists available. Create one below.</p>';
    return;
  }
  
  playlistNames.forEach(name => {
    const pl = state.playlists[name];
    const isChecked = pl.videos.some(v => v.videoId === state.currentVideo.videoId);
    
    const label = document.createElement('label');
    label.className = 'checkbox-container';
    label.innerHTML = `
      <input type="checkbox" class="modal-pl-check" data-name="${escapeHTML(name)}" ${isChecked ? 'checked' : ''}>
      <span class="checkmark"></span>
      <span class="label-text">${escapeHTML(name)} (${pl.videos.length} videos)</span>
    `;
    
    label.querySelector('input').addEventListener('change', () => {
      addVideoToPlaylist(name, state.currentVideo);
    });
    
    container.appendChild(label);
  });
}

/* ==========================================================================
   Settings Page Logic
   ========================================================================== */

function applyTheme(themeName) {
  document.body.className = '';
  document.body.classList.add(`theme-${themeName}`);
  state.theme = themeName;
  localStorage.setItem('puretube_theme', themeName);
  
  // Persist iOS detection class since body classname was reset
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    document.body.classList.add('is-ios');
  }

  // Sync Safari 15+ tab/theme color metadata
  let themeColor = '#0f0f0f';
  if (themeName === 'light') themeColor = '#ffffff';
  else if (themeName === 'midnight') themeColor = '#000000';
  else if (themeName === 'cyberpunk') themeColor = '#120136';
  
  let metaColor = document.querySelector('meta[name="theme-color"]');
  if (!metaColor) {
    metaColor = document.createElement('meta');
    metaColor.name = 'theme-color';
    document.head.appendChild(metaColor);
  }
  metaColor.content = themeColor;
  
  // Sync quick theme toggle button icon
  const icon = document.getElementById('theme-icon');
  if (themeName === 'light') {
    icon.setAttribute('data-lucide', 'moon');
  } else {
    icon.setAttribute('data-lucide', 'sun');
  }
  lucide.createIcons({ element: document.getElementById('quick-theme-btn') });
}

function syncSettingsPanel() {
  document.getElementById('settings-api-instance').value = state.activeInstance;
  
  // Set theme active button state
  document.querySelectorAll('.theme-select-btn').forEach(btn => {
    btn.classList.remove('active');
    if (btn.dataset.theme === state.theme) {
      btn.classList.add('active');
    }
  });
}

function exportData() {
  const backup = {
    puretube_instance: localStorage.getItem('puretube_instance'),
    puretube_theme: localStorage.getItem('puretube_theme'),
    puretube_history: localStorage.getItem('puretube_history'),
    puretube_subscriptions: localStorage.getItem('puretube_subscriptions'),
    puretube_playlists: localStorage.getItem('puretube_playlists'),
    puretube_watchlater: localStorage.getItem('puretube_watchlater')
  };
  
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  
  const a = document.createElement('a');
  a.href = url;
  a.download = `puretube_backup_${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('App data backup downloaded', 'success');
}

function importData(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = JSON.parse(e.target.result);
      
      if (data.puretube_instance) localStorage.setItem('puretube_instance', data.puretube_instance);
      if (data.puretube_theme) localStorage.setItem('puretube_theme', data.puretube_theme);
      if (data.puretube_history) localStorage.setItem('puretube_history', data.puretube_history);
      if (data.puretube_subscriptions) localStorage.setItem('puretube_subscriptions', data.puretube_subscriptions);
      if (data.puretube_playlists) localStorage.setItem('puretube_playlists', data.puretube_playlists);
      if (data.puretube_watchlater) localStorage.setItem('puretube_watchlater', data.puretube_watchlater);
      
      loadLocalStorage();
      applyTheme(state.theme);
      showToast('Data imported successfully!', 'success');
      
      // Reload current view
      switchView('settings');
      syncSettingsPanel();
    } catch (err) {
      showToast('Invalid backup file structure', 'error');
    }
  };
  reader.readAsText(file);
}

function resetAppData() {
  if (confirm('Are you absolutely sure you want to delete all subscriptions, watch history, and custom playlists? This action cannot be undone.')) {
    localStorage.clear();
    loadLocalStorage();
    applyTheme('default');
    showToast('All app data has been reset', 'info');
    switchView('settings');
    syncSettingsPanel();
  }
}

/* ==========================================================================
   UI Event Handlers
   ========================================================================== */

function setupEventHandlers() {
  
  // Setup custom video controls
  setupCustomControls();
  
  // Handle automatic background playback transition when switching tabs / locking phone
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (state.currentView === 'player' && state.playing && !state.bgPlaying) {
        switchToBackgroundAudio();
      }
    } else if (document.visibilityState === 'visible') {
      if (state.bgPlaying) {
        switchToVideoPlayer();
      }
    }
  });
  
  // Navigation clicks
  document.getElementById('logo-btn').addEventListener('click', () => {
    switchView('home');
    loadHomeFeed('Default');
  });
  
  document.getElementById('nav-home').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('home');
    loadHomeFeed('Default');
  });
  
  document.getElementById('nav-shorts').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('shorts');
    loadShortsFeed();
  });
  
  document.getElementById('nav-trending').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('home');
    loadHomeFeed('Default');
  });
  
  document.getElementById('nav-subscriptions').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('subscriptions');
    renderSubscriptionsPage();
  });
  
  document.getElementById('nav-library').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('library');
    renderLibraryPage();
  });
  
  document.getElementById('nav-history').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('history');
    renderHistoryPage();
  });
  
  document.getElementById('nav-settings').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('settings');
    syncSettingsPanel();
  });

  // Bottom Navigation clicks
  document.getElementById('bottom-nav-home').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('home');
    loadHomeFeed('Default');
  });
  
  document.getElementById('bottom-nav-shorts').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('shorts');
    loadShortsFeed();
  });
  
  document.getElementById('bottom-nav-subscriptions').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('subscriptions');
    renderSubscriptionsPage();
  });
  
  document.getElementById('bottom-nav-library').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('library');
    renderLibraryPage();
  });
  
  // Quick buttons
  document.getElementById('quick-settings-btn').addEventListener('click', () => {
    switchView('settings');
    syncSettingsPanel();
  });
  
  document.getElementById('quick-theme-btn').addEventListener('click', () => {
    const nextTheme = state.theme === 'light' ? 'default' : 'light';
    applyTheme(nextTheme);
    syncSettingsPanel();
    showToast(`Switched theme to ${nextTheme === 'light' ? 'Light' : 'Dark'}`, 'info');
  });
  
  // Category chips
  document.getElementById('trending-category-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.category-chip');
    if (!chip) return;
    
    document.querySelectorAll('.category-chip').forEach(el => el.classList.remove('active'));
    chip.classList.add('active');
    
    loadHomeFeed(chip.dataset.category);
  });
  
  // Back to home button
  document.getElementById('back-to-home-btn').addEventListener('click', () => {
    switchView('home');
    loadHomeFeed('Default');
  });
  
  // Sidebar menu toggle (collapsible on desktop, drawer on mobile)
  document.getElementById('menu-toggle-btn').addEventListener('click', () => {
    const sidebar = document.getElementById('app-sidebar');
    if (window.innerWidth > 768) {
      sidebar.classList.toggle('collapsed');
    } else {
      sidebar.classList.add('show');
    }
  });
  
  // Close menu if clicking outside sidebar on mobile
  document.addEventListener('click', (e) => {
    const sidebar = document.getElementById('app-sidebar');
    const toggle = document.getElementById('menu-toggle-btn');
    if (sidebar.classList.contains('show') && !sidebar.contains(e.target) && !toggle.contains(e.target)) {
      sidebar.classList.remove('show');
    }
  });
  
  // Search Form Submit
  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const query = document.getElementById('search-input').value;
    document.getElementById('search-suggestions').classList.add('hidden');
    performSearch(query);
  });
  
  // Search Autocomplete Real-Time Keyboard triggers
  const searchInput = document.getElementById('search-input');
  const searchWrapper = document.getElementById('search-input-wrapper');
  const searchIconLeft = document.getElementById('search-icon-left');

  searchInput.addEventListener('input', (e) => {
    const val = e.target.value;
    if (val && val.trim() !== '') {
      document.getElementById('clear-search-btn').classList.remove('hidden');
    } else {
      document.getElementById('clear-search-btn').classList.add('hidden');
    }
    loadSearchSuggestions(val);
  });
  
  searchInput.addEventListener('focus', (e) => {
    if (searchWrapper) searchWrapper.classList.add('focused');
    if (searchIconLeft) {
      searchIconLeft.classList.remove('hidden');
      lucide.createIcons({ element: searchWrapper });
    }
    loadSearchSuggestions(e.target.value);
  });

  searchInput.addEventListener('blur', () => {
    if (searchWrapper) searchWrapper.classList.remove('focused');
    if (searchIconLeft) {
      setTimeout(() => {
        if (document.activeElement !== searchInput) {
          searchIconLeft.classList.add('hidden');
        }
      }, 150);
    }
  });
  
  searchInput.addEventListener('keydown', (e) => {
    const suggestionsBox = document.getElementById('search-suggestions');
    if (!suggestionsBox || suggestionsBox.classList.contains('hidden')) return;
    
    const rows = suggestionsBox.querySelectorAll('.suggestion-row');
    if (rows.length === 0) return;
    
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.selectedSuggestionIndex++;
      if (state.selectedSuggestionIndex >= rows.length) {
        state.selectedSuggestionIndex = 0;
      }
      updateSuggestionsHighlight(rows);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.selectedSuggestionIndex--;
      if (state.selectedSuggestionIndex < 0) {
        state.selectedSuggestionIndex = rows.length - 1;
      }
      updateSuggestionsHighlight(rows);
    } else if (e.key === 'Enter') {
      if (state.selectedSuggestionIndex >= 0 && state.selectedSuggestionIndex < rows.length) {
        e.preventDefault();
        const activeRow = rows[state.selectedSuggestionIndex];
        const sugText = activeRow.querySelector('span').textContent;
        searchInput.value = sugText;
        suggestionsBox.classList.add('hidden');
        performSearch(sugText);
      }
    } else if (e.key === 'Escape') {
      suggestionsBox.classList.add('hidden');
    }
  });

  function updateSuggestionsHighlight(rows) {
    rows.forEach((row, idx) => {
      if (idx === state.selectedSuggestionIndex) {
        row.classList.add('selected');
        row.scrollIntoView({ block: 'nearest' });
      } else {
        row.classList.remove('selected');
      }
    });
  }
  
  // Clear search input button
  document.getElementById('clear-search-btn').addEventListener('click', () => {
    searchInput.value = '';
    searchInput.focus();
    document.getElementById('clear-search-btn').classList.add('hidden');
    document.getElementById('search-suggestions').classList.add('hidden');
  });
  
  // Close suggestions box if click outside search
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-bar-container')) {
      document.getElementById('search-suggestions').classList.add('hidden');
    }
  });
  
  // Description block Toggle
  document.getElementById('desc-toggle-btn').addEventListener('click', () => {
    const content = document.getElementById('player-description');
    const btn = document.getElementById('desc-toggle-btn');
    content.classList.toggle('expanded');
    btn.textContent = content.classList.contains('expanded') ? 'Show Less' : 'Show More';
  });
  
  // Comments Section toggle
  const toggleCommentsBtn = document.getElementById('toggle-comments-btn');
  const commentsCollapsible = document.getElementById('comments-collapsible');
  const toggleCommentsText = document.getElementById('toggle-comments-text');
  
  if (toggleCommentsBtn && commentsCollapsible && toggleCommentsText) {
    toggleCommentsBtn.addEventListener('click', () => {
      const isCollapsed = commentsCollapsible.classList.contains('collapsed');
      if (isCollapsed) {
        commentsCollapsible.classList.remove('collapsed');
        toggleCommentsBtn.classList.add('expanded');
        toggleCommentsText.textContent = 'Hide Comments';
      } else {
        commentsCollapsible.classList.add('collapsed');
        toggleCommentsBtn.classList.remove('expanded');
        const count = document.getElementById('comments-count').textContent || '0';
        toggleCommentsText.textContent = `Show Comments (${count})`;
      }
    });
  }
  
  // Player Actions: Likes, Subscribes, Playlist Saving
  document.getElementById('player-like-btn').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    btn.classList.toggle('active');

    const dislikeBtn = document.getElementById('player-dislike-btn');
    if (dislikeBtn) dislikeBtn.classList.remove('active');

    const likesEl = document.getElementById('player-likes');
    if (btn.classList.contains('active')) {
      showToast('Liked video', 'success');
      if (state.currentVideo && state.currentVideo.likeCount) {
        likesEl.textContent = formatCompact(state.currentVideo.likeCount + 1);
      } else {
        likesEl.textContent = '1';
      }
    } else {
      showToast('Unliked video', 'info');
      if (state.currentVideo && state.currentVideo.likeCount) {
        likesEl.textContent = formatCompact(state.currentVideo.likeCount);
      } else {
        likesEl.textContent = 'Like';
      }
    }
  });

  const dislikeBtn = document.getElementById('player-dislike-btn');
  if (dislikeBtn) {
    dislikeBtn.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.classList.toggle('active');

      const likeBtn = document.getElementById('player-like-btn');
      if (likeBtn && likeBtn.classList.contains('active')) {
        likeBtn.click(); // untoggle like
      }

      if (btn.classList.contains('active')) {
        showToast('Feedback submitted', 'info');
      }
    });
  }
  
  // Player Next Video Button
  document.getElementById('player-next-btn').addEventListener('click', () => {
    playNextVideo();
  });
  
  // Player Background Audio Button
  const bgAudioBtn = document.getElementById('player-bg-audio-btn');
  if (bgAudioBtn) {
    bgAudioBtn.addEventListener('click', () => {
      toggleBackgroundAudio();
    });
  }
  
  // Playlist Modal saves
  document.getElementById('player-playlist-btn').addEventListener('click', () => {
    if (!state.currentVideo) return;
    renderPlaylistModalList();
    document.getElementById('playlist-modal').classList.remove('hidden');
  });
  
  // Share Modal open
  document.getElementById('player-share-btn').addEventListener('click', () => {
    if (!state.currentVideo) return;
    openShareModal(state.currentVideo.videoId);
  });

  // Open in YouTube button
  document.getElementById('player-yt-btn').addEventListener('click', () => {
    if (!state.currentVideo) return;
    window.open(`https://www.youtube.com/watch?v=${state.currentVideo.videoId}`, '_blank');
  });
  
  document.getElementById('close-modal-btn').addEventListener('click', () => {
    document.getElementById('playlist-modal').classList.add('hidden');
  });
  
  // Modal background click closes modal
  document.getElementById('playlist-modal').addEventListener('click', (e) => {
    if (e.target.id === 'playlist-modal') {
      document.getElementById('playlist-modal').classList.add('hidden');
    }
  });
  
  // Quick Watch Later checkbox in modal
  document.getElementById('watch-later-checkbox').addEventListener('change', () => {
    if (!state.currentVideo) return;
    toggleWatchLater(state.currentVideo);
  });
  
  // Modal new playlist form
  document.getElementById('modal-create-playlist-btn').addEventListener('click', () => {
    const input = document.getElementById('modal-new-playlist-input');
    const name = input.value;
    if (name && name.trim() !== '') {
      createPlaylist(name);
      input.value = '';
      renderPlaylistModalList();
    }
  });
  

  
  // Subscribe buttons (both in Player and Channel views)
  document.getElementById('player-subscribe-btn').addEventListener('click', () => {
    const video = state.currentVideo;
    if (!video) return;
    
    const uploaderUrl = video.authorUrl || '';
    const channelId = video.authorId || uploaderUrl.split('/channel/')[1] || '';
    const avatar = video.authorThumbnails && video.authorThumbnails.length > 0 ? video.authorThumbnails[0].url : '';
    
    toggleSubscription(channelId, video.author, avatar, video.subCount);
  });
  
  document.getElementById('channel-subscribe-btn').addEventListener('click', () => {
    const chan = state.currentChannel;
    if (!chan) return;
    
    const avatar = chan.authorThumbnails && chan.authorThumbnails.length > 0 ? chan.authorThumbnails[0].url : '';
    toggleSubscription(chan.authorId, chan.author, avatar, chan.subCount);
  });
  
  // Library Actions: Create Playlist, Clear Watch Later
  document.getElementById('create-playlist-btn').addEventListener('click', () => {
    const name = prompt('Enter a name for the new playlist:');
    if (name) {
      createPlaylist(name);
    }
  });
  
  document.getElementById('clear-watch-later-btn').addEventListener('click', () => {
    if (confirm('Clear all videos in Watch Later?')) {
      state.watchLater = [];
      saveToStorage('puretube_watchlater', state.watchLater);
      showToast('Watch later list cleared', 'info');
      renderLibraryPage();
    }
  });
  
  // History Actions: Clear
  document.getElementById('clear-history-btn').addEventListener('click', () => {
    clearHistory();
  });
  
  // Subscriptions Actions: Refresh Feed, empty state discover button
  document.getElementById('refresh-subs-btn').addEventListener('click', () => {
    renderSubscriptionsPage();
    showToast('Feed refreshed', 'info');
  });
  
  document.getElementById('go-trending-btn').addEventListener('click', () => {
    switchView('home');
    loadHomeFeed('Default');
  });
  
  // Settings Actions: Test Server, fallbacks list clicks
  document.getElementById('test-instance-btn').addEventListener('click', async () => {
    const inputUrl = document.getElementById('settings-api-instance').value.trim();
    if (!inputUrl) return;
    
    const statusMsg = document.getElementById('instance-test-status');
    statusMsg.className = 'input-status-msg';
    statusMsg.textContent = 'Testing connection...';
    
    const t0 = performance.now();
    const ok = await testInstanceConnection(inputUrl);
    const t1 = performance.now();
    
    if (ok) {
      statusMsg.className = 'input-status-msg success';
      statusMsg.textContent = `Connected! Latency: ${Math.round(t1 - t0)}ms`;
      
      // Update active instance
      state.activeInstance = inputUrl;
      localStorage.setItem('puretube_instance', inputUrl);
      updateInstanceUI(new URL(inputUrl).hostname, 'online');
      showToast('Server connection successful', 'success');
    } else {
      statusMsg.className = 'input-status-msg error';
      statusMsg.textContent = 'Connection failed or timed out.';
      showToast('Failed to connect to the specified Invidious server', 'error');
    }
  });
  
  // Fallbacks Chips clicked in settings
  document.querySelectorAll('.fallback-server-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.getElementById('settings-api-instance').value = chip.dataset.url;
      document.getElementById('test-instance-btn').click();
    });
  });
  
  // Theme button selectors in settings
  document.querySelectorAll('.theme-select-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.theme);
      syncSettingsPanel();
    });
  });
  
  // Backup / Restore clicks in settings
  document.getElementById('export-data-btn').addEventListener('click', () => {
    exportData();
  });
  
  const importFile = document.getElementById('import-file-input');
  document.getElementById('import-data-btn').addEventListener('click', () => {
    importFile.click();
  });
  
  importFile.addEventListener('change', (e) => {
    importData(e.target.files[0]);
  });
  
  document.getElementById('wipe-history-btn').addEventListener('click', () => {
    if (confirm('Clear watch history?')) {
      clearHistory();
    }
  });
  
  document.getElementById('wipe-all-btn').addEventListener('click', () => {
    resetAppData();
  });
  
  // Clicking sidebar API status triggers connection refresh
  document.getElementById('api-status-btn').addEventListener('click', () => {
    initAPIInstance();
  });

  // Comments Sorting Dropdown toggle
  const sortBtn = document.getElementById('sort-comments-btn');
  const sortMenu = document.getElementById('sort-menu');
  if (sortBtn && sortMenu) {
    sortBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sortMenu.classList.toggle('hidden');
    });
    
    // Clicking option triggers sort and re-load
    sortMenu.addEventListener('click', (e) => {
      const opt = e.target.closest('.sort-option');
      if (!opt) return;
      
      state.activeCommentSort = opt.dataset.sort;
      sortMenu.classList.add('hidden');
      if (state.currentVideo) {
        loadComments(state.currentVideo.videoId);
      }
    });
    
    // Click outside closes sort menu
    document.addEventListener('click', () => {
      sortMenu.classList.add('hidden');
    });
  }
  
  // Comment field interaction
  const commentInput = document.getElementById('comment-input-field');
  const commentBar = document.getElementById('comment-buttons-bar');
  const cancelComment = document.getElementById('cancel-comment-btn');
  const submitComment = document.getElementById('submit-comment-btn');
  
  if (commentInput && commentBar && cancelComment && submitComment) {
    commentInput.addEventListener('focus', () => {
      commentBar.classList.remove('hidden');
    });
    
    commentInput.addEventListener('input', () => {
      const val = commentInput.value.trim();
      submitComment.disabled = (val.length === 0);
    });
    
    cancelComment.addEventListener('click', () => {
      commentInput.value = '';
      submitComment.disabled = true;
      commentBar.classList.add('hidden');
    });
    
    submitComment.addEventListener('click', () => {
      const text = commentInput.value.trim();
      if (text.length === 0 || !state.currentVideo) return;
      
      const videoId = state.currentVideo.videoId;
      
      const newComment = {
        author: "You (Offline)",
        content: text,
        contentHtml: escapeHTML(text).replace(/\n/g, '<br>'),
        publishedText: "Just now",
        likeCount: 0,
        authorThumbnails: [{ url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E" }],
        authorIsChannelOwner: false,
        isLocal: true,
        timestamp: Date.now()
      };
      
      if (!state.localComments[videoId]) {
        state.localComments[videoId] = [];
      }
      state.localComments[videoId].unshift(newComment);
      
      // Save local comments to LocalStorage
      localStorage.setItem('puretube_local_comments', JSON.stringify(state.localComments));
      
      // Clear & Close
      commentInput.value = '';
      submitComment.disabled = true;
      commentBar.classList.add('hidden');
      
      // Reload comments list
      loadComments(videoId);
      showToast('Comment posted offline', 'success');
    });
  }

  // Channel navigation tabs toggle
  const tabVideos = document.getElementById('channel-tab-videos');
  const tabAbout = document.getElementById('channel-tab-about');
  const contentVideos = document.getElementById('channel-content-videos');
  const contentAbout = document.getElementById('channel-content-about');
  
  if (tabVideos && tabAbout && contentVideos && contentAbout) {
    tabVideos.addEventListener('click', () => {
      tabVideos.classList.add('active');
      tabAbout.classList.remove('active');
      contentVideos.classList.remove('hidden');
      contentAbout.classList.add('hidden');
    });
    
    tabAbout.addEventListener('click', () => {
      tabAbout.classList.add('active');
      tabVideos.classList.remove('active');
      contentAbout.classList.remove('hidden');
      contentVideos.classList.add('hidden');
    });
  }
  
  // Global Keyboard Shortcuts (Space/K for Play, Arrows for Volume like Youtube)
  document.addEventListener('keydown', (e) => {
    // Only trigger if in player view or shorts view
    if (state.currentView !== 'player' && state.currentView !== 'shorts') return;
    
    // Skip if the user is typing in an input or textarea
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
      return;
    }
    
    const iframe = document.getElementById('video-iframe');
    if (!iframe) return;
    
    let handled = false;
    
    switch (e.key.toLowerCase()) {
      case ' ':
      case 'k':
        if (state.currentView === 'shorts') {
          toggleActiveShortPlayback();
        } else {
          // Play / Pause
          state.playing = !state.playing;
          const playCmd = state.playing ? 'playVideo' : 'pauseVideo';
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: playCmd, args: [] }), '*');
          
          // Sync silent audio loop to maintain background playback authorization
          const bgAudio = document.getElementById('bg-audio-player');
          if (bgAudio) {
            if (state.playing) {
              bgAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
              bgAudio.loop = true;
              bgAudio.volume = 0;
              bgAudio.play().catch(err => {});
            } else {
              bgAudio.pause();
            }
          }
          
          showPlayerHUD(state.playing ? 'play' : 'pause');
          updatePlayPauseIcon();
        }
        handled = true;
        break;
        
      case 'arrowdown':
        if (state.currentView === 'shorts') {
          scrollShort(1);
        } else {
          // Volume Down
          state.volume = Math.max(0, state.volume - 5);
          localStorage.setItem('puretube_volume', state.volume);
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [state.volume] }), '*');
          if (state.muted) {
            state.muted = false;
            localStorage.setItem('puretube_muted', 'false');
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unmute', args: [] }), '*');
          }
          showPlayerHUD('volume', state.volume);
          updateVolumeControlsUI();
        }
        handled = true;
        break;
        
      case 'arrowup':
        if (state.currentView === 'shorts') {
          scrollShort(-1);
        } else {
          // Volume Up
          state.volume = Math.min(100, state.volume + 5);
          localStorage.setItem('puretube_volume', state.volume);
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [state.volume] }), '*');
          if (state.muted) {
            state.muted = false;
            localStorage.setItem('puretube_muted', 'false');
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unmute', args: [] }), '*');
          }
          showPlayerHUD('volume', state.volume);
          updateVolumeControlsUI();
        }
        handled = true;
        break;
        
      case 'm':
        // Mute toggle
        state.muted = !state.muted;
        localStorage.setItem('puretube_muted', state.muted);
        const muteCmd = state.muted ? 'mute' : 'unmute';
        iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: muteCmd, args: [] }), '*');
        showPlayerHUD(state.muted ? 'mute' : 'volume', state.volume);
        updateVolumeControlsUI();
        handled = true;
        break;
        
      case 'f':
        // Fullscreen toggle
        togglePlayerFullscreen();
        handled = true;
        break;

      case 't':
        // Theater Mode toggle
        toggleTheaterMode();
        handled = true;
        break;
    }
    
    if (handled) {
      e.preventDefault();
    }
  });
}

/* ==========================================================================
   Helper Utilities
   ========================================================================== */

function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, 
    tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag)
  );
}

function formatDuration(sec) {
  if (!sec || sec <= 0) return '0:00';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  
  let ret = '';
  if (hrs > 0) {
    ret += hrs + ':' + (mins < 10 ? '0' : '');
  }
  ret += mins + ':' + (secs < 10 ? '0' : '') + secs;
  return ret;
}

function formatViews(num) {
  if (!num) return '0 views';
  return formatCompact(num) + ' views';
}

function formatCompact(num) {
  if (!num) return '0';
  if (num >= 1e9) {
    return (num / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  }
  if (num >= 1e6) {
    return (num / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  }
  if (num >= 1e3) {
    return (num / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return num.toString();
}

// Custom Toast notification drawer
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let icon = 'info';
  if (type === 'success') icon = 'check-circle';
  if (type === 'error') icon = 'alert-triangle';
  
  toast.innerHTML = `<i data-lucide="${icon}"></i><span>${escapeHTML(message)}</span>`;
  container.appendChild(toast);
  
  lucide.createIcons({ element: toast });
  
  // Slide out and remove
  setTimeout(() => {
    toast.style.animation = 'slideInRight 0.3s reverse forwards';
    setTimeout(() => {
      if (toast.parentNode) {
        container.removeChild(toast);
      }
    }, 300);
  }, 3500);
}

// Gorgeous Visual player HUD overlay in the center of the video player
function showPlayerHUD(type, value) {
  const container = document.querySelector('.player-container');
  if (!container) return;
  
  const existing = document.getElementById('player-hud');
  if (existing) {
    existing.remove();
  }
  
  const hud = document.createElement('div');
  hud.id = 'player-hud';
  hud.className = 'player-hud-overlay';
  
  let iconName = 'volume-2';
  let text = '';
  
  if (type === 'play') {
    iconName = 'play';
    text = 'Play';
  } else if (type === 'pause') {
    iconName = 'pause';
    text = 'Pause';
  } else if (type === 'mute') {
    iconName = 'volume-x';
    text = 'Mute';
  } else if (type === 'volume') {
    if (value === 0) iconName = 'volume-x';
    else if (value < 40) iconName = 'volume';
    else if (value < 75) iconName = 'volume-1';
    else iconName = 'volume-2';
    text = `${value}%`;
  } else if (type === 'seek-forward') {
    iconName = 'fast-forward';
    text = `+${value}s`;
  } else if (type === 'seek-backward') {
    iconName = 'rewind';
    text = `-${value}s`;
  }
  
  hud.innerHTML = `<i data-lucide="${iconName}"></i><span>${text}</span>`;
  container.appendChild(hud);
  
  lucide.createIcons({ element: hud });
  
  setTimeout(() => {
    hud.classList.add('fade-out');
    setTimeout(() => {
      if (hud.parentNode) {
        hud.remove();
      }
    }, 200);
  }, 800);
}

// HTML5 Fullscreen helper for the entire video player area (matching YouTube)
function togglePlayerFullscreen() {
  const wrapper = document.querySelector('.video-wrapper');
  if (!wrapper) return;
  
  if (!document.fullscreenElement) {
    wrapper.requestFullscreen()
      .then(() => {
        showToast('Entered Fullscreen', 'info');
      })
      .catch(() => {
        showToast('Fullscreen not supported on this browser', 'error');
      });
  } else {
    document.exitFullscreen()
      .then(() => {
        showToast('Exited Fullscreen', 'info');
      });
  }
}

// Play Next recommended video (autoplay queue or Next button)
function playNextVideo() {
  const relatedContainer = document.getElementById('related-videos-container');
  if (!relatedContainer) return;
  
  const firstRelated = relatedContainer.querySelector('.video-row-item');
  if (firstRelated) {
    firstRelated.click();
    showToast('Loading next video...', 'info');
  } else {
    showToast('No more recommended videos in the queue', 'info');
  }
}

// Receive state events from secure youtube-nocookie.com iframe player API
window.addEventListener('message', (event) => {
  try {
    const data = JSON.parse(event.data);
    
    // YouTube's postMessage sends infoDelivery for info state updates (1: Playing, 2: Paused, 0: Ended)
    if (data.event === 'infoDelivery' && data.info) {
      if (data.info.currentTime !== undefined) {
        state.lastCurrentTime = data.info.currentTime;
      }
      if (data.info.playerState !== undefined) {
        const stateCode = data.info.playerState;
        if (stateCode === 1) { // Playing
          state.playing = true;
          updatePlayPauseIcon();
        } else if (stateCode === 2) { // Paused
          state.playing = false;
          updatePlayPauseIcon();
        } else if (stateCode === 0) { // Ended
          state.playing = false;
          updatePlayPauseIcon();
          onVideoEnded();
        }
      }
    }
  } catch (e) {
    // Silent fail on non-JSON messages
  }
});

// Triggered when the current video ends
function onVideoEnded() {
  const toggle = document.getElementById('autoplay-toggle');
  const isAutoplay = toggle ? toggle.checked : true;
  
  if (isAutoplay) {
    showToast('Video ended. Autoplay next video in 3 seconds...', 'info');
    setTimeout(() => {
      // Confirm we are still on the player view before changing video
      if (state.currentView === 'player') {
        playNextVideo();
      }
    }, 3000);
  }
}

/* ==========================================================================
   Background Playback & Lock Screen Media Session Functions
   ========================================================================== */

function switchToBackgroundAudio() {
  const bgAudio = document.getElementById('bg-audio-player');
  const iframe = document.getElementById('video-iframe');
  const bgAudioBtn = document.getElementById('player-bg-audio-btn');
  const bgText = document.getElementById('player-bg-audio-text');
  
  if (!bgAudio) return;
  if (state.bgPlaying) return;
  
  const data = state.currentStreamsData;
  if (!data) {
    showToast('Streaming data not fully loaded yet. Wait a second!', 'warning');
    return;
  }
  
  let streamUrl = '';
  const audios = data.audioStreams || [];
  if (audios.length > 0) {
    streamUrl = audios[0].url;
  } else {
    const videos = data.videoStreams || [];
    const playableVideo = videos.find(v => v.videoOnly === false) || videos[0];
    if (playableVideo) {
      streamUrl = playableVideo.url;
    }
  }
  
  if (!streamUrl) {
    showToast('No playable audio stream found for this video', 'error');
    return;
  }
  
  if (streamUrl.startsWith('/')) {
    streamUrl = state.activeInstance + streamUrl;
  }
  
  // Pause iframe
  if (iframe) {
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
  }
  state.playing = false;
  updatePlayPauseIcon();
  
  const startTime = state.lastCurrentTime || 0;
  bgAudio.src = streamUrl;
  bgAudio.currentTime = startTime;
  bgAudio.volume = state.volume / 100;
  bgAudio.muted = state.muted;
  
  bgAudio.play()
    .then(() => {
      state.bgPlaying = true;
      if (bgAudioBtn) {
        bgAudioBtn.classList.add('active');
        if (bgText) bgText.textContent = 'Playing in BG';
        bgAudioBtn.innerHTML = '<i data-lucide="headphones"></i><span id="player-bg-audio-text">Playing in BG</span>';
        lucide.createIcons({ element: bgAudioBtn });
      }
      showToast('Automatic background playback activated 🎧', 'success');
      
      setupBgAudioEventListeners(bgAudio);
      setupMediaSession();
    })
    .catch(err => {
      console.error('Background play activation failed:', err);
      showToast('Background play failed to start', 'error');
    });
}

function switchToVideoPlayer() {
  const bgAudio = document.getElementById('bg-audio-player');
  const iframe = document.getElementById('video-iframe');
  const bgAudioBtn = document.getElementById('player-bg-audio-btn');
  const bgText = document.getElementById('player-bg-audio-text');
  
  if (!bgAudio || !state.bgPlaying) return;
  
  const time = bgAudio.currentTime || 0;
  bgAudio.pause();
  bgAudio.src = '';
  
  state.bgPlaying = false;
  
  if (bgAudioBtn) {
    bgAudioBtn.classList.remove('active');
    if (bgText) bgText.textContent = 'Background Play';
    bgAudioBtn.innerHTML = '<i data-lucide="headphones"></i><span id="player-bg-audio-text">Background Play</span>';
    lucide.createIcons({ element: bgAudioBtn });
  }
  
  if (iframe) {
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [time, true] }), '*');
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
  }
  state.playing = true;
  updatePlayPauseIcon();
  showToast('Switched back to video playback', 'success');
  
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = "paused";
  }
}

function toggleBackgroundAudio() {
  if (state.bgPlaying) {
    switchToVideoPlayer();
  } else {
    switchToBackgroundAudio();
  }
}

function setupBgAudioEventListeners(bgAudio) {
  bgAudio.onended = () => {
    onVideoEnded();
  };
  bgAudio.ontimeupdate = () => {
    state.lastCurrentTime = bgAudio.currentTime;
  };
}

function setupMediaSession() {
  if ('mediaSession' in navigator && state.currentVideo) {
    const video = state.currentVideo;
    
    let artworkUrl = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 24 24" fill="none" stroke="%23333" stroke-width="1"%3E%3Crect width="20" height="12" x="2" y="3" rx="2"/%3E%3C/svg%3E';
    if (video.videoThumbnails && video.videoThumbnails.length > 0) {
      const high = video.videoThumbnails.find(t => t.quality === 'high' || t.quality === 'medium');
      artworkUrl = high ? high.url : video.videoThumbnails[0].url;
    }
    if (artworkUrl.startsWith('/')) {
      artworkUrl = state.activeInstance + artworkUrl;
    }
    
    navigator.mediaSession.metadata = new MediaMetadata({
      title: video.title,
      artist: video.author,
      album: 'PureTube Client',
      artwork: [
        { src: artworkUrl, sizes: '512x512', type: 'image/jpeg' }
      ]
    });
    
    navigator.mediaSession.playbackState = "playing";
    
    navigator.mediaSession.setActionHandler('play', () => {
      const bgAudio = document.getElementById('bg-audio-player');
      if (bgAudio) {
        bgAudio.play();
        navigator.mediaSession.playbackState = "playing";
      }
    });
    
    navigator.mediaSession.setActionHandler('pause', () => {
      const bgAudio = document.getElementById('bg-audio-player');
      if (bgAudio) {
        bgAudio.pause();
        navigator.mediaSession.playbackState = "paused";
      }
    });
    
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      playNextVideo();
    });
  }
}

/* ==========================================================================
   Custom Playback Controls Bar Setup & Helper Functions
   ========================================================================== */

let globalShowControls = () => {};

function setupCustomControls() {
  const playBtn = document.getElementById('ctrl-play-btn');
  const nextBtn = document.getElementById('ctrl-next-btn');
  const volumeBtn = document.getElementById('ctrl-volume-btn');
  const volumeSlider = document.getElementById('ctrl-volume-slider');
  const fullscreenBtn = document.getElementById('ctrl-fullscreen-btn');
  const playerContainer = document.querySelector('.player-container');
  const iframe = document.getElementById('video-iframe');

  if (!playBtn || !nextBtn || !volumeBtn || !volumeSlider || !fullscreenBtn || !playerContainer) return;

  // Toggle Play / Pause
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!iframe) return;
    state.playing = !state.playing;
    const playCmd = state.playing ? 'playVideo' : 'pauseVideo';
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: playCmd, args: [] }), '*');
    
    // Sync silent audio loop to maintain background playback authorization
    const bgAudio = document.getElementById('bg-audio-player');
    if (bgAudio) {
      if (state.playing) {
        bgAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        bgAudio.loop = true;
        bgAudio.volume = 0;
        bgAudio.play().catch(err => {});
      } else {
        bgAudio.pause();
      }
    }
    
    showPlayerHUD(state.playing ? 'play' : 'pause');
    updatePlayPauseIcon();
    showControls();
  });

  // Next Video
  nextBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    playNextVideo();
  });

  // Toggle Mute
  volumeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.muted = !state.muted;
    localStorage.setItem('puretube_muted', state.muted);
    
    const bgAudio = document.getElementById('bg-audio-player');
    if (bgAudio) {
      bgAudio.muted = state.muted;
    }
    
    if (!iframe) return;
    const muteCmd = state.muted ? 'mute' : 'unmute';
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: muteCmd, args: [] }), '*');
    showPlayerHUD(state.muted ? 'mute' : 'volume', state.volume);
    updateVolumeControlsUI();
    showControls();
  });

  // Adjust Volume
  const handleVolumeInput = (e) => {
    state.volume = parseInt(volumeSlider.value);
    localStorage.setItem('puretube_volume', state.volume);
    
    const bgAudio = document.getElementById('bg-audio-player');
    if (bgAudio) {
      bgAudio.volume = state.volume / 100;
      if (state.muted) {
        bgAudio.muted = false;
      }
    }
    
    if (iframe) {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [state.volume] }), '*');
      if (state.muted) {
        state.muted = false;
        localStorage.setItem('puretube_muted', 'false');
        iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unmute', args: [] }), '*');
      }
    }
    updateVolumeControlsUI();
    showControls();
  };

  volumeSlider.addEventListener('input', handleVolumeInput);
  volumeSlider.addEventListener('change', handleVolumeInput);

  // Expand volume slider active class on interaction
  volumeSlider.addEventListener('mousedown', () => volumeSlider.classList.add('active'));
  volumeSlider.addEventListener('mouseup', () => volumeSlider.classList.remove('active'));
  volumeSlider.addEventListener('touchstart', () => volumeSlider.classList.add('active'));
  volumeSlider.addEventListener('touchend', () => volumeSlider.classList.remove('active'));

  // Toggle Fullscreen
  fullscreenBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlayerFullscreen();
  });

  // Toggle Theater Mode
  const theaterBtn = document.getElementById('ctrl-theater-btn');
  if (theaterBtn) {
    theaterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleTheaterMode();
    });
  }

  // Idle mouse detection to auto-fade controls
  let controlsTimeout;
  
  function showControls() {
    playerContainer.classList.add('show-controls');
    clearTimeout(controlsTimeout);
    
    // Hide controls after 3 seconds of inactivity, but ONLY if the video is playing
    if (state.playing) {
      controlsTimeout = setTimeout(() => {
        if (state.playing && state.currentView === 'player') {
          playerContainer.classList.remove('show-controls');
        }
      }, 3000);
    }
  }

  // Register mouse hooks on player
  playerContainer.addEventListener('mousemove', showControls);
  playerContainer.addEventListener('mouseenter', showControls);
  playerContainer.addEventListener('mouseleave', () => {
    clearTimeout(controlsTimeout);
    if (state.playing) {
      playerContainer.classList.remove('show-controls');
    }
  });
  
  // Double-tap to seek (10s back/forward) & Single-tap to toggle controls on mobile
  let lastTap = 0;
  playerContainer.addEventListener('click', (e) => {
    if (e.target.closest('.player-controls-bar') || e.target.closest('.speed-menu') || e.target.closest('.video-dropdown-menu')) {
      return;
    }
    
    const now = Date.now();
    const DOUBLE_PRESS_DELAY = 300;
    
    if (now - lastTap < DOUBLE_PRESS_DELAY) {
      // Double tap detected!
      const rect = playerContainer.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const width = rect.width;
      
      if (clickX < width / 2) {
        seekRelative(-10);
      } else {
        seekRelative(10);
      }
      e.preventDefault();
    } else {
      // Single tap
      if (window.innerWidth <= 768) {
        if (playerContainer.classList.contains('show-controls')) {
          playerContainer.classList.remove('show-controls');
        } else {
          showControls();
        }
      } else {
        // Desktop: wait to check for double click
        setTimeout(() => {
          if (Date.now() - lastTap >= DOUBLE_PRESS_DELAY) {
            playBtn.click();
          }
        }, DOUBLE_PRESS_DELAY);
      }
    }
    lastTap = now;
  });

  // Relative seeking with visual HUD overlay
  function seekRelative(seconds) {
    if (!iframe || state.lastCurrentTime === undefined) return;
    const newTime = Math.max(0, state.lastCurrentTime + seconds);
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [newTime, true] }), '*');
    state.lastCurrentTime = newTime;
    showPlayerHUD(seconds > 0 ? 'seek-forward' : 'seek-backward', Math.abs(seconds));
  }

  // Swipe down on mobile player to minimize it
  let touchStartY = 0;
  let touchStartX = 0;
  playerContainer.addEventListener('touchstart', (e) => {
    touchStartY = e.touches[0].clientY;
    touchStartX = e.touches[0].clientX;
  }, { passive: true });
  
  playerContainer.addEventListener('touchend', (e) => {
    const touchEndY = e.changedTouches[0].clientY;
    const touchEndX = e.changedTouches[0].clientX;
    const diffY = touchEndY - touchStartY;
    const diffX = touchEndX - touchStartX;
    
    if (diffY > 100 && Math.abs(diffY) > Math.abs(diffX)) {
      switchView('home');
      showToast('Player minimized', 'info');
    }
  }, { passive: true });

  // Expose controls display trigger globally
  globalShowControls = showControls;
}

function syncCustomControlsUI() {
  updatePlayPauseIcon();
  updateVolumeControlsUI();
}

function updatePlayPauseIcon() {
  const playBtn = document.getElementById('ctrl-play-btn');
  if (!playBtn) return;

  const icon = playBtn.querySelector('i');
  if (icon) {
    icon.setAttribute('data-lucide', state.playing ? 'pause' : 'play');
    lucide.createIcons({ element: playBtn });
  }
}

function updateVolumeControlsUI() {
  const volumeBtn = document.getElementById('ctrl-volume-btn');
  const volumeSlider = document.getElementById('ctrl-volume-slider');
  if (!volumeBtn || !volumeSlider) return;

  // Sync range slider value
  volumeSlider.value = state.muted ? 0 : state.volume;

  const icon = volumeBtn.querySelector('i');
  if (icon) {
    let iconName = 'volume-2';
    if (state.muted || state.volume === 0) {
      iconName = 'volume-x';
    } else if (state.volume < 40) {
      iconName = 'volume';
    } else if (state.volume < 75) {
      iconName = 'volume-1';
    }
    
    icon.setAttribute('data-lucide', iconName);
    lucide.createIcons({ element: volumeBtn });
  }
}

function toggleTheaterMode() {
  const playerView = document.getElementById('view-player');
  if (!playerView) return;

  state.theaterMode = !state.theaterMode;
  localStorage.setItem('puretube_theater', state.theaterMode);

  if (state.theaterMode) {
    playerView.classList.add('theater-mode');
    showToast('Entered Theater Mode', 'info');
  } else {
    playerView.classList.remove('theater-mode');
    showToast('Exited Theater Mode', 'info');
  }
}

function setupMiniPlayerControls() {
  const miniBar = document.getElementById('mini-now-playing');
  const playBtn = document.getElementById('mini-np-play-btn');
  const nextBtn = document.getElementById('mini-np-next-btn');
  const prevBtn = document.getElementById('mini-np-prev-btn');
  const openBtn = document.getElementById('mini-np-open-btn');
  const closeBtn = document.getElementById('mini-np-close-btn');
  const iframe = document.getElementById('video-iframe');

  if (!miniBar || !playBtn || !nextBtn || !openBtn || !closeBtn || !iframe) return;

  // Mini Play/Pause Toggle
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.playing = !state.playing;
    const playCmd = state.playing ? 'playVideo' : 'pauseVideo';
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: playCmd, args: [] }), '*');
    
    // Sync silent audio loop to maintain background playback authorization
    const bgAudio = document.getElementById('bg-audio-player');
    if (bgAudio) {
      if (state.playing) {
        bgAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        bgAudio.loop = true;
        bgAudio.volume = 0;
        bgAudio.play().catch(err => {});
      } else {
        bgAudio.pause();
      }
    }
    
    // Update play icons in custom controls and miniplayer
    updatePlayPauseIcon();
    
    const icon = playBtn.querySelector('i');
    if (icon) {
      icon.setAttribute('data-lucide', state.playing ? 'pause' : 'play');
      lucide.createIcons({ element: playBtn });
    }
    
    showToast(state.playing ? 'Resumed video' : 'Paused video', 'info');
  });

  // Mini Skip Next
  nextBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    playNextVideo();
  });

  // Mini Previous (Restarts current video)
  if (prevBtn) {
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [0, true] }), '*');
      showToast('Restarted video', 'info');
    });
  }

  // Mini Open (Restore Full Player Page)
  openBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    switchView('player');
  });

  // Mini Close (Kill active playback stream)
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    killActivePlayback();
  });
  
  // Click on text info opens player page
  const npInfo = document.querySelector('.mini-np-info');
  if (npInfo) {
    npInfo.addEventListener('click', () => {
      switchView('player');
    });
  }
}

function syncMiniPlayerUI() {
  const miniBar = document.getElementById('mini-now-playing');
  if (!miniBar) return;

  if (state.currentVideo && state.currentView !== 'player') {
    miniBar.classList.remove('hidden');
    
    // Update text
    document.getElementById('mini-np-title').textContent = state.currentVideo.title;
    document.getElementById('mini-np-channel').textContent = state.currentVideo.author;
    
    // Update thumbnail
    const thumbEl = document.getElementById('mini-np-thumb');
    let thumbUrl = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="%23333" stroke-width="1"%3E%3Crect width="20" height="12" x="2" y="3" rx="2"/%3E%3C/svg%3E';
    if (state.currentVideo.videoThumbnails && state.currentVideo.videoThumbnails.length > 0) {
      thumbUrl = state.currentVideo.videoThumbnails[0].url;
    }
    if (thumbUrl.startsWith('/')) {
      thumbUrl = state.activeInstance + thumbUrl;
    }
    thumbEl.src = thumbUrl;
    
    // Update play button icon in mini bar
    const playBtn = document.getElementById('mini-np-play-btn');
    const icon = playBtn.querySelector('i');
    if (icon) {
      icon.setAttribute('data-lucide', state.playing ? 'pause' : 'play');
      lucide.createIcons({ element: playBtn });
    }
  } else {
    miniBar.classList.add('hidden');
  }
}

function killActivePlayback() {
  const iframe = document.getElementById('video-iframe');
  if (iframe) iframe.src = ''; // stop playback completely
  
  state.currentVideo = null;
  state.playing = false;
  
  const miniBar = document.getElementById('mini-now-playing');
  if (miniBar) miniBar.classList.add('hidden');
  
  showToast('Playback stopped', 'info');
}

/* ==========================================================================
   Three-Dots Dropdown Options Menu on Video Cards
   ========================================================================== */
function toggleCardDropdownMenu(card, video, menuBtn) {
  // Close any existing menus
  closeAllDropdownMenus();
  
  // Set button active class
  menuBtn.classList.add('active');
  
  const dropdown = document.createElement('div');
  dropdown.className = 'video-dropdown-menu';
  
  const isWL = state.watchLater.some(v => v.videoId === video.videoId);
  const wlText = isWL ? 'Remove from Watch Later' : 'Save to Watch Later';
  const wlIcon = isWL ? 'clock-off' : 'clock';
  
  dropdown.innerHTML = `
    <button type="button" class="dropdown-item wl-option">
      <i data-lucide="${wlIcon}"></i>
      <span>${wlText}</span>
    </button>
    <button type="button" class="dropdown-item pl-option">
      <i data-lucide="plus-square"></i>
      <span>Save to Playlist</span>
    </button>
    <button type="button" class="dropdown-item share-option">
      <i data-lucide="share-2"></i>
      <span>Share video</span>
    </button>
    <button type="button" class="dropdown-item yt-option">
      <i data-lucide="external-link"></i>
      <span>Open on YouTube</span>
    </button>
  `;
  
  // Wire options
  dropdown.querySelector('.wl-option').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleWatchLater(video);
    closeAllDropdownMenus();
  });
  
  dropdown.querySelector('.pl-option').addEventListener('click', (e) => {
    e.stopPropagation();
    state.currentVideo = video;
    renderPlaylistModalList();
    document.getElementById('playlist-modal').classList.remove('hidden');
    closeAllDropdownMenus();
  });
  
  dropdown.querySelector('.share-option').addEventListener('click', (e) => {
    e.stopPropagation();
    state.currentVideo = video;
    openShareModal(video.videoId);
    closeAllDropdownMenus();
  });
  
  dropdown.querySelector('.yt-option').addEventListener('click', (e) => {
    e.stopPropagation();
    window.open(`https://www.youtube.com/watch?v=${video.videoId}`, '_blank');
    closeAllDropdownMenus();
  });
  
  card.querySelector('.card-details').appendChild(dropdown);
  lucide.createIcons({ element: dropdown });
  
  // Prevent document click handler from instantly closing it
  setTimeout(() => {
    document.addEventListener('click', closeMenuOnOuterClick);
  }, 50);
}

function closeAllDropdownMenus() {
  document.querySelectorAll('.video-dropdown-menu').forEach(el => el.remove());
  document.querySelectorAll('.card-menu-btn').forEach(btn => btn.classList.remove('active'));
  document.removeEventListener('click', closeMenuOnOuterClick);
}

function closeMenuOnOuterClick(e) {
  if (!e.target.closest('.video-dropdown-menu') && !e.target.closest('.card-menu-btn')) {
    closeAllDropdownMenus();
  }
}

/* ==========================================================================
   Shorts Feed Navigation & Autoplay Observer
   ========================================================================== */
async function loadShortsFeed() {
  const container = document.getElementById('shorts-container');
  const loader = document.getElementById('shorts-loader');
  
  container.innerHTML = '';
  loader.classList.remove('hidden');
  
  try {
    // Search for `#shorts` videos
    const searchUrl = `${state.activeInstance}/api/v1/search?q=shorts&filter=videos&limit=25`;
    const res = await fetch(searchUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Shorts fetch failed');
    const data = await res.json();
    
    loader.classList.add('hidden');
    
    // Filter videos with length <= 90 seconds (to capture shorts)
    const shorts = data.filter(item => item.type === 'video' && item.lengthSeconds && item.lengthSeconds <= 90);
    
    if (shorts.length === 0) {
      container.innerHTML = `<div class="empty-state-panel glass-panel" style="margin: auto;">
                              <i data-lucide="zap-off" class="empty-icon"></i>
                              <h3>No Shorts Available</h3>
                              <p>We couldn't find any short-form videos on this server instance. Try switching servers.</p>
                            </div>`;
      lucide.createIcons({ element: container });
      return;
    }
    
    state.shortsList = shorts;
    state.currentShortIndex = 0;
    
    shorts.forEach((short, idx) => {
      container.appendChild(createShortCard(short, idx));
    });
    
    // Initialize Intersection Observer to autoplay active short
    setupShortsObserver();
  } catch (error) {
    loader.classList.add('hidden');
    container.innerHTML = `<div class="empty-state-panel glass-panel" style="margin: auto;">
                            <i data-lucide="alert-triangle" class="empty-icon"></i>
                            <h3>Shorts Load Error</h3>
                            <p>Something went wrong while retrieving vertical shorts. Check settings.</p>
                          </div>`;
    lucide.createIcons({ element: container });
  }
}

let shortsObserver = null;
function setupShortsObserver() {
  if (shortsObserver) {
    shortsObserver.disconnect();
  }
  
  const options = {
    root: document.getElementById('shorts-container'),
    rootMargin: '0px',
    threshold: 0.6 // visible when 60% of card is in container view
  };
  
  shortsObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      const idx = parseInt(entry.target.dataset.index);
      const iframeContainer = entry.target.querySelector('.short-player-container');
      
      if (entry.isIntersecting) {
        state.currentShortIndex = idx;
        
        // Autoplay visible iframe
        const video = state.shortsList[idx];
        const videoId = video.videoId;
        const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&loop=1&playlist=${videoId}&rel=0&modestbranding=1&controls=0&enablejsapi=1`;
        
        // Find if iframe already exists, else create one
        let iframe = iframeContainer.querySelector('iframe');
        if (!iframe) {
          iframeContainer.innerHTML = `<iframe src="${embedUrl}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
        } else if (iframe.src !== embedUrl) {
          iframe.src = embedUrl;
        }
        
        // Highlight active card
        document.querySelectorAll('.short-item-layout').forEach(el => el.classList.remove('active-short'));
        entry.target.classList.add('active-short');
      } else {
        // Stop non-visible iframe
        iframeContainer.innerHTML = '';
      }
    });
  }, options);
  
  document.querySelectorAll('.short-item-layout').forEach(el => {
    shortsObserver.observe(el);
  });
}

function createShortCard(video, index) {
  const wrapper = document.createElement('div');
  wrapper.className = 'short-item-layout';
  wrapper.dataset.index = index;
  wrapper.dataset.videoId = video.videoId;
  
  const title = escapeHTML(video.title);
  const author = escapeHTML(video.author);
  const channelId = video.authorId || '';
  
  // Subscribed status
  const isSubscribed = state.subscriptions[channelId] ? 'subscribed' : '';
  const subBtnText = isSubscribed ? 'Subscribed' : 'Subscribe';
  
  // Like status (mocked or saved offline)
  const isLiked = state.history.some(h => h.videoId === video.videoId && h.liked) ? 'active' : '';
  const likeCount = video.viewCount ? formatCompact(Math.floor(video.viewCount / 100)) : 'Like'; // estimate like count from views
  
  // Find author avatar
  let avatarUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/%3E%3C/svg%3E";
  if (video.authorThumbnails && video.authorThumbnails.length > 0) {
    avatarUrl = video.authorThumbnails[0].url;
  }
  if (avatarUrl.startsWith('/')) {
    avatarUrl = state.activeInstance + avatarUrl;
  }
  
  wrapper.innerHTML = `
    <div class="short-card-wrapper">
      <div class="short-player-container">
        <!-- Iframe injected via intersection observer -->
      </div>
      <div class="short-info-overlay">
        <div class="short-channel-info">
          <img class="short-channel-avatar" src="${avatarUrl}" alt="${author}" onclick="event.stopPropagation(); viewChannel('${channelId}')" style="cursor:pointer;">
          <span class="short-channel-name" onclick="event.stopPropagation(); viewChannel('${channelId}')" style="cursor:pointer;">@${author}</span>
          <button class="short-subscribe-btn ${isSubscribed}" data-channel-id="${channelId}">${subBtnText}</button>
        </div>
        <p class="short-title" title="${title}">${title}</p>
      </div>
    </div>
    
    <div class="short-actions">
      <button class="short-act-btn short-like-btn ${isLiked}" title="Like">
        <div class="short-icon-wrap"><i data-lucide="thumbs-up"></i></div>
        <span class="short-btn-label">${likeCount}</span>
      </button>
      
      <button class="short-act-btn short-dislike-btn" title="Dislike">
        <div class="short-icon-wrap"><i data-lucide="thumbs-down"></i></div>
        <span class="short-btn-label">Dislike</span>
      </button>
      
      <button class="short-act-btn short-comments-btn" title="Comments">
        <div class="short-icon-wrap"><i data-lucide="message-square"></i></div>
        <span class="short-btn-label">Comments</span>
      </button>
      
      <button class="short-act-btn short-share-btn" title="Share">
        <div class="short-icon-wrap"><i data-lucide="share-2"></i></div>
        <span class="short-btn-label">Share</span>
      </button>
      
      <button class="short-act-btn short-yt-btn" title="YouTube">
        <div class="short-icon-wrap"><i data-lucide="external-link"></i></div>
        <span class="short-btn-label">YouTube</span>
      </button>
    </div>
  `;
  
  // Wire events
  const subBtn = wrapper.querySelector('.short-subscribe-btn');
  subBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSubscription(channelId, author, avatarUrl, video.subCount);
    
    // Sync all subscribe buttons for this channel in view
    const activeSub = state.subscriptions[channelId];
    document.querySelectorAll(`.short-subscribe-btn[data-channel-id="${channelId}"]`).forEach(btn => {
      if (activeSub) {
        btn.classList.add('subscribed');
        btn.textContent = 'Subscribed';
      } else {
        btn.classList.remove('subscribed');
        btn.textContent = 'Subscribe';
      }
    });
  });
  
  const likeBtn = wrapper.querySelector('.short-like-btn');
  likeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    likeBtn.classList.toggle('active');
    const label = likeBtn.querySelector('.short-btn-label');
    if (likeBtn.classList.contains('active')) {
      showToast('Liked Short', 'success');
      if (label.textContent !== 'Like') {
        const val = parseInt(label.textContent);
        if (!isNaN(val)) label.textContent = formatCompact(val + 1);
      } else {
        label.textContent = '1';
      }
    } else {
      showToast('Removed Like', 'info');
      if (label.textContent !== 'Like') {
        const val = parseInt(label.textContent);
        if (!isNaN(val)) label.textContent = formatCompact(val - 1);
      }
    }
  });
  
  const dislikeBtn = wrapper.querySelector('.short-dislike-btn');
  dislikeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dislikeBtn.classList.toggle('active');
    if (dislikeBtn.classList.contains('active')) {
      likeBtn.classList.remove('active');
      showToast('Disliked Short', 'info');
    }
  });
  
  const commentsBtn = wrapper.querySelector('.short-comments-btn');
  commentsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    // Open normal player page comments section
    playVideo(video);
    setTimeout(() => {
      document.querySelector('.comments-section').scrollIntoView({ behavior: 'smooth' });
    }, 500);
  });
  
  const shareBtn = wrapper.querySelector('.short-share-btn');
  shareBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.currentVideo = video;
    openShareModal(video.videoId);
  });

  const ytBtn = wrapper.querySelector('.short-yt-btn');
  ytBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    window.open(`https://www.youtube.com/shorts/${video.videoId}`, '_blank');
  });
  
  lucide.createIcons({ element: wrapper });
  return wrapper;
}

function scrollShort(direction) {
  const container = document.getElementById('shorts-container');
  const targetIndex = state.currentShortIndex + direction;
  
  if (targetIndex >= 0 && targetIndex < state.shortsList.length) {
    const cards = container.querySelectorAll('.short-item-layout');
    if (cards[targetIndex]) {
      cards[targetIndex].scrollIntoView({ behavior: 'smooth' });
    }
  }
}

function toggleActiveShortPlayback() {
  const container = document.getElementById('shorts-container');
  const activeCard = container.querySelector(`.short-item-layout[data-index="${state.currentShortIndex}"]`);
  if (!activeCard) return;
  
  const iframe = activeCard.querySelector('iframe');
  if (!iframe) return;
  
  state.playing = !state.playing;
  const playCmd = state.playing ? 'playVideo' : 'pauseVideo';
  iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: playCmd, args: [] }), '*');
  showToast(state.playing ? 'Resumed playback' : 'Paused playback', 'info');
}

function killActiveShort() {
  state.shortsList = [];
  state.currentShortIndex = 0;
  const container = document.getElementById('shorts-container');
  if (container) container.innerHTML = '';
  if (shortsObserver) {
    shortsObserver.disconnect();
  }
}

/* ==========================================================================
   Polished Share Modal Logic
   ========================================================================== */
function openShareModal(videoId) {
  const modal = document.getElementById('share-modal');
  const input = document.getElementById('share-url-input');
  const checkbox = document.getElementById('share-start-checkbox');
  const timeLabel = document.getElementById('share-start-time-label');
  
  if (!modal || !input || !checkbox || !timeLabel) return;
  
  // Base URL construction
  const baseUrl = `https://youtu.be/${videoId}`;
  input.value = baseUrl;
  
  // Playback timestamp parsing
  const time = state.lastCurrentTime || 0;
  timeLabel.textContent = formatDuration(Math.floor(time));
  
  checkbox.checked = false;
  
  const updateShareUrl = () => {
    if (checkbox.checked) {
      const seconds = Math.floor(time);
      input.value = `${baseUrl}?t=${seconds}`;
    } else {
      input.value = baseUrl;
    }
    
    // Sync social links
    const shareUrl = encodeURIComponent(input.value);
    const title = encodeURIComponent(state.currentVideo ? state.currentVideo.title : 'Watch this video');
    
    document.getElementById('share-tw').href = `https://twitter.com/intent/tweet?url=${shareUrl}&text=${title}`;
    document.getElementById('share-fb').href = `https://www.facebook.com/sharer/sharer.php?u=${shareUrl}`;
    document.getElementById('share-wa').href = `https://api.whatsapp.com/send?text=${title}%20${shareUrl}`;
    document.getElementById('share-email').href = `mailto:?subject=${title}&body=${shareUrl}`;
  };
  
  checkbox.onchange = updateShareUrl;
  updateShareUrl(); // Initial synch
  
  // Display Modal
  modal.classList.remove('hidden');
  
  // Wire copy actions
  const copyBtn = document.getElementById('copy-share-url-btn');
  copyBtn.onclick = () => {
    input.select();
    input.setSelectionRange(0, 9999);
    navigator.clipboard.writeText(input.value)
      .then(() => {
        showToast('Link copied to clipboard', 'success');
        modal.classList.add('hidden');
      })
      .catch(() => {
        showToast('Failed to copy share link', 'error');
      });
  };
  
  // Wire Close actions
  const closeBtn = document.getElementById('close-share-modal-btn');
  closeBtn.onclick = () => modal.classList.add('hidden');
  
  modal.onclick = (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  };
}
