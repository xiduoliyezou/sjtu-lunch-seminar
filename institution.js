(function () {
  "use strict";

  const data = window.LUNCH_DATA;
  const params = new URLSearchParams(window.location.search);
  const institutionId = params.get("id");
  const institution = data && data.institutions.find((item) => item.id === institutionId);
  const searchInput = document.getElementById("lecture-search");

  function makeElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function showNotFound() {
    document.title = "未找到单位 · 全球午餐会";
    const main = document.querySelector(".detail-shell");
    main.replaceChildren();
    const section = makeElement("section", "not-found");
    section.append(makeElement("h1", "", "未找到该讲者单位"));
    section.append(makeElement("p", "", "链接可能不完整，或数据文件尚未更新。"));
    const back = makeElement("a", "", "← 返回 3D 星图");
    back.href = "index.html?view=atlas";
    section.append(back);
    main.append(section);
    document.getElementById("detail-source").textContent = "全球午餐会讲者单位星图";
  }

  function displayLocation(item) {
    if (item.locationPrecision === "country") {
      return `${item.region} · 城市未公开（使用国家代表位置）`;
    }
    return `${item.region} · ${item.sourceCity || item.city}`;
  }

  function createLectureVideo(lecture, bv) {
    const button = makeElement("button", "lecture-video");
    button.type = "button";
    button.setAttribute("aria-label", `播放回放：${lecture.title}`);
    button.title = "播放回放";

    const cover = document.createElement("img");
    cover.src = `assets/covers/${bv}.jpg`;
    cover.alt = `${lecture.title} 原视频封面`;
    cover.loading = "lazy";
    cover.addEventListener("error", () => {
      cover.remove();
      button.classList.add("is-missing");
    });

    const play = makeElement("span", "lecture-video-play");
    play.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6.8v10.4a1 1 0 0 0 1.5.86l8.1-5.2a1 1 0 0 0 0-1.72l-8.1-5.2A1 1 0 0 0 9 6.8Z" fill="currentColor"/></svg>';
    button.append(cover, play, makeElement("span", "lecture-video-badge", "回放"));
    button.addEventListener("click", () => openVideo(lecture, bv));
    return button;
  }

  function ensureVideoModal() {
    let modal = document.getElementById("video-modal");
    if (modal) return modal;
    modal = makeElement("div", "video-modal");
    modal.id = "video-modal";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="video-modal-backdrop" data-close="true"></div>
      <div class="video-modal-panel" role="dialog" aria-modal="true" aria-label="讲座回放">
        <button class="video-modal-close" type="button" aria-label="关闭回放">×</button>
        <div class="video-modal-frame"></div>
        <div class="video-modal-meta">
          <strong></strong>
          <span></span>
          <a target="_blank" rel="noopener noreferrer">在 B 站打开 ↗</a>
        </div>
      </div>`;
    document.body.append(modal);
    modal.querySelector(".video-modal-close").addEventListener("click", closeVideo);
    modal.querySelector(".video-modal-backdrop").addEventListener("click", closeVideo);
    return modal;
  }

  function openVideo(lecture, bv) {
    const modal = ensureVideoModal();
    const frame = modal.querySelector(".video-modal-frame");
    frame.replaceChildren();
    const iframe = document.createElement("iframe");
    iframe.src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bv)}&page=1&autoplay=1&high_quality=1&danmaku=0`;
    iframe.title = lecture.title;
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.loading = "eager";
    frame.append(iframe);
    modal.querySelector(".video-modal-meta strong").textContent = lecture.title;
    modal.querySelector(".video-modal-meta span").textContent = `${lecture.speakers} · ${lecture.date}`;
    const external = modal.querySelector(".video-modal-meta a");
    external.href = lecture.url || `https://www.bilibili.com/video/${bv}/`;
    modal.hidden = false;
    document.documentElement.classList.add("has-video-modal");
    modal.querySelector(".video-modal-close").focus();
  }

  function closeVideo() {
    const modal = document.getElementById("video-modal");
    if (!modal || modal.hidden) return;
    modal.querySelector(".video-modal-frame").replaceChildren();
    modal.hidden = true;
    document.documentElement.classList.remove("has-video-modal");
  }

  function createLectureCard(lecture) {
    const [year, month, day] = lecture.date.split("-");
    const article = makeElement("article", "lecture-card");
    article.dataset.lectureId = lecture.id;

    const date = makeElement("time", "lecture-date");
    date.dateTime = lecture.date;
    date.append(makeElement("strong", "", `${month}.${day}`));
    date.append(makeElement("span", "", year));

    const content = makeElement("div", "lecture-content");
    content.append(makeElement("h3", "", lecture.title));
    const speakers = makeElement("p", "lecture-speakers");
    speakers.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="3.2" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 20c.4-4.1 2.8-6.2 6.5-6.2s6.1 2.1 6.5 6.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    speakers.append(document.createTextNode(`讲者：${lecture.speakers}`));
    content.append(speakers);
    if (lecture.sourceNote) {
      content.append(makeElement("p", "lecture-source-note", lecture.sourceNote));
    }

    const bv = lecture.bv && lecture.bv !== "—" ? lecture.bv : "";
    const links = Array.isArray(lecture.links) && lecture.links.length
      ? lecture.links
      : lecture.url ? [{ label: "相关资料", url: lecture.url }] : [];
    const secondaryLinks = bv
      ? links.filter((link) => !link.url.includes("bilibili.com"))
      : links;

    const media = makeElement("div", "lecture-media");
    if (bv) media.append(createLectureVideo(lecture, bv));

    const linkGroup = makeElement("div", "lecture-links");
    if (!secondaryLinks.length && !bv) {
      linkGroup.append(makeElement("span", "lecture-no-link", "暂无公开回放"));
    } else {
      secondaryLinks.slice(0, 3).forEach((link) => {
        const isBilibili = link.url.includes("bilibili.com");
        const anchor = makeElement("a", "video-link");
        anchor.href = link.url;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.setAttribute("aria-label", `${link.label}：${lecture.title}`);
        anchor.innerHTML = isBilibili
          ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3" stroke="currentColor" stroke-width="1.5"/><path d="m10 9 5 3.5-5 3.5V9Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="m8 3 2 2m6-2-2 2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 13a4 4 0 0 0 5.7.1l2.1-2.1a4 4 0 0 0-5.7-5.7L11 6.4M14 11a4 4 0 0 0-5.7-.1l-2.1 2.1a4 4 0 0 0 5.7 5.7l1.1-1.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
        anchor.append(document.createTextNode(link.label));
        linkGroup.append(anchor);
      });
    }
    if (linkGroup.childElementCount) media.append(linkGroup);

    article.append(date, content, media);
    return article;
  }

  function renderLectures(query) {
    const normalized = query.trim().toLocaleLowerCase();
    const talks = institution.talks.filter((lecture) => {
      if (!normalized) return true;
      return `${lecture.title} ${lecture.speakers} ${lecture.date}`.toLocaleLowerCase().includes(normalized);
    });
    const list = document.getElementById("lecture-list");
    list.replaceChildren();
    talks.forEach((lecture) => list.append(createLectureCard(lecture)));
    document.getElementById("lecture-result-count").textContent = normalized
      ? `找到 ${talks.length} / ${institution.talkCount} 场讲座`
      : `共 ${institution.talkCount} 场讲座`;
    document.getElementById("lecture-empty").hidden = talks.length !== 0;
  }

  function initialize() {
    if (!institution) {
      showNotFound();
      return;
    }
    document.title = `${institution.name} · 讲座记录`;
    document.getElementById("institution-name").textContent = institution.name;
    document.getElementById("institution-location").textContent = displayLocation(institution);
    document.getElementById("precision-badge").textContent = institution.locationPrecision === "country"
      ? "国家代表位置 · 非精确地址"
      : "城市级定位 · 主地球使用城市坐标";
    document.getElementById("institution-talks").textContent = institution.talkCount;
    document.getElementById("institution-speakers").textContent = institution.speakerCount;
    const years = institution.talks.map((lecture) => Number(lecture.date.slice(0, 4)));
    const earliest = Math.min(...years);
    const latest = Math.max(...years);
    document.getElementById("institution-years").textContent = earliest === latest ? earliest : `${earliest}—${latest}`;
    const backLink = document.getElementById("back-link");
    backLink.href = `index.html?view=atlas&country=${encodeURIComponent(institution.countryId)}`;
    // 回到看板时直接进入星图视图；星图会读取 sessionStorage 里的相机快照，
    // 因此返回后仍停在离开前的国家与角度。
    const brandLink = document.querySelector(".detail-topbar .brand");
    if (brandLink) brandLink.href = "index.html?view=atlas";
    document.getElementById("detail-source").textContent = `数据来源：${data.meta.source} · ${data.meta.locationNote}`;
    searchInput.addEventListener("input", () => renderLectures(searchInput.value));
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        searchInput.value = "";
        renderLectures("");
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeVideo();
    });
    renderLectures("");
  }

  initialize();
})();
