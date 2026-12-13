/* ============================================================
 * 看板娘组件 · 脚本（自包含，无外部依赖）
 * 引入：在宿主 HTML 底部 <script src="components/mascot.js"></script>
 * 暴露全局：window.MascotKit
 *   MascotKit.config({assetsDir:"assets"})     素材目录（默认 assets）
 *   MascotKit.mascotVideo("think"|"bow")       抽屉/弹层的看板娘视频位 HTML
 *   MascotKit.mountButton(container, opts)     挂一个举牌动画按钮
 *   MascotKit.flyMascot()                      触发飞行彩蛋（15 帧 + 数据流 + 爆字裂纹）
 *   MascotKit.bindRepeatTrigger(el, opts)      绑定"连点 N 次触发彩蛋"
 *   MascotKit.initIntro()                      绑定开场引导层（含打字机与开场语音）
 * ============================================================ */
(function (global) {
  "use strict";

  const cfg = {
    assetsDir: "assets",
    intro: {
      text: "算力充盈，链路畅通，欢迎来到午餐会的世界",
      name: "向导小姐",
      brand: "交大全球午餐会",
      skip: "点击任意处继续 ▶",
      voice: "intro_voice.wav",   // 相对 assetsDir；留空或文件缺失则静默跳过
      voiceVolume: 0.9,
      typeSpeed: 55,              // 每字毫秒
      hero: "cover_mascot.png",
      bg: "intro_bg.jpg"
    }
  };

  function asset(name) {
    if (!name) return "";
    return /^(https?:|data:|\/|\.)/.test(name) ? name : cfg.assetsDir + "/" + name;
  }

  /* ---------------- 组件 3：抽屉 / 弹层视频位 ---------------- */
  function mascotVideo(mode) {
    const src = asset(mode === "bow" ? "anim_bow.mp4" : "anim_search.mp4");
    return '<video src="' + src + '" autoplay loop muted playsinline></video>';
  }

  /* ---------------- 组件 2：举牌动画按钮 ---------------- */
  /* opts: {id, video, onClick, height, easter:{times}} */
  function mountButton(container, opts) {
    opts = opts || {};
    const sel = typeof container === "string" ? document.querySelector(container) : container;
    if (!sel) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mascot-btn";
    if (opts.id) btn.id = opts.id;
    if (opts.height) btn.style.height = opts.height + "px";
    btn.innerHTML =
      '<span class="mb-stage"><video class="mb-video" src="' + asset(opts.video || "mascot_btn.mp4") +
      '" autoplay muted loop playsinline></video></span>';
    btn.addEventListener("click", function () {
      if (typeof opts.onClick === "function") opts.onClick(btn);
    });
    if (opts.easter && opts.easter.times) {
      bindRepeatTrigger(btn, { times: opts.easter.times, onFire: flyMascot });
    }
    sel.appendChild(btn);
    return btn;
  }

  /* ---------------- 组件 4：飞行彩蛋 ---------------- */
  function showEaster(altText) {
    let el = document.getElementById("easterToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "easterToast";
      document.body.appendChild(el);
    }
    let ck = document.getElementById("crackLayer");
    if (!ck) {
      ck = document.createElement("div");
      ck.id = "crackLayer";
      ck.setAttribute("aria-hidden", "true");
      document.body.appendChild(ck);
    }
    el.innerHTML = '<img src="' + asset("burst_text.png") + '" alt="' + (altText || "必杀 数据洪流") + '">';
    buildCracks(ck);
    document.body.classList.add("shake");
    el.classList.add("show");
    clearTimeout(showEaster._t);
    showEaster._t = setTimeout(function () {
      el.classList.remove("show");
      ck.classList.remove("show");
      document.body.classList.remove("shake");
      setTimeout(function () { ck.innerHTML = ""; }, 400);
    }, 2600);
  }

  function buildCracks(layer) {
    layer.innerHTML = "";
    const W = window.innerWidth, H = window.innerHeight;
    const cx = W / 2, cy = H * 0.72;
    const R = Math.hypot(W, H) / 2 + 40;
    const NS = "http://www.w3.org/2000/svg";

    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "crack-svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("preserveAspectRatio", "none");

    const rand = function (m) { return Math.random() * m; };
    const spokes = 26;
    const paths = [];
    for (let i = 0; i < spokes; i++) {
      const base = (360 / spokes) * i + rand(14) - 7;
      let x = cx, y = cy, ang = base * Math.PI / 180;
      let d = "M " + x.toFixed(1) + " " + y.toFixed(1);
      const segs = 3 + (rand(3) | 0);
      for (let s = 0; s < segs; s++) {
        ang += (rand(26) - 13) * Math.PI / 180;
        const step = R * (0.15 + rand(0.18));
        x += Math.cos(ang) * step;
        y += Math.sin(ang) * step;
        d += " L " + x.toFixed(1) + " " + y.toFixed(1);
      }
      paths.push({ d: d, thin: Math.random() > 0.4 });
    }
    for (let i = 0; i < spokes; i++) {
      const a1 = (360 / spokes) * i * Math.PI / 180;
      const a2 = (360 / spokes) * ((i + 1) % spokes) * Math.PI / 180;
      for (let k = 0; k < 2; k++) {
        const r1 = R * (0.26 + rand(0.2)), r2 = R * (0.3 + rand(0.22));
        const x1 = cx + Math.cos(a1) * r1, y1 = cy + Math.sin(a1) * r1;
        const x2 = cx + Math.cos(a2) * r2, y2 = cy + Math.sin(a2) * r2;
        const mx = (x1 + x2) / 2 + (rand(40) - 20), my = (y1 + y2) / 2 + (rand(40) - 20);
        paths.push({
          d: "M " + x1.toFixed(1) + " " + y1.toFixed(1) + " L " + mx.toFixed(1) + " " + my.toFixed(1) + " L " + x2.toFixed(1) + " " + y2.toFixed(1),
          thin: true
        });
      }
    }
    paths.forEach(function (p) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", p.d);
      path.setAttribute("class", p.thin ? "thin" : "");
      path.setAttribute("stroke-width", p.thin ? "1.2" : "3.2");
      svg.appendChild(path);
    });
    layer.appendChild(svg);
    requestAnimationFrame(function () { layer.classList.add("show"); });
  }

  function flyMascot() {
    if (document.getElementById("flyMascot")) return;
    const layer = document.createElement("div");
    layer.id = "flyMascot";
    layer.className = "fly-layer";
    const mascot = document.createElement("div");
    mascot.className = "fly-mascot";
    const frames = [];
    for (let n = 1; n <= 15; n++) {
      frames.push('<img class="fr f' + n + '" src="' + asset("fly_" + n + ".png") + '" alt="看板娘">');
    }
    mascot.innerHTML = frames.join("");
    layer.appendChild(mascot);
    document.body.appendChild(layer);

    const releaseOne = function () {
      const p = document.createElement("span");
      p.className = "fly-bin";
      p.textContent = Math.random() > 0.5 ? "1" : "0";
      p.style.fontSize = (10 + Math.random() * 14).toFixed(0) + "px";
      const r = mascot.getBoundingClientRect();
      p.style.left = (r.left - Math.random() * 40) + "px";
      p.style.top = (r.top - 40 + Math.random() * (r.height + 80)) + "px";
      layer.appendChild(p);
      const back = 120 + Math.random() * 180;
      const drop = 300 + Math.random() * 260;
      const rot = Math.random() * 60 - 30;
      const dur = 1400 + Math.random() * 800;
      const t0 = performance.now();
      const animate = function (now) {
        if (!layer.isConnected) return;
        const k = Math.min(1, (now - t0) / dur);
        const ease = k * k;
        p.style.transform = "translate(" + (-back * k).toFixed(1) + "px," + (drop * ease).toFixed(1) + "px) rotate(" + (rot * k).toFixed(1) + "deg) scale(" + (1 - k * 0.5).toFixed(2) + ")";
        p.style.opacity = Math.max(0, k < 0.12 ? k / 0.12 : (1 - k * 0.85)).toFixed(2);
        p.style.filter = "blur(" + (k * 3).toFixed(1) + "px)";
        if (k < 1) requestAnimationFrame(animate); else p.remove();
      };
      requestAnimationFrame(animate);
    };

    const spawn = function () {
      if (!layer.isConnected) return;
      for (let i = 0; i < 10; i++) releaseOne();
      requestAnimationFrame(spawn);
    };
    spawn();
    showEaster("必杀 数据洪流");
    setTimeout(function () { layer.remove(); }, 3200);
  }

  /* 连点 N 次触发（默认 6 次，1.5s 内连点有效） */
  function bindRepeatTrigger(el, opts) {
    if (!el) return;
    opts = opts || {};
    const times = opts.times || 6;
    const windowMs = opts.windowMs || 1500;
    let clicks = 0, timer = null;
    el.addEventListener("click", function () {
      clicks++;
      clearTimeout(timer);
      timer = setTimeout(function () { clicks = 0; }, windowMs);
      if (clicks >= times) {
        clicks = 0;
        (typeof opts.onFire === "function" ? opts.onFire : flyMascot)();
      }
    });
  }

  /* ---------------- 组件 1：开场 GALGAME 引导层 ---------------- */
  function initIntro() {
    const overlay = document.getElementById("introOverlay");
    if (!overlay || overlay.dataset.mkBound) return;
    overlay.dataset.mkBound = "1";

    const hero = document.getElementById("introHero");
    const textEl = document.getElementById("introText");
    if (!textEl) { overlay.remove(); return; }
    if (hero && !hero.getAttribute("src")) hero.src = asset(cfg.intro.hero);
    if (hero) hero.alt = cfg.intro.name || "";
    const nameEl = overlay.querySelector(".intro-name");
    if (nameEl) nameEl.textContent = cfg.intro.name || "";
    const brandEl = overlay.querySelector(".intro-brand");
    if (brandEl) brandEl.textContent = cfg.intro.brand || "";
    const skipEl = overlay.querySelector(".intro-skip");
    if (skipEl) skipEl.textContent = cfg.intro.skip || "";

    const line = cfg.intro.text || "";
    let typed = false, leaving = false;

    let i = 0;
    const cursor = '<span class="cursor"></span>';
    function typeStep() {
      i++;
      textEl.textContent = line.slice(0, i);
      textEl.insertAdjacentHTML("beforeend", cursor);
      if (i < line.length) setTimeout(typeStep, cfg.intro.typeSpeed); else typed = true;
    }
    setTimeout(typeStep, 300);

    function playIntroVoice() {
      if (!cfg.intro.voice) return;
      try {
        const v = new Audio(asset(cfg.intro.voice));
        v.volume = cfg.intro.voiceVolume;
        const p = v.play();
        if (p && p.catch) p.catch(function () {});
      } catch (e) { /* 音频缺失则跳过 */ }
    }

    function enterMain() {
      if (leaving) return;
      leaving = true;
      playIntroVoice();
      if (hero) hero.classList.add("leave");
      setTimeout(function () {
        overlay.classList.add("away");
        setTimeout(function () { overlay.remove(); }, 520);
      }, 600);
    }

    overlay.addEventListener("click", function () {
      if (!typed) { textEl.textContent = line; typed = true; return; }
      enterMain();
    });
  }

  const api = {
    get assetsDir() { return cfg.assetsDir; },
    set assetsDir(v) { cfg.assetsDir = v; },
    introConfig: cfg.intro,
    config: function (o) {
      o = o || {};
      if (o.assetsDir) cfg.assetsDir = o.assetsDir;
      if (o.intro) Object.assign(cfg.intro, o.intro);
      return api;
    },
    mascotVideo: mascotVideo,
    mascotSVG: mascotVideo,      // 兼容旧调用
    mountButton: mountButton,
    flyMascot: flyMascot,
    bindRepeatTrigger: bindRepeatTrigger,
    initIntro: initIntro
  };

  global.MascotKit = api;

  // 若宿主页面在脚本前已放好 #introOverlay，DOM 就绪后自动绑定
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initIntro);
  } else {
    initIntro();
  }
})(window);