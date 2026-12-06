function setupAdminWorkspace({request, current, refresh, inspectVideo}) {
  const get = id => document.getElementById(id);
  const views = {queue:"admin-queue", library:"video-library", reports:"admin-reports", activity:"admin-history"};
  const tabs = Array.from(document.querySelectorAll("[data-admin-view]"));
  const queue = get("queue-list");
  const player = get("review-video");
  const form = get("review-form");
  const message = get("review-message");
  const notice = get("admin-notice");
  const pending = get("pending-filter");
  const failed = get("failed-filter");
  const reviewButtons = Array.from(form.querySelectorAll("button"));
  let videos = [];
  let view;
  let queueStatus = "PENDING_REVIEW";
  let selection;
  let previewVersion = 0;
  let reviewBusy = false;
  let hls;
  let reports = [];
  let cursor;
  let reportsLoading = false;
  let historyCursor;
  let historyLoading = false;
  const shortDate = new Intl.DateTimeFormat(undefined,{dateStyle:"medium"});

  function showNotice(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  function thumbnail(video) {
    const match = video.videoId.match(/^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})-[a-f0-9]{8}$/);
    // The media pipeline stores the first frame under the UUID source stem.
    return match && window.APP_CONFIG.mediaOrigin
      ? new URL(`/thumbnails/${video.videoId}/${match[1]}_thumb.0000000.jpg`, window.APP_CONFIG.mediaOrigin).href
      : "";
  }

  function renderQueue() {
    const waiting = videos.filter(video => video.status === "PENDING_REVIEW");
    const failures = videos.filter(video => video.status === "FAILED");
    const items = queueStatus === "FAILED" ? failures : waiting;
    const activeId = document.activeElement?.dataset.reviewId;
    get("review-count").textContent = waiting.length;
    get("failed-count").textContent = failures.length;
    pending.setAttribute("aria-pressed", String(queueStatus === "PENDING_REVIEW"));
    failed.setAttribute("aria-pressed", String(queueStatus === "FAILED"));
    get("queue-empty").textContent = queueStatus === "FAILED" ? "No processing failures." : "No videos awaiting review.";
    get("queue-empty").hidden = Boolean(items.length);
    queue.replaceChildren();
    for (const video of items) {
      const row = document.createElement("li");
      const preview = document.createElement("span");
      preview.className = "queue-thumb";
      preview.setAttribute("aria-hidden", "true");
      preview.textContent = video.status === "FAILED" ? "!" : "≈";
      const poster = video.status === "PENDING_REVIEW" ? thumbnail(video) : "";
      if (poster) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.onerror = () => img.remove();
        img.src = poster;
        preview.append(img);
      }
      const info = document.createElement("div");
      const title = document.createElement("strong");
      const date = document.createElement("span");
      const uploaded = Date.parse(video.createdAt);
      title.textContent = video.title;
      date.textContent = Number.isFinite(uploaded) ? shortDate.format(uploaded) : "";
      info.append(title,date);
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.reviewId = video.videoId;
      button.textContent = video.status === "FAILED" ? "Inspect" : "Review";
      button.setAttribute("aria-label", button.textContent + " " + video.title);
      button.setAttribute("aria-pressed", String(video.videoId === selection?.videoId));
      button.onclick = () => review(video);
      row.classList.toggle("selected", video.videoId === selection?.videoId);
      row.append(preview,info,button);
      queue.append(row);
      if (activeId === video.videoId) button.focus({preventScroll:true});
    }
  }

  function clearPlayer() {
    hls?.destroy();
    hls = undefined;
    player.pause();
    player.removeAttribute("src");
    player.removeAttribute("poster");
    player.load();
    player.hidden = true;
  }

  function closePreview() {
    previewVersion++;
    selection = undefined;
    clearPlayer();
    get("review-selection").hidden = true;
    get("review-empty").hidden = false;
    form.hidden = true;
    message.textContent = "";
  }

  function selectView(next) {
    if (next !== "queue" && selection) closePreview();
    if (next === "queue" && view && view !== next && !selection) renderQueue();
    view = next;
    for (const [name,id] of Object.entries(views)) get(id).hidden = name !== next;
    tabs.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.adminView === next)));
    if (next === "reports" && !reports.length) loadReports();
    if (next === "activity" && !get("history-items").children.length) loadHistory();
  }

  async function review(video) {
    if (reviewBusy) return;
    closePreview();
    showNotice("");
    queueStatus = video.status;
    selection = video;
    selectView("queue");
    renderQueue();
    const version = previewVersion;
    get("review-selection").hidden = false;
    get("review-empty").hidden = true;
    const title = get("review-title");
    title.textContent = video.title;
    title.focus({preventScroll:!matchMedia("(max-width: 840px)").matches});
    const state = get("review-state");
    state.dataset.state = video.status;
    state.textContent = uploadStates[video.status];
    get("review-facts").textContent = [video.category,video.species,video.habitat].filter(Boolean).join(" · ");
    if (video.status === "FAILED") {
      message.textContent = video.errorMessage || "No processing error details were recorded.";
      return;
    }
    form.reset();
    message.textContent = "Loading preview…";
    const path = "/" + encodeURIComponent(video.videoId);
    try {
      const {url,type} = await request(path + "/preview");
      if (!current() || version !== previewVersion) return;
      const poster = thumbnail(video);
      if (poster) player.poster = poster;
      player.hidden = false;
      message.textContent = "";
      const previewError = () => {
        if (current() && version === previewVersion) {
          message.textContent = "The preview could not play. Select the submission again to retry.";
        }
      };
      player.onerror = previewError;
      if (type === "hls" && !player.canPlayType("application/vnd.apple.mpegurl") && window.Hls?.isSupported()) {
        hls = new window.Hls();
        hls.on(window.Hls.Events.ERROR, (_, error) => { if (error.fatal) previewError(); });
        hls.attachMedia(player);
        hls.loadSource(url);
      } else {
        player.src = url;
      }
      form.hidden = false;
    } catch (error) {
      if (current() && version === previewVersion) message.textContent = error.message;
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const decision = event.submitter?.value;
    const videoId = selection?.videoId;
    if (!videoId || !decision || reviewBusy) return;
    const reason = form.elements.reason.value.trim();
    if (decision === "reject" && !reason) {
      message.textContent = "Enter a reason for rejection.";
      form.elements.reason.focus();
      return;
    }
    reviewBusy = true;
    reviewButtons.forEach(button => {button.disabled = true;});
    try {
      await request("/" + encodeURIComponent(videoId) + "/review", {method:"POST",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify({decision,reason})});
      if (!current()) return;
      closePreview();
      showNotice(decision === "approve" ? "Video approved and published." : "Submission rejected.");
      await Promise.all([refresh(),loadVideoCatalogue()]);
    } catch (error) {
      if (current()) {
        if (selection?.videoId === videoId) message.textContent = error.message;
        else showNotice(error.message);
      }
    } finally {
      if (current()) reviewButtons.forEach(button => {button.disabled = false;});
      reviewBusy = false;
    }
  };
  reviewButtons.forEach(button => {button.disabled = false;});

  function renderReports() {
    const filter = get("report-filter").value;
    const items = reports.filter(report => filter === "all" || Boolean(report.resolvedAt) === (filter === "resolved"));
    const list = get("report-items");
    list.replaceChildren();
    for (const report of items) {
      const row = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      const status = document.createElement("p");
      title.textContent = report.title;
      status.textContent = [reportReasons[report.reason],new Date(report.at).toLocaleString(),
        report.resolvedAt ? "Resolved" : "Open"].filter(Boolean).join(" · ");
      info.append(title,status);
      const actions = document.createElement("div");
      actions.className = "owned-actions";
      const inspect = document.createElement("button");
      inspect.type = "button";
      inspect.textContent = "Find in library";
      inspect.onclick = () => {selectView("library"); inspectVideo(report.videoId);};
      actions.append(inspect);
      if (!report.resolvedAt) {
        const resolve = document.createElement("button");
        resolve.type = "button";
        resolve.textContent = "Mark resolved";
        resolve.onclick = async () => {
          resolve.disabled = true;
          try {
            await request("/" + encodeURIComponent(report.entry) + "/resolve", {method:"POST"}, "/admin/reports");
            if (!current()) return;
            report.resolvedAt = new Date().toISOString();
            renderReports();
            showNotice("Report resolved.");
            get("report-filter").focus();
          } catch (error) { if (current()) showNotice(error.message); }
          finally { resolve.disabled = false; }
        };
        actions.append(resolve);
      }
      row.append(info,actions);
      list.append(row);
    }
    get("report-queue-status").textContent = items.length ? "" :
      (cursor ? "No matching reports in the loaded results. Older reports are available." : "No matching reports.");
    get("older-reports").hidden = !cursor;
  }

  async function loadReports(append = false) {
    if (reportsLoading) return;
    reportsLoading = true;
    get("report-queue-status").textContent = "Loading reports…";
    try {
      const page = await request(append ? "?after=" + encodeURIComponent(cursor) : "", {}, "/admin/reports");
      if (!current()) return;
      reports = append ? [...reports,...page.items] : page.items;
      cursor = page.after;
      renderReports();
    } catch (error) { if (current()) get("report-queue-status").textContent = error.message; }
    finally { reportsLoading = false; }
  }

  async function loadHistory(append = false) {
    if (historyLoading) return;
    historyLoading = true;
    const list = get("history-items");
    const status = get("history-status");
    status.textContent = "Loading activity…";
    try {
      const page = await request(append ? "?after=" + encodeURIComponent(historyCursor) : "", {}, "/admin/activity");
      if (!current()) return;
      if (!append) list.replaceChildren();
      for (const item of page.items) {
        const row = document.createElement("li");
        const action = {POST:"Upload",PATCH:"Edit",DELETE:"Delete",REVIEW:"Review"}[item.action] || item.action;
        row.textContent = [new Date(item.at).toLocaleString(),action,item.videoId,item.fields?.join(", "),
          item.outcome,item.actor && "Admin " + item.actor].filter(Boolean).join(" · ");
        list.append(row);
      }
      status.textContent = list.children.length ? "" : "No admin activity yet.";
      historyCursor = page.after;
      get("older-history").hidden = !historyCursor;
    } catch (error) { if (current()) status.textContent = error.message; }
    finally { historyLoading = false; }
  }

  function setQueueStatus(status) {
    queueStatus = status;
    closePreview();
    renderQueue();
  }
  tabs.forEach(button => {button.onclick = () => selectView(button.dataset.adminView);});
  pending.onclick = () => setQueueStatus("PENDING_REVIEW");
  failed.onclick = () => setQueueStatus("FAILED");
  get("close-review").onclick = () => {
    const id = selection?.videoId;
    closePreview();
    renderQueue();
    (Array.from(queue.querySelectorAll("button")).find(button => button.dataset.reviewId === id) || pending).focus();
  };
  get("report-filter").value = "open";
  get("report-filter").onchange = renderReports;
  get("refresh-reports").onclick = () => loadReports();
  get("older-reports").onclick = () => loadReports(true);
  get("refresh-history").onclick = () => loadHistory();
  get("older-history").onclick = () => loadHistory(true);
  ["report-items","history-items","queue-list"].forEach(id => get(id).replaceChildren());
  ["older-reports","older-history"].forEach(id => {get(id).hidden = true;});
  get("queue-empty").textContent = "Loading videos…";
  get("queue-empty").hidden = false;
  get("review-count").textContent = "0";
  get("failed-count").textContent = "0";
  get("admin-navigation").hidden = false;
  selectView("queue");

  return {
    review,
    showNotice,
    update(next) {
      videos = next;
      if (selection && !videos.some(video => video.videoId === selection.videoId && video.status === selection.status)) closePreview();
      renderQueue();
    },
    dispose() {
      closePreview();
      showNotice("");
      get("admin-navigation").hidden = true;
      for (const [name,id] of Object.entries(views)) get(id).hidden = name !== "library";
    }
  };
}
