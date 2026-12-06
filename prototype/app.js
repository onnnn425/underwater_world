const fallbackVideos = [
  { videoId: "clown-fish", title: "Clownfish Among Anemones", category: "Coral reefs", duration: "00:21", description: "An orange clownfish weaves through soft pink anemones, revealing the colour and shelter of its reef habitat.", tags: ["clownfish", "anemone", "coral", "reef"], streamKey: "clownFish", image: "https://d2du92h297hvfr.cloudfront.net/thumbnails/clown_fish/clown_fish_thumb.0000002.jpg" },
  { videoId: "purple-fish", title: "Violet Reef Patrol", category: "Fish", duration: "00:28", description: "A vivid purple reef fish glides between coral formations in a close study of movement, colour and habitat.", tags: ["purple", "violet", "reef", "fish", "coral"], streamKey: "purpleFish", image: "https://d2du92h297hvfr.cloudfront.net/thumbnails/purple_fish/purple_fish_thumb.0000003.jpg" },
  { videoId: "red-fish", title: "Watcher on the Reef", category: "Fish", duration: "00:11", description: "A mottled red reef fish rests above the seafloor, watching its surroundings before moving across the coral.", tags: ["red", "mottled", "reef", "fish", "seafloor"], streamKey: "redFish", image: "https://d2du92h297hvfr.cloudfront.net/thumbnails/red_fish/red_fish_thumb.0000001.jpg" }
];

let videos = [...fallbackVideos];

const architectureStages = {
  source: { stage: "Stage 01 · Store", title: "Private source storage", description: "The original uploads are stored privately in Amazon S3. Visitors play the processed streams.", service: "Amazon S3", location: "ap-southeast-5" },
  convert: { stage: "Stage 02 · Transform", title: "Adaptive video conversion", description: "AWS Elemental MediaConvert creates separate 720p and 480p renditions so playback can adapt to the viewer’s connection.", service: "AWS Elemental MediaConvert", location: "ap-southeast-5" },
  output: { stage: "Stage 03 · Package", title: "HLS output storage", description: "The master playlist, rendition playlists and short video segments are stored in a separate private S3 bucket.", service: "Amazon S3", location: "ap-southeast-5" },
  deliver: { stage: "Stage 04 · Deliver", title: "Secure edge delivery", description: "Amazon CloudFront reads the private HLS objects through Origin Access Control and delivers them to viewers over HTTPS.", service: "Amazon CloudFront", location: "Global edge network" },
  browser: { stage: "Stage 05 · Play", title: "Adaptive browser playback", description: "HLS.js reads the master playlist and automatically changes rendition as network conditions change, while viewers can also select a quality manually.", service: "HLS.js video player", location: "Viewer’s browser" }
};

let category = "all";
let query = "";
let hls;
let statsTimer;
let activeVideo;
let videoOpener;
let activeStreamUrl = "";
let streamState = "Loading";

const grid = document.querySelector("#video-grid");
const empty = document.querySelector("#empty-state");
const count = document.querySelector("#results-count");
const favouritesCount = document.querySelector("#favourites-count");
const dialog = document.querySelector("#video-dialog");
const player = document.querySelector("#hls-player");
const playerStatus = document.querySelector("#player-status");
const themeToggle = document.querySelector(".theme-toggle");
const qualityOptions = document.querySelector("#quality-options");
const dialogFavourite = document.querySelector("#dialog-favourite");
const statState = document.querySelector("#stat-state");
const statResolution = document.querySelector("#stat-resolution");
const statBandwidth = document.querySelector("#stat-bandwidth");
const statBuffer = document.querySelector("#stat-buffer");
const statDelivery = document.querySelector("#stat-delivery");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function normaliseCatalogVideo(video) {
  if (!video || typeof video !== "object") return null;
  const streamKey = String(video.streamKey || video.videoId || "").slice(0, 120);
  const streamUrl = safeHttpUrl(video.streamUrl);
  const image = safeHttpUrl(video.image);
  if (!streamKey || !streamUrl || !image) return null;
  return {
    videoId: String(video.videoId || "").slice(0,120),
    title: String(video.title || "Untitled Video").slice(0, 120),
    category: String(video.category || "Uncategorised").slice(0, 500),
    duration: String(video.duration || "00:00").slice(0, 12),
    description: String(video.description || "").slice(0, 500),
    ...Object.fromEntries(Object.keys(discoveryLabels).map(name => [name, String(video[name] || "").slice(0,80)])),
    tags: Array.isArray(video.tags) ? video.tags.map((tag) => String(tag).slice(0, 32)).slice(0, 12) : [],
    streamKey,
    streamUrl,
    image
  };
}

function updateCatalogueHighlights() {
  const featured = videos.find((video) => video.streamKey === "clownFish") || videos[0];
  const featuredButton = document.querySelector("#featured-film");
  featuredButton.closest(".featured-dive").hidden = !featured;
  if (!featured) return;
  const featuredIndex = videos.indexOf(featured);
  featuredButton.dataset.index = String(featuredIndex);
  featuredButton.setAttribute("aria-label", `Play featured film: ${featured.title}`);
  document.querySelector("#featured-photo").src = featured.image;
  document.querySelector("#featured-title").textContent = featured.title;
  document.querySelector("#featured-meta").textContent = `${featured.category} · ${featured.duration}`;
}

async function loadVideoCatalogue() {
  const catalogApiUrl = safeHttpUrl(window.APP_CONFIG?.catalogApiUrl);
  if (!catalogApiUrl) return;
  try {
    const response = await fetch(catalogApiUrl, { headers: { accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error(`Catalogue request failed with ${response.status}`);
    const payload = await response.json();
    if (Array.isArray(payload?.videos)) {
      const publishedVideos = payload.videos.map(normaliseCatalogVideo).filter(Boolean);
      videos = publishedVideos;
      syncCategoryFilters();
      syncDiscoveryFilters();
      updateCatalogueHighlights();
      renderVideos();
    }
  } catch (error) {
    console.warn("Using the built-in video catalogue because the catalogue API is unavailable.", error);
  }
}

function loadFavourites() {
  try {
    const saved = JSON.parse(localStorage.getItem("blue-current-favourites") || "[]");
    return new Set(Array.isArray(saved) ? saved : []);
  } catch {
    return new Set();
  }
}

const favourites = loadFavourites();

function setTheme(theme, persist = true) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeToggle.setAttribute("aria-pressed", String(dark));
  themeToggle.setAttribute("aria-label", `Switch to ${dark ? "light" : "dark"} theme`);
  themeToggle.querySelector(".theme-icon").textContent = dark ? "☀" : "☾";
  themeToggle.querySelector(".theme-label").textContent = dark ? "Light" : "Dark";
  if (persist) { try { localStorage.setItem("blue-current-theme", dark ? "dark" : "light"); } catch {} }
}

function filteredVideos() {
  return videos.filter((video) => {
    const matchesCategory = category === "all" || (category === "favourites" ? favourites.has(video.streamKey) : video.category.split(",").some(name => "cat:" + name.trim() === category));
    const details = Object.keys(discoveryLabels).map(name => video[name] || "");
    const searchable = [video.title, video.category, video.description, ...video.tags, ...details].join(" ").toLowerCase();
    const matchesDiscovery = discoveryFilters.every(select =>
      !select.value || (video[select.dataset.field] || "").toLowerCase() === select.value);
    return matchesCategory && matchesDiscovery && searchable.includes(query);
  });
}

function updateFavouriteButton(button, video) {
  const saved = favourites.has(video.streamKey);
  button.classList.toggle("saved", saved);
  button.setAttribute("aria-pressed", String(saved));
  button.setAttribute("aria-label", `${saved ? "Remove" : "Add"} ${video.title} ${saved ? "from" : "to"} favourites`);
  button.innerHTML = `<span aria-hidden="true">${saved ? "♥" : "♡"}</span>${button === dialogFavourite ? ` ${saved ? "Saved" : "Save favourite"}` : ""}`;
}

function renderVideos() {
  const shown = filteredVideos();
  favouritesCount.textContent = String(favourites.size);
  count.textContent = `${shown.length} ${shown.length === 1 ? "film" : "films"}`;
  grid.innerHTML = shown.map((video) => {
    const index = videos.indexOf(video);
    const available = Boolean(video.streamUrl || (video.streamKey && window.APP_CONFIG?.hlsStreams?.[video.streamKey]));
    const saved = favourites.has(video.streamKey);
    const title = escapeHtml(video.title);
    const categoryLabel = escapeHtml(video.category);
    const description = escapeHtml(video.description);
    const duration = escapeHtml(video.duration);
    const image = escapeHtml(safeHttpUrl(video.image));
    const openAttributes = available ? `data-index="${index}"` : "disabled aria-disabled=\"true\"";
    const badge = available ? `<span class="duration">${duration}</span>` : `<span class="availability">Coming soon</span>`;
    const tags = [...new Set([video.species, video.habitat].filter(Boolean))];
    const details = tags.map(tag => `<li>${escapeHtml(tag)}</li>`).join("");
    return `<article class="video-card">
      <div class="card-media">
        <button type="button" class="video-open" ${openAttributes} aria-label="${available ? "Play" : "Unavailable:"} ${title}">
          <img src="${image}" alt="" loading="lazy" width="640" height="360">
          ${available ? '<span class="play" aria-hidden="true">▶</span>' : ""}${badge}
        </button>
        <button type="button" class="favourite-button${saved ? " saved" : ""}" data-favourite-index="${index}" aria-label="${saved ? "Remove" : "Add"} ${title} ${saved ? "from" : "to"} favourites" aria-pressed="${saved}"><span aria-hidden="true">${saved ? "♥" : "♡"}</span></button>
      </div>
      <div class="card-copy">
        <p class="card-label">${categoryLabel}</p><h3>${title}</h3><p class="card-description">${description}</p>
        ${details ? `<ul class="specimen-tags" aria-label="Species and habitat">${details}</ul>` : ""}
      </div>
    </article>`;
  }).join("");
  empty.textContent = category === "favourites" && !favourites.size
    ? "No favourites saved yet. Use the heart button on a film to save it."
    : "No videos match your search and filters.";
  empty.hidden = shown.length !== 0;
  renderFilterChips();
}

function persistFavourites() {
  try { localStorage.setItem("blue-current-favourites", JSON.stringify([...favourites])); } catch {}
}

function toggleFavourite(video) {
  if (!video) return;
  if (favourites.has(video.streamKey)) favourites.delete(video.streamKey);
  else favourites.add(video.streamKey);
  persistFavourites();
  renderVideos();
  if (!dialog.open) {
    const index = videos.indexOf(video);
    (grid.querySelector(`[data-favourite-index="${index}"]`) ||
      document.querySelector(".favourites-filter")).focus({preventScroll:true});
  }
  if (activeVideo?.streamKey === video.streamKey) updateFavouriteButton(dialogFavourite, video);
}

function setStreamState(state) {
  streamState = state;
  statState.textContent = state;
}

function updateQualityButtons(selectedLevel) {
  qualityOptions.querySelectorAll(".quality-option").forEach((button) => {
    const selected = Number(button.dataset.level) === selectedLevel;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function renderQualityOptions(levels = [], nativePlayback = false) {
  const uniqueLevels = new Map();
  levels.forEach((level, index) => {
    if (!level.height) return;
    const existing = uniqueLevels.get(level.height);
    if (!existing || level.bitrate > existing.bitrate) uniqueLevels.set(level.height, { index, bitrate: level.bitrate });
  });
  const renditions = [...uniqueLevels.entries()].sort((a, b) => b[0] - a[0]);
  qualityOptions.innerHTML = `<button type="button" class="quality-option active" data-level="-1" aria-pressed="true"${nativePlayback ? " disabled" : ""}>Auto${nativePlayback ? " · Native" : ""}</button>${renditions.map(([height, details]) => `<button type="button" class="quality-option" data-level="${details.index}" aria-pressed="false">${height}p</button>`).join("")}`;
}

function refreshStats() {
  statState.textContent = streamState;
  statResolution.textContent = player.videoWidth && player.videoHeight ? `${player.videoWidth} × ${player.videoHeight}` : "—";
  statBandwidth.textContent = hls?.bandwidthEstimate ? `${(hls.bandwidthEstimate / 1_000_000).toFixed(2)} Mbps` : "Measuring…";
  let bufferedSeconds = 0;
  if (player.buffered.length) bufferedSeconds = Math.max(0, player.buffered.end(player.buffered.length - 1) - player.currentTime);
  statBuffer.textContent = `${bufferedSeconds.toFixed(1)} s`;
  let delivery = "CloudFront";
  try {
    const host = new URL(activeStreamUrl).hostname;
    delivery = host.endsWith("cloudfront.net") ? `CloudFront · ${player.readyState >= 2 ? "Connected" : "Connecting"}` : host;
  } catch {}
  statDelivery.textContent = delivery;
}

function startStats() {
  clearInterval(statsTimer);
  refreshStats();
  statsTimer = window.setInterval(refreshStats, 750);
}

function openVideo(index, opener) {
  const video = videos[index];
  if (!video) return;
  if (!dialog.open) videoOpener = opener;
  activeVideo = video;
  document.querySelector("#dialog-category").textContent = video.category;
  document.querySelector("#dialog-title").textContent = video.title;
  document.querySelector("#dialog-description").textContent = video.description;
  document.querySelector("#dialog-duration").textContent = video.duration;
  document.querySelector("#streaming-details").open = false;
  const details = document.querySelector("#dialog-discovery");
  details.replaceChildren();
  for (const [name,label] of Object.entries(discoveryLabels)) {
    if (!video[name]) continue;
    const group = document.createElement("div");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = label;
    value.textContent = video[name];
    group.append(term,value);
    details.append(group);
  }
  details.hidden = !details.children.length;
  reportPanel.open = false;
  reportPanel.hidden = !video.videoId;
  reportForm.dataset.videoId = video.videoId || "";
  reportForm.requestMarker = null;
  reportForm.reset();
  reportFeedback.textContent = "";
  reportButton.disabled = false;
  updateFavouriteButton(dialogFavourite, video);
  player.poster = video.image;
  loadHlsStream(video);
  if (!dialog.open) dialog.showModal();
}

async function watchPublishedVideo(videoId, opener, isCurrent) {
  await loadVideoCatalogue();
  if (!isCurrent()) return;
  const index = videos.findIndex(video => video.videoId === videoId);
  if (index < 0) throw new Error("This video is not available in the public catalogue yet.");
  openVideo(index, opener);
}

function loadHlsStream(video) {
  activeStreamUrl = video.streamUrl || (video.streamKey ? window.APP_CONFIG?.hlsStreams?.[video.streamKey] || "" : "");
  renderQualityOptions();
  setStreamState("Loading");
  startStats();
  if (!activeStreamUrl) {
    player.hidden = true;
    setStreamState("Unavailable");
    playerStatus.textContent = "AWS stream not configured for this title yet.";
    return;
  }
  player.hidden = false;
  playerStatus.textContent = "Loading adaptive HLS stream through CloudFront…";
  if (hls) hls.destroy();
  if (player.canPlayType("application/vnd.apple.mpegurl")) {
    player.src = activeStreamUrl;
    renderQualityOptions([], true);
    setStreamState("Ready");
    playerStatus.textContent = "Adaptive HLS stream ready. Quality is managed by this browser.";
  } else if (window.Hls?.isSupported()) {
    hls = new Hls({ capLevelToPlayerSize: true });
    hls.loadSource(activeStreamUrl);
    hls.attachMedia(player);
    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
      renderQualityOptions(data.levels || hls.levels);
      playerStatus.textContent = "Adaptive HLS stream ready.";
      setStreamState("Ready");
      refreshStats();
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, () => {
      updateQualityButtons(hls.autoLevelEnabled ? -1 : hls.currentLevel);
      refreshStats();
    });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      setStreamState("Stream error");
      playerStatus.textContent = "The HLS stream could not be loaded. Confirm the CloudFront URL and S3 access policy.";
    });
  } else {
    player.hidden = true;
    setStreamState("Unsupported");
    playerStatus.textContent = "This browser does not support HLS playback.";
  }
}

function selectArchitectureStage(key) {
  const stage = architectureStages[key];
  if (!stage) return;
  document.querySelectorAll(".architecture-node").forEach((button) => {
    const selected = button.dataset.architecture === key;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelector("#architecture-stage").textContent = stage.stage;
  document.querySelector("#architecture-title").textContent = stage.title;
  document.querySelector("#architecture-description").textContent = stage.description;
  document.querySelector("#architecture-meta").innerHTML = `<span>Service · ${stage.service}</span><span>Location · ${stage.location}</span>`;
}

document.querySelector("#search-input").addEventListener("input", (event) => { query = event.target.value.trim().toLowerCase(); renderVideos(); });
const discoveryFilters = Array.from(document.querySelectorAll("#discovery-filters select"));
function renderFilterChips() {
  const active = discoveryFilters.filter(select => select.value);
  const list = document.querySelector("#active-filters");
  list.replaceChildren();
  list.hidden = !active.length;
  const badge = document.querySelector("#active-filter-count");
  badge.textContent = String(active.length);
  badge.hidden = !active.length;
  for (const select of active) {
    const label = select.selectedOptions[0].text;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = label + " ×";
    chip.setAttribute("aria-label", "Remove filter: " + label);
    chip.onclick = () => {
      select.value = "";
      renderVideos();
      if (list.hidden) document.querySelector("#discovery-panel summary").focus();
      else list.querySelector("button").focus();
    };
    list.append(chip);
  }
}
function syncDiscoveryFilters() {
  for (const select of discoveryFilters) {
    const selected = select.value;
    const values = new Map();
    for (const video of videos) {
      const label = video[select.dataset.field];
      if (label) values.set(label.toLowerCase(), label);
    }
    const options = [...values].sort((a,b) => a[1].localeCompare(b[1]));
    select.replaceChildren(new Option(select.dataset.all,""), ...options.map(([value,label]) => new Option(label,value)));
    if (values.has(selected)) select.value = selected;
    select.disabled = !values.size;
  }
}
discoveryFilters.forEach(select => select.addEventListener("change",renderVideos));
syncDiscoveryFilters();

const reportPanel = document.querySelector("#report-video");
const reportForm = document.querySelector("#report-form");
const reportButton = reportForm.querySelector("button");
const reportFeedback = document.querySelector("#report-feedback");
reportForm.addEventListener("submit", async event => {
  event.preventDefault();
  const videoId = reportForm.dataset.videoId;
  if (!videoId) return;
  reportButton.disabled = true;
  reportFeedback.textContent = "Sending report…";
  const marker = Symbol();
  reportForm.requestMarker = marker;
  try {
    const response = await fetch(window.APP_CONFIG.contributorApiUrl + "/reports", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({videoId, reason:reportForm.elements.reason.value})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Could not send the report.");
    if (reportForm.requestMarker !== marker) return;
    reportForm.reset();
    reportFeedback.textContent = data.message;
  } catch (error) {
    if (reportForm.requestMarker === marker) reportFeedback.textContent = error.message;
  } finally {
    if (reportForm.requestMarker === marker) reportButton.disabled = false;
  }
});
function syncCategoryFilters() {
  const group = document.querySelector(".filters");
  const names = [...new Set(videos.flatMap(video => video.category.split(",").map(name => name.trim()).filter(Boolean)))].sort();
  const picker = document.querySelector("[name=existingCategory]");
  const previous = picker.value;
  const choices = names.filter(name => name !== "Uncategorised");
  picker.replaceChildren(new Option("Uncategorised", ""), ...choices.map(name => new Option(name, "cat:" + name)), new Option("Create new category…", "new"));
  picker.value = [...picker.options].some(o => o.value === previous) ? previous : "";
  picker.dispatchEvent(new Event("change"));
  document.querySelector("#known-categories").replaceChildren(...choices.map(name => new Option(name, name)));
  if (category.startsWith("cat:") && !names.includes(category.slice(4))) category = "all";
  group.querySelectorAll(".filter:not([data-category=all]):not([data-category=favourites])").forEach(button => button.remove());
  for (const name of names) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter";
    button.dataset.category = "cat:" + name;
    button.textContent = name;
    group.insertBefore(button, group.querySelector(".favourites-filter"));
  }
  group.querySelectorAll(".filter").forEach(button => {
    const selected = button.dataset.category === category;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}
syncCategoryFilters();
document.querySelector(".filters").addEventListener("click", event => {
  const button = event.target.closest(".filter");
  if (!button) return;
  category = button.dataset.category;
  document.querySelectorAll(".filter").forEach((filter) => {
    const selected = filter === button;
    filter.classList.toggle("active", selected);
    filter.setAttribute("aria-pressed", String(selected));
  });
  renderVideos();
});
document.querySelectorAll(".architecture-node").forEach((button) => button.addEventListener("click", () => selectArchitectureStage(button.dataset.architecture)));
qualityOptions.addEventListener("click", (event) => {
  const button = event.target.closest("[data-level]");
  if (!button || !hls) return;
  const level = Number(button.dataset.level);
  hls.currentLevel = level;
  updateQualityButtons(level);
  playerStatus.textContent = level === -1 ? "Automatic adaptive quality enabled." : `${button.textContent} quality selected.`;
  refreshStats();
});
document.addEventListener("click", (event) => {
  const favouriteTarget = event.target.closest("[data-favourite-index]");
  if (favouriteTarget) {
    toggleFavourite(videos[Number(favouriteTarget.dataset.favouriteIndex)]);
    return;
  }
  const target = event.target.closest("[data-index]");
  if (target) openVideo(Number(target.dataset.index), target);
});
dialogFavourite.addEventListener("click", () => toggleFavourite(activeVideo));

player.addEventListener("playing", () => setStreamState("Playing"));
player.addEventListener("waiting", () => setStreamState("Buffering"));
player.addEventListener("pause", () => { if (!player.ended && player.currentTime > 0) setStreamState("Paused"); });
player.addEventListener("ended", () => setStreamState("Ended"));
player.addEventListener("loadedmetadata", refreshStats);

function cleanupPlayer() {
  clearInterval(statsTimer);
  player.pause();
  if (hls) { hls.destroy(); hls = undefined; }
  player.removeAttribute("src");
  player.removeAttribute("poster");
  player.load();
  playerStatus.textContent = "";
  activeStreamUrl = "";
  activeVideo = undefined;
  renderQualityOptions();
  if (videoOpener?.isConnected) videoOpener.focus({preventScroll:true});
  videoOpener = undefined;
}

function closeDialog() { if (dialog.open) dialog.close(); }

themeToggle.addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
document.querySelector(".dialog-close").addEventListener("click", closeDialog);
dialog.addEventListener("click", (event) => { if (event.target === dialog) closeDialog(); });
dialog.addEventListener("close", cleanupPlayer);

setTheme(document.documentElement.dataset.theme || "light", false);
updateCatalogueHighlights();
renderVideos();
loadVideoCatalogue();
