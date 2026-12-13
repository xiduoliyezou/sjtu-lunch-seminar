/* ============================================================
 * BGM 背景音乐组件 · 脚本（自包含，无外部依赖）
 * 引入：在宿主 HTML 底部 <script src="components/bgm.js"></script>
 * 用法：
 *   BgmKit.init({
 *     src: "assets/bgm.mp3",      // 音频地址（必填）
 *     volume: 0.85,               // 音量 0~1
 *     button: "#musicBtn",        // 已有按钮选择器；不传则自动在右上角挂一个
 *     labels: {on:"♪ 背景音乐：播放中", off:"♪ 背景音乐：未开启", paused:"♪ 背景音乐：已暂停"},
 *     fx: true                    // 是否启用播放特效层（扫描线/流星/频谱柱/雷霆）
 *   });
 * 额外接口：BgmKit.toggle() / BgmKit.play() / BgmKit.pause() / BgmKit.isPlaying()
 * ============================================================ */
(function (global) {
  "use strict";

  const state = {
    audio: null,
    btn: null,
    fx: null,
    stars: null,
    bars: null,
    barEls: [],
    on: false,
    audioCtx: null,
    analyser: null,
    analyserReady: false,
    rafId: null,
    boltTimer: null,
    boltL: null,
    boltR: null,
    labels: {
      on: "♪ 背景音乐：播放中",
      off: "♪ 背景音乐：未开启",
      paused: "♪ 背景音乐：已暂停"
    }
  };

  /* ---------------- 特效层 DOM ---------------- */
  function ensureFxLayer(withBars) {
    if (state.fx) return;
    const layer = document.createElement("div");
    layer.id = "fxLayer";
    layer.setAttribute("aria-hidden", "true");
    layer.innerHTML =
      '<div id="fxScan"></div>' +
      '<div id="fxStars"></div>' +
      '<div id="fxBars"></div>' +
      '<div class="fx-current left"></div>' +
      '<div class="fx-current right"></div>';
    document.body.appendChild(layer);
    state.fx = layer;
    state.stars = layer.querySelector("#fxStars");
    state.bars = layer.querySelector("#fxBars");
    state.boltL = layer.querySelector(".fx-current.left");
    state.boltR = layer.querySelector(".fx-current.right");
    buildStars();
    if (withBars) buildBars();
    buildBolt(state.boltL);
    buildBolt(state.boltR);
  }

  function buildStars() {
    for (let i = 0; i < 22; i++) {
      const s = document.createElement("div");
      s.className = "fx-star";
      s.style.left = (Math.random() * 100) + "%";
      s.style.height = (22 + Math.random() * 34) + "px";
      s.style.animationDuration = (1.4 + Math.random() * 2.2) + "s";
      s.style.animationDelay = (Math.random() * 3) + "s";
      s.style.opacity = (0.35 + Math.random() * 0.5).toFixed(2);
      state.stars.appendChild(s);
    }
  }

  function buildBars() {
    const N = 42;
    for (let i = 0; i < N; i++) {
      const b = document.createElement("div");
      b.className = "fx-bar";
      b.style.setProperty("--h", (0.4 + Math.random() * 0.6).toFixed(2));
      b.style.animationDuration = (0.7 + Math.random() * 0.7) + "s";
      b.style.animationDelay = (Math.random() * 0.8) + "s";
      state.bars.appendChild(b);
      state.barEls.push(b);
    }
  }

  /* ---------------- 两侧雷霆电弧 ---------------- */
  function boltPath(x0, y0, x1, y1, seg, spread) {
    let pts = [[x0, y0]];
    for (let i = 1; i < seg; i++) {
      const t = i / seg;
      const x = x0 + (x1 - x0) * t + (Math.random() - 0.5) * spread;
      const y = y0 + (y1 - y0) * t + (Math.random() - 0.5) * spread;
      pts.push([x, y]);
    }
    pts.push([x1, y1]);
    return pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  }

  function buildBolt(container) {
    if (!container) return;
    container.innerHTML = "";
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 200 1000");
    svg.setAttribute("preserveAspectRatio", "none");
    const main = document.createElementNS(NS, "path");
    main.setAttribute("d", boltPath(20, 0, 60, 1000, 14, 40));
    main.setAttribute("class", "bolt main");
    svg.appendChild(main);
    const branches = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < branches; i++) {
      const by = 150 + Math.random() * 600;
      const b = document.createElementNS(NS, "path");
      b.setAttribute("d", boltPath(30, by, Math.random() * 120 + 10, by + 120 + Math.random() * 160, 5, 28));
      b.setAttribute("class", "bolt branch");
      svg.appendChild(b);
    }
    container.appendChild(svg);
  }

  function refreshBolts() {
    buildBolt(state.boltL);
    buildBolt(state.boltR);
  }

  /* ---------------- 真实频谱（可选增强） ----------------
   * file:// 下不同浏览器对本地音频 + Web Audio 的兼容性不一，这里直接跳过，
   * 退回 CSS 模拟频谱，避免出现"点了没声音"的问题。 */
  function ensureAnalyser() {
    if (state.analyserReady) return;
    if (location.protocol === "file:") { state.analyserReady = false; return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { state.analyserReady = false; return; }
      state.audioCtx = state.audioCtx || new AC();
      const src = state.audioCtx.createMediaElementSource(state.audio);
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 128;
      state.analyser.smoothingTimeConstant = 0.75;
      src.connect(state.analyser);
      state.analyser.connect(state.audioCtx.destination);
      state.analyserReady = true;
    } catch (e) {
      state.analyserReady = false;
    }
  }

  function driveBars() {
    if (!state.on) { state.rafId = null; return; }
    const an = state.analyser;
    if (an && state.analyserReady && state.audioCtx && state.audioCtx.state === "running") {
      const data = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(data);
      const n = state.barEls.length;
      for (let i = 0; i < n; i++) {
        const idx = Math.floor(i / n * data.length * 0.7);
        const v = data[idx] / 255;
        state.barEls[i].style.transform = "scaleY(" + (0.18 + Math.max(0, v) * 0.82).toFixed(2) + ")";
      }
    }
    state.rafId = requestAnimationFrame(driveBars);
  }

  /* ---------------- UI ---------------- */
  function setUI(on, label) {
    state.on = on;
    if (state.btn) {
      state.btn.classList.toggle("on", on);
      state.btn.textContent = label;
    }
    if (state.fx) state.fx.classList.toggle("show", on);
  }

  function errText() {
    const e = state.audio && state.audio.error;
    if (!e) return "未知错误";
    switch (e.code) {
      case e.MEDIA_ERR_NETWORK: return "网络/本地读取失败";
      case e.MEDIA_ERR_DECODE: return "解码失败";
      case e.MEDIA_ERR_SRC_NOT_SUPPORTED: return "格式不支持";
      case e.MEDIA_ERR_ABORTED: return "加载被中止";
      default: return "code " + e.code;
    }
  }

  function play() {
    ensureAnalyser();
    if (state.audioCtx && state.audioCtx.state === "suspended") {
      state.audioCtx.resume().catch(function () {});
    }
    const start = function () {
      setUI(true, state.labels.on);
      if (!state.rafId) driveBars();
      if (!state.boltTimer) state.boltTimer = setInterval(refreshBolts, 1000);
    };
    const fail = function () {
      setUI(false, "♪ 背景音乐：" + errText() + "，点此重试");
    };
    const p = state.audio.play();
    if (p && p.catch) {
      p.then(start).catch(function () {
        const p2 = state.audio.play();
        if (p2 && p2.catch) p2.then(start).catch(fail);
        else start();
      });
    } else {
      start();
    }
  }

  function pause() {
    state.audio.pause();
    setUI(false, state.labels.paused);
    if (state.rafId) { cancelAnimationFrame(state.rafId); state.rafId = null; }
    if (state.boltTimer) { clearInterval(state.boltTimer); state.boltTimer = null; }
  }

  function toggle() {
    if (state.on) pause(); else play();
  }

  /* ---------------- 初始化 ---------------- */
  function init(opts) {
    opts = opts || {};
    if (state.audio) return api; // 只初始化一次
    if (!opts.src) { console.warn("[BgmKit] 缺少 src"); return api; }
    if (opts.labels) Object.assign(state.labels, opts.labels);

    // 音频元素
    let audio = document.getElementById("bgmAudio");
    if (!audio) {
      audio = document.createElement("audio");
      audio.id = "bgmAudio";
      audio.loop = true;
      audio.preload = "auto";
      document.body.appendChild(audio);
    }
    audio.src = opts.src;
    audio.volume = typeof opts.volume === "number" ? opts.volume : 0.85;
    state.audio = audio;

    // 按钮：优先绑定宿主已有按钮，否则自动挂一个悬浮按钮
    let btn = opts.button ? document.querySelector(opts.button) : null;
    if (!btn && opts.mount !== false) {
      btn = document.createElement("button");
      btn.id = "bgmFloatBtn";
      btn.type = "button";
      btn.textContent = state.labels.off;
      document.body.appendChild(btn);
    }
    if (btn) {
      btn.classList.add("music-btn");
      btn.textContent = state.labels.off;
      btn.addEventListener("click", toggle);
      state.btn = btn;
    }

    // 特效层
    if (opts.fx !== false) ensureFxLayer(opts.bars !== false);

    // 加载失败提示
    audio.addEventListener("error", function () {
      if (state.on) setUI(false, "♪ 背景音乐：" + errText() + "，点此重试");
    });

    // 若宿主想用键盘/程序控制
    api.play = play;
    api.pause = pause;
    api.toggle = toggle;
    api.isPlaying = function () { return state.on; };
    api.setButton = function (sel) {
      const b = document.querySelector(sel);
      if (!b) return;
      if (state.btn) state.btn.classList.remove("music-btn");
      state.btn = b;
      b.classList.add("music-btn");
      b.textContent = state.on ? state.labels.on : state.labels.off;
      b.addEventListener("click", toggle);
    };
    return api;
  }

  const api = {
    init: init,
    play: function () { if (state.audio) play(); },
    pause: function () { if (state.audio) pause(); },
    toggle: function () { if (state.audio) toggle(); },
    isPlaying: function () { return state.on; }
  };

  global.BgmKit = api;
})(window);