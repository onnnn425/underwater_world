const discoveryLabels = {species:"Species", habitat:"Habitat", filmingLocation:"Filming location"};
const reportReasons = {species:"Incorrect species label", playback:"Broken playback", rights:"Rights concern"};
const uploadStates = {
  QUEUED:"Waiting to process", PROCESSING:"Processing", PENDING_REVIEW:"Awaiting review",
  PUBLISHED:"Ready to watch", FAILED:"Processing failed", REJECTED:"Rejected"
};

function adminPageHash(hash = location.hash) {
  return typeof hash === "string" && /^#admin(?:\/review\/[A-Za-z0-9_-]{1,120})?$/.test(hash) ? hash : "";
}

function discoveryValues(source) {
  return Object.fromEntries(Object.keys(discoveryLabels).map(name => [name, source[name] ?? ""]));
}

function readDiscovery(form) {
  return Object.fromEntries(Object.keys(discoveryLabels).map(name => [name,form.elements[name].value.trim()]));
}

function transferVideo(url, fields, reportProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) {
        reportProgress(Math.floor(100 * event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("The upload was declined. Please try again."));
    };
    xhr.onerror = xhr.onabort = () => reject(new Error("The upload was interrupted. Please try again."));
    xhr.open("POST", url);
    xhr.send(fields);
  });
}

function showContributorTools(user) {
  const panel = document.querySelector("#my-videos");
  const list = document.querySelector("#owned-list");
  const form = document.querySelector("#upload-form");
  const note = document.querySelector("#upload-feedback");
  const hasRole = user?.profile?.["cognito:groups"]?.includes("Admins") === true;
  const adminHash = adminPageHash();
  const admin = hasRole && Boolean(adminHash);
  const wasAdmin = document.body.classList.contains("admin-view");
  let linkedVideo = admin ? adminHash.split("/")[2] : undefined;
  const current = () => panel.session === session;
  const session = Symbol();
  panel.session = session;
  panel.ontoggle = null;
  document.querySelector("#metadata-editor").close();
  document.querySelector("#review-dialog").close();
  document.body.classList.toggle("admin-view", admin);
  document.querySelector("#admin-link").hidden = !hasRole;
  for (const id of ["admin-heading", "admin-filters", "admin-history", "admin-reports", "manage-categories"]) document.getElementById(id).hidden = !admin;
  document.querySelector("#history-items").replaceChildren();
  document.querySelector("#older-history").hidden = true;
  document.querySelector(".owned-heading").textContent = admin ? "All videos" : "Your uploads";
  list.setAttribute("aria-label", admin ? "All videos" : "Your uploads");
  if (admin) panel.open = true;
  else if (wasAdmin) panel.open = false;
  panel.hidden = !user;
  list.replaceChildren();
  note.textContent = "";
  clearTimeout(panel.refreshTimer);
  if (!user) { document.querySelector("#metadata-editor").close(); panel.open = false; form.reset(); return; }
  const api = window.APP_CONFIG.contributorApiUrl;
  const url = api + (admin ? "/admin/videos" : "/my-videos");
  async function request(path = "", options = {}, base = url) {
    const response = await fetch(base + path, {
      ...options, cache: "no-store",
      headers: { Authorization: "Bearer " + user.access_token, ...options.headers }
    });
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 401 ? "Please sign in again." : result.message || "Request failed.");
    return result;
  }
  const picker = form.elements.existingCategory;
  const custom = form.elements.newCategory;
  const selectedClip = document.querySelector("#selected-clip");
  selectedClip.textContent = "";
  form.elements.clip.onchange = () => {
    const clip = form.elements.clip.files[0];
    selectedClip.textContent = clip
      ? `Selected: ${clip.name} · ${clip.size < 1_000_000
        ? Math.max(1, Math.round(clip.size / 1000)) + " KB"
        : new Intl.NumberFormat("en", {maximumFractionDigits:1}).format(clip.size / 1_000_000) + " MB"}`
      : "";
  };
  function toggleCustom() {
    const active = picker.value === "new";
    document.querySelector("#new-category-label").hidden = !active;
    custom.disabled = !active;
    custom.required = active;
  }
  picker.onchange = toggleCustom;
  toggleCustom();
  function edit(video) {
    const dialog = document.querySelector("#metadata-editor");
    const form = document.querySelector("#metadata-form");
    const rows = document.querySelector("#category-rows");
    const add = document.querySelector("#add-category");
    const message = document.querySelector("#edit-message");
    const save = form.querySelector("[type=submit]");
    const previous = [video.description ?? "", video.category ?? "Uncategorised"];
    const previousDiscovery = discoveryValues(video);
    document.querySelector("#editing-video").textContent = video.title;
    form.elements.description.value = previous[0];
    for (const [name,value] of Object.entries(previousDiscovery)) form.elements[name].value = value;
    const updateCount = () => {
      document.querySelector("#description-count").textContent = form.elements.description.value.length + " / 500";
    };
    form.elements.description.oninput = updateCount;
    updateCount();
    rows.replaceChildren();
    const existing = document.querySelector("#edit-category-picker");
    existing.replaceChildren(new Option("Choose a category", ""), ...Array.from(document.querySelector("#known-categories").options, option => new Option(option.value, option.value)));
    function addRow(name) {
      const row = document.createElement("div");
      const input = document.createElement("input");
      input.value = name;
      input.required = true;
      input.maxLength = 60;
      input.setAttribute("list", "known-categories");
      input.setAttribute("aria-label", "Category name");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.onclick = () => { row.remove(); existing.disabled = add.disabled = false; };
      row.append(input, remove);
      rows.append(row);
      existing.disabled = add.disabled = rows.children.length >= 8;
      return input;
    }
    existing.disabled = add.disabled = false;
    existing.onchange = () => {
      const name = existing.value;
      existing.value = "";
      if (!name) return;
      const match = Array.from(rows.querySelectorAll("input")).find(input => input.value.trim().toLowerCase() === name.toLowerCase());
      (match || addRow(name)).focus();
    };
    if (previous[1] !== "Uncategorised") previous[1].split(",").forEach(name => addRow(name.trim()));
    add.onclick = () => addRow("").focus();
    document.querySelector("#cancel-edit").onclick = () => dialog.close();
    message.textContent = "";
    save.disabled = false;
    form.onsubmit = async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        await request("/" + encodeURIComponent(video.videoId), {
          method:"PATCH", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({description:form.elements.description.value, previous, previousDiscovery, discovery:readDiscovery(form),
            categories:Array.from(rows.querySelectorAll("input"), input => input.value.trim())})
        });
        dialog.close();
        note.textContent = "Video details saved.";
        await Promise.all([refresh(), loadVideoCatalogue()]);
      } catch (e) { message.textContent = e.message; }
      finally { save.disabled = false; }
    };
    dialog.showModal();
  }
  const waitingUploads = new Map();
  let cached = [];
  const reviewDialog = document.querySelector("#review-dialog");
  const reviewVideo = document.querySelector("#review-video");
  const reviewForm = document.querySelector("#review-form");
  const reviewMessage = document.querySelector("#review-message");
  function clearReviewVideo() {
    reviewVideo.previewHls?.destroy();
    reviewVideo.previewHls = null;
    reviewVideo.pause();
    reviewVideo.removeAttribute("src");
    reviewVideo.load();
  }
  reviewDialog.onclose = clearReviewVideo;
  reviewVideo.onerror = () => {
    if (reviewDialog.open) reviewMessage.textContent = "The preview could not play. Reopen the review to retry.";
  };
  async function openReview(video) {
    const path = "/" + encodeURIComponent(video.videoId);
    const {url:preview,type} = await request(path + "/preview");
    if (!current()) return;
    document.querySelector("#review-title").textContent = "Review " + video.title;
    reviewForm.reset();
    reviewMessage.textContent = "";
    clearReviewVideo();
    if (type === "hls" && window.Hls?.isSupported()) {
      const hls = new window.Hls();
      reviewVideo.previewHls = hls;
      hls.on(window.Hls.Events.ERROR, (_, error) => {
        if (error.fatal) reviewMessage.textContent = "The preview could not play. Reopen the review to retry.";
      });
      hls.attachMedia(reviewVideo);
      hls.loadSource(preview);
    } else {
      reviewVideo.src = preview;
    }
    const buttons = Array.from(reviewForm.querySelectorAll("button"));
    buttons.forEach(button => { button.disabled = false; });
    reviewForm.onsubmit = async event => {
      event.preventDefault();
      const decision = event.submitter?.value;
      if (!decision) return;
      const reason = reviewForm.elements.reason.value.trim();
      if (decision === "reject" && !reason) {
        reviewMessage.textContent = "Enter a reason for rejection.";
        reviewForm.elements.reason.focus();
        return;
      }
      buttons.forEach(button => { button.disabled = true; });
      try {
        await request(path + "/review", {method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({decision,reason})});
        if (!current()) return;
        reviewDialog.close();
        note.textContent = decision === "approve" ? "Video approved and published." : "Submission rejected.";
        await Promise.all([refresh(),loadVideoCatalogue()]);
      } catch (error) { if (current()) reviewMessage.textContent = error.message; }
      finally { buttons.forEach(button => { button.disabled = false; }); }
    };
    if (!reviewDialog.open) reviewDialog.showModal();
  }

  let reportCursor;
  const reportItems = document.querySelector("#report-items");
  const reportStatus = document.querySelector("#report-queue-status");
  const olderReports = document.querySelector("#older-reports");
  reportItems.replaceChildren();
  reportStatus.textContent = "";
  olderReports.hidden = true;
  let reportsLoading = false;
  async function loadReports(append = false) {
    if (reportsLoading) return;
    reportsLoading = true;
    try {
      const path = append ? "?after=" + encodeURIComponent(reportCursor) : "";
      const page = await request(path, {}, api + "/admin/reports");
      if (!current()) return;
      if (!append) reportItems.replaceChildren();
      for (const report of page.items) {
        const item = document.createElement("li");
        const details = document.createElement("p");
        details.textContent = [report.title, reportReasons[report.reason], new Date(report.at).toLocaleString(),
          "Video ID: " + report.videoId, report.resolvedAt ? "Resolved" : "Open"].join(" · ");
        item.append(details);
        if (!report.resolvedAt) {
          const resolve = document.createElement("button");
          resolve.type = "button";
          resolve.textContent = "Mark resolved";
          resolve.onclick = async () => {
            resolve.disabled = true;
            try {
              await request("/" + encodeURIComponent(report.entry) + "/resolve", {method:"POST"}, api + "/admin/reports");
              if (!current()) return;
              details.textContent = details.textContent.replace(/Open$/, "Resolved");
              resolve.remove();
              reportStatus.textContent = "Report resolved.";
            } catch (error) { if (current()) reportStatus.textContent = error.message; }
            finally { resolve.disabled = false; }
          };
          item.append(resolve);
        }
        reportItems.append(item);
      }
      reportCursor = page.after;
      olderReports.hidden = !reportCursor;
      reportStatus.textContent = reportItems.children.length ? "" : "No content reports.";
    } catch (error) { if (current()) reportStatus.textContent = error.message; }
    finally { reportsLoading = false; }
  }
  document.querySelector("#refresh-reports").onclick = () => loadReports();
  olderReports.onclick = () => loadReports(true);
  if (admin) {
    document.querySelector("#review-shortcut").onclick = () => {
      document.querySelector("#admin-query").value = "";
      document.querySelector("#admin-owner").value = "";
      document.querySelector("#admin-category").value = "";
      const status = document.querySelector("#admin-status");
      status.value = "PENDING_REVIEW";
      renderList();
      status.focus();
    };
    document.querySelector("#reports-shortcut").onclick = () => {
      document.querySelector("#refresh-reports").focus();
      loadReports();
    };
  }
  let historyCursor;
  async function historyPage(append) {
    const history = document.querySelector("#history-items");
    const older = document.querySelector("#older-history");
    try {
      const path = append ? "?after=" + encodeURIComponent(historyCursor) : "";
      const page = await request(path, {}, api + "/admin/activity");
      if (!current()) return;
      if (!append) history.replaceChildren();
      for (const item of page.items) {
        const li = document.createElement("li");
        const verb = {POST:"Upload", PATCH:"Edit", DELETE:"Delete"}[item.action] || item.action;
        li.textContent = [new Date(item.at).toLocaleString(), verb, item.videoId, item.fields?.join(", "), item.outcome, "Admin " + item.actor].filter(Boolean).join(" · ");
        history.append(li);
      }
      if (!history.children.length) history.textContent = "No admin activity yet.";
      historyCursor = page.after;
      older.hidden = !historyCursor;
    } catch (error) { if (current()) note.textContent = error.message; }
  }
  if (admin) {
    document.querySelector("#refresh-history").onclick = () => historyPage(false);
    document.querySelector("#older-history").onclick = () => historyPage(true);
    document.querySelector("#admin-query").oninput = renderList;
    for (const id of ["admin-status", "admin-owner", "admin-category"]) {
      document.getElementById(id).onchange = renderList;
    }
  }
  const management = document.querySelector("#category-management");
  const categoryResult = document.querySelector("#category-result");
  management.reset();
  categoryResult.textContent = "";
  const categoryNames = video => (video.category || "").split(",").map(s => s.trim()).filter(Boolean);
  management.onsubmit = admin ? async event => {
    event.preventDefault();
    const source = management.elements.source.value;
    const removing = event.submitter?.value === "remove";
    const replacement = removing ? "" : management.elements.replacement.value.trim();
    const targets = cached.filter(video => categoryNames(video).includes(source));
    if (!targets.length) { categoryResult.textContent = "Select an existing category."; return; }
    if (!removing && (!replacement || replacement.includes(",") || replacement === source ||
        replacement.toLowerCase() === "uncategorised")) {
      categoryResult.textContent = "Enter a different category name without commas.";
      return;
    }
    const action = removing ? "Remove “" + source + "”" : "Rename “" + source + "” to “" + replacement + "”";
    if (!confirm(action + " on " + targets.length + " video(s)?")) return;
    const buttons = management.querySelectorAll("button");
    buttons.forEach(button => button.disabled = true);
    let saved = 0;
    const failures = [];
    try {
      for (const video of targets) {
        if (!current()) return;
        categoryResult.textContent = "Updating " + video.title + "…";
        const categories = categoryNames(video).filter(name => name !== source &&
          (!replacement || name.toLowerCase() !== replacement.toLowerCase()));
        if (replacement) categories.push(replacement);
        const description = video.description || "";
        try {
          await request("/" + encodeURIComponent(video.videoId), {
            method: "PATCH", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({description, categories, previous: [description, video.category]})
          });
          saved++;
        } catch (error) { failures.push(video.title + " — " + error.message); }
      }
      if (!current()) return;
      categoryResult.textContent = "Updated " + saved + " of " + targets.length + " videos." +
        (failures.length ? " Review and retry: " + failures.join(" · ") : "");
      management.elements.replacement.value = "";
      await Promise.all([refresh(), loadVideoCatalogue()]);
    } finally { buttons.forEach(button => button.disabled = false); }
  } : null;
  let lastResult;
  let refreshVersion = 0;
  async function refresh() {
    const version = ++refreshVersion;
    clearTimeout(panel.refreshTimer);
    if (!panel.open || panel.hidden) return;
    try {
      let page = await request();
      const videos = [...page.videos];
      while (current() && admin && page.after) {
        page = await request("?after=" + encodeURIComponent(page.after));
        videos.push(...page.videos);
      }
      if (!current() || version !== refreshVersion || panel.hidden) return;
      for (const video of videos) waitingUploads.delete(video.videoId);
      videos.push(...waitingUploads.values());
      cached = videos.sort((a,b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      if (admin) {
        document.querySelector("#review-count").textContent = cached.filter(video => video.status === "PENDING_REVIEW").length;
      }
      const snapshot = JSON.stringify(cached);
      if (snapshot !== lastResult) {
        lastResult = snapshot;
        if (admin) {
          const updateFilter = (id, label, values) => {
            const select = document.getElementById(id);
            const selected = select.value;
            const unique = [...new Set(values.filter(Boolean))].sort();
            select.replaceChildren(new Option(label, ""), ...unique.map(value => new Option(value, value)));
            if (unique.includes(selected)) select.value = selected;
          };
          updateFilter("admin-owner", "All uploaders", cached.map(video => video.owner));
          const names = cached.flatMap(categoryNames);
          updateFilter("admin-category", "All categories", names);
          updateFilter("managed-category", "Select a category", names.filter(name => name !== "Uncategorised"));
        }
        renderList();
      }
      if (linkedVideo) {
        const videoId = linkedVideo;
        linkedVideo = undefined;
        const submission = cached.find(video => video.videoId === videoId);
        if (submission) {
          for (const id of ["admin-status","admin-owner","admin-category"]) document.getElementById(id).value = "";
          document.querySelector("#admin-query").value = videoId;
          renderList();
        }
        if (submission?.status === "PENDING_REVIEW") await openReview(submission);
        else note.textContent = "This video is no longer awaiting review.";
      }
    } catch (e) { if (current()) note.textContent = e.message; }
    if (current() && version === refreshVersion && panel.open && !panel.hidden) panel.refreshTimer = setTimeout(refresh, 8000);
  }
  function renderList() {
    const search = document.querySelector("#admin-query").value.trim().toLowerCase();
    const state = document.querySelector("#admin-status").value;
    const owner = document.getElementById("admin-owner").value;
    const category = document.getElementById("admin-category").value;
    const videos = admin ? cached.filter(v => (!state || state === v.status) &&
      (!owner || owner === v.owner) &&
      (!category || (v.category || "Uncategorised").split(",").some(name => name.trim() === category)) &&
      [v.title,v.videoId,v.owner,v.category,v.species,v.habitat,v.filmingLocation].join(" ").toLowerCase().includes(search)) : cached;
    list.replaceChildren();
    if (!videos.length) list.textContent = cached.length ? "No matching videos." : "No videos yet.";
    for (const video of videos) {
      const row = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = video.title;
      const status = document.createElement("span");
      status.className = "owned-status";
      status.dataset.state = video.status;
      status.textContent = uploadStates[video.status] || video.status;
      info.append(title, status);
      const guidance = video.failureHelp || video.reviewReason || (video.status === "PENDING_REVIEW"
        ? "An administrator will review this video before it appears in the library."
        : video.status === "FAILED" ? "Inspect the processing error or try uploading a new copy." : "");
      if (guidance) {
        const help = document.createElement("p");
        help.textContent = guidance;
        info.append(help);
      }
      if (admin) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Video information";
        details.append(summary);
        const facts = document.createElement("dl");
        for (const [label, value] of Object.entries({
          Uploader: video.owner, Category: video.category, Description: video.description,
          Species: video.species, Habitat: video.habitat, "Filming location":video.filmingLocation,
          Uploaded: video.createdAt && new Date(video.createdAt).toLocaleString(),
          Published: video.publishedAt && new Date(video.publishedAt).toLocaleString(),
          Updated: video.updatedAt && new Date(video.updatedAt).toLocaleString(),
          "Video ID": video.videoId, Duration: video.duration, "Processing job": video.mediaConvertJobId,
          "Playback URL": video.streamUrl, "Failure reason": video.errorMessage
        })) {
          if (!value) continue;
          const term = document.createElement("dt");
          term.textContent = label;
          const description = document.createElement("dd");
          description.textContent = value;
          facts.append(term, description);
        }
        details.append(facts);
        info.append(details);
      }
      const actions = document.createElement("div");
      actions.className = "owned-actions";
      row.append(info, actions);
      if (video.status === "QUEUED") { list.append(row); continue; }
      const editButton = document.createElement("button");
      editButton.textContent = "Edit details";
      editButton.onclick = () => edit(video);
      actions.append(editButton);
      if (video.status === "PUBLISHED") {
        const watch = document.createElement("button");
        watch.type = "button";
        watch.textContent = "Watch video";
        watch.onclick = async () => {
          watch.disabled = true;
          try { await watchPublishedVideo(video.videoId, watch, current); }
          catch (error) { if (current()) note.textContent = error.message; }
          finally { watch.disabled = false; }
        };
        actions.append(watch);
      }
      if (admin && video.status === "PENDING_REVIEW") {
        const review = document.createElement("button");
        review.type = "button";
        review.textContent = "Review video";
        review.onclick = async () => {
          review.disabled = true;
          try { await openReview(video); }
          catch (error) { if (current()) note.textContent = error.message; }
          finally { review.disabled = false; }
        };
        actions.append(review);
      }
      if (["PUBLISHED", "FAILED", "PENDING_REVIEW", "REJECTED"].includes(video.status)) {
        const remove = document.createElement("button");
        remove.textContent = "Delete";
        remove.onclick = async () => {
          if (!confirm('Delete “' + video.title + '”' + (admin ? " from " + video.owner : "") + ' and its streaming files?')) return;
          remove.disabled = true;
          try {
            await request("/" + encodeURIComponent(video.videoId), {method:"DELETE"});
            if (!current()) return;
            note.textContent = "Deletion requested.";
            await Promise.all([refresh(),loadVideoCatalogue()]);
          } catch (e) { note.textContent = e.message; remove.disabled = false; }
        };
        actions.append(remove);
      }
      list.append(row);
    }
  }
  panel.ontoggle = refresh;
  if (panel.open) refresh();
  form.onsubmit = async event => {
    event.preventDefault();
    const file = form.elements.clip.files[0];
    const format = file?.name.match(/\.(mp4|mov)$/i)?.[1].toLowerCase();
    if (!format || file.size < 16 || file.size > 100000000) {
      note.textContent = "Choose an MP4 or MOV up to 100 MB."; return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    const meter = document.querySelector("#upload-meter");
    const progress = document.querySelector("#upload-progress");
    const percent = document.querySelector("#upload-percent");
    progress.removeAttribute("value");
    percent.textContent = "";
    note.textContent = "Preparing upload…";
    try {
      const title = form.elements.title.value.trim();
      const path = "?title=" + encodeURIComponent(title);
      const post = data => request(path, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
      const entered = picker.value === "new" ? custom.value.trim() : picker.value.slice(4);
      const known = Array.from(document.querySelector("#known-categories").options, o => o.value);
      const category = known.find(name => name.toLowerCase() === entered.toLowerCase()) ?? entered;
      if (category.includes(",") || (picker.value === "new" && !category)) throw new Error("Enter one category name without commas.");
      const {upload, uploadId} = await post({size:file.size, category, format});
      const fields = new FormData();
      for (const [name, value] of Object.entries(upload.fields)) fields.append(name, value);
      fields.append("file", file);
      meter.hidden = false;
      note.textContent = "Uploading " + file.name + "…";
      await transferVideo(upload.url, fields, value => {
        progress.value = value;
        percent.textContent = value + "%";
      });
      meter.hidden = true;
      note.textContent = "Checking video…";
      const {videoId} = await post({uploadId, category, format, ...readDiscovery(form)});
      if (!current()) return;
      if (videoId) waitingUploads.set(videoId, {videoId,title,status:"QUEUED",category,createdAt:new Date().toISOString()});
      form.reset();
      selectedClip.textContent = "";
      toggleCustom();
      note.textContent = "Upload received. Follow the video’s progress below.";
      await refresh();
    } catch (e) { note.textContent = e.message; }
    finally { meter.hidden = true; button.disabled = false; }
  };
}
