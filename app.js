(function () {
  "use strict";

  const data = window.LUNCH_DATA;
  const globeElement = document.getElementById("globe");
  const loadingElement = document.getElementById("loading");
  const pinElement = document.getElementById("map-pin");
  const hoverCard = document.getElementById("hover-card");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (!data || !window.echarts) {
    showFatalError(new Error("本地数据或 ECharts 库未正确载入。"));
    return;
  }

  const countries = data.countries;
  const institutions = data.institutions;
  const countryById = new Map(countries.map((country) => [country.id, country]));
  const countryByMapName = new Map(countries.map((country) => [country.mapName, country]));
  const institutionById = new Map(institutions.map((institution) => [institution.id, institution]));
  const CITY_PROVINCE = {
    "上海": "上海", "北京": "北京", "深圳": "广东", "成都": "四川",
    "杭州": "浙江", "郑州": "河南", "武汉": "湖北", "香港": "香港",
  };
  const CITY_DETAIL_MAPS = {
    "上海": { map: "city-shanghai", radius: 0.12 },
    "北京": { map: "city-beijing", radius: 0.12 },
    "深圳": { map: "city-shenzhen", radius: 0.10 },
    "杭州": { map: "city-hangzhou", radius: 0.12 },
    "新加坡": { map: "city-singapore", radius: 0.02 },
  };
  const COUNTRY_SEARCH_ALIASES = {
    china: ["中国", "china", "prc"],
    usa: ["美国", "usa", "us", "united states", "america"],
    uk: ["英国", "uk", "united kingdom", "britain"],
    germany: ["德国", "germany", "deutschland"],
    singapore: ["新加坡", "singapore"],
    australia: ["澳大利亚", "australia"],
    canada: ["加拿大", "canada"],
    switzerland: ["瑞士", "switzerland"],
  };
  const TALK_TIERS = [
    { id: "low", label: "1 场", min: 1, max: 1, color: "#fac858", glow: "rgba(250,200,88,.72)" },
    { id: "mid", label: "2–3 场", min: 2, max: 3, color: "#91cc75", glow: "rgba(145,204,117,.72)" },
    { id: "high", label: "4+ 场", min: 4, max: Infinity, color: "#66ccff", glow: "rgba(102,204,255,.78)" },
  ];
  // Keep points on the sphere surface; use bump mapping for relief instead of
  // lifting markers above displaced terrain.
  const POINT_ALTITUDE = 0;
  const BASE_TEXTURE = "assets/earth-day-graded-seamless.jpg?v=8k";
  const HEIGHT_TEXTURE = "assets/earth-height-seamless.jpg?v=8k";
  const RETURN_VIEW_KEY = "lunchAtlas:returnView";
  const RETURN_VIEW_TTL = 30 * 60 * 1000;
  const provinceByName = new Map();
  const state = {
    selectedCountryId: null,
    selectedProvinceName: null,
    selectedCityKey: null,
    focusedUnitId: null,
    searchMatches: [],
    searchCountries: [],
    rotationPreferred: false,
    rotating: false,
  };

  // The detail page's back link restores this snapshot, so returning to the
  // globe lands directly on the previous camera position instead of rotating
  // from the initial view.
  const returnView = readReturnView();
  if (returnView) {
    state.selectedCountryId = returnView.selectedCountryId || null;
    state.selectedProvinceName = returnView.selectedProvinceName || null;
    state.selectedCityKey = returnView.selectedCityKey || null;
    state.focusedUnitId = returnView.focusedUnitId || null;
    state.rotating = Boolean(returnView.rotating);
    state.rotationPreferred = state.rotating;
  }

  let globeChart;
  let mapChart;
  let insetOverviewChart = null;
  let insetDetailChart = null;
  let focusPulseTimer = null;
  let focusPulseExpanded = false;
  let lastUnitHoverAt = 0;
  let clusterClickTimer = null;

  function readReturnView() {
    try {
      const raw = sessionStorage.getItem(RETURN_VIEW_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(RETURN_VIEW_KEY);
      const snapshot = JSON.parse(raw);
      if (!snapshot || Date.now() - Number(snapshot.savedAt || 0) > RETURN_VIEW_TTL) return null;
      if (
        !Number.isFinite(snapshot.alpha)
        || !Number.isFinite(snapshot.beta)
        || !Number.isFinite(snapshot.distance)
      ) return null;
      return snapshot;
    } catch (error) {
      return null;
    }
  }

  function saveReturnView() {
    if (!globeChart) return;
    try {
      const view = globeChart.getOption().globe[0].viewControl;
      sessionStorage.setItem(RETURN_VIEW_KEY, JSON.stringify({
        alpha: view.alpha,
        beta: view.beta,
        distance: view.distance,
        selectedCountryId: state.selectedCountryId,
        selectedProvinceName: state.selectedProvinceName,
        selectedCityKey: state.selectedCityKey,
        focusedUnitId: state.focusedUnitId,
        rotating: state.rotating,
        savedAt: Date.now(),
      }));
    } catch (error) {
      // Session storage can be unavailable in private or file modes.
    }
  }

  function showFatalError(error) {
    loadingElement.classList.add("is-loaded");
    document.getElementById("fatal-error").hidden = false;
    document.getElementById("error-detail").textContent = String(error && error.message ? error.message : error);
    console.error(error);
  }

  function detailUrl(institution) {
    return `institution.html?id=${encodeURIComponent(institution.id)}`;
  }

  function displayLocation(institution) {
    const region = institution.region || institution.country;
    if (institution.locationPrecision === "country") {
      return `${region} · 城市未公开（国家代表位置）`;
    }
    return `${region} · ${institution.city}`;
  }

  function initializeMetadata() {
    document.getElementById("stat-talks").textContent = data.meta.lectureCount;
    document.getElementById("stat-units").textContent = data.meta.institutionCount;
    document.getElementById("stat-years").textContent = `${data.meta.yearStart}—${data.meta.yearEnd}`;
    document.getElementById("source-name").textContent = data.meta.source;
    document.getElementById("location-note").textContent = data.meta.locationNote;
  }

  function createElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function talkTier(talkCount) {
    return TALK_TIERS.find((tier) => talkCount >= tier.min && talkCount <= tier.max) || TALK_TIERS[0];
  }

  function hexToRgba(hex, alpha) {
    const value = hex.replace("#", "");
    const red = parseInt(value.slice(0, 2), 16);
    const green = parseInt(value.slice(2, 4), 16);
    const blue = parseInt(value.slice(4, 6), 16);
    return `rgba(${red},${green},${blue},${alpha})`;
  }

  function provinceTier(provinceName) {
    return dominantTier(provinceUnits(provinceName));
  }

  function institutionProvince(institution) {
    return institution.countryId === "china" ? CITY_PROVINCE[institution.city] || null : null;
  }

  function provinceUnits(provinceName) {
    return institutions.filter((institution) => institutionProvince(institution) === provinceName);
  }

  let denseProvinceCache = null;

  function denseProvinceSet() {
    if (!denseProvinceCache) {
      denseProvinceCache = new Set(
        Array.from(provinceByName.keys()).filter((name) => provinceUnits(name).length >= 3),
      );
    }
    return denseProvinceCache;
  }

  function institutionCityKey(institution) {
    return `${institution.countryId}:${institution.city}`;
  }

  function cityClusters() {
    const groups = new Map();
    institutions.forEach((institution) => {
      if (institution.locationPrecision !== "city") return;
      const key = institutionCityKey(institution);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          city: institution.city,
          countryId: institution.countryId,
          provinceName: institutionProvince(institution),
          coord: institution.baseCoord.slice(),
          units: [],
        });
      }
      groups.get(key).units.push(institution);
    });
    return Array.from(groups.values()).filter((group) => group.units.length >= 3);
  }

  function countryUnits(countryId) {
    return institutions.filter((institution) => institution.countryId === countryId);
  }

  let denseCountryCache = null;

  function denseCountrySet() {
    if (!denseCountryCache) {
      denseCountryCache = new Set(cityClusters().map((cluster) => cluster.countryId));
    }
    return denseCountryCache;
  }

  function dominantTier(units) {
    if (!units.length) return TALK_TIERS[0];
    const counts = new Map(TALK_TIERS.map((tier) => [tier.id, 0]));
    units.forEach((unit) => {
      const id = talkTier(unit.talkCount).id;
      counts.set(id, counts.get(id) + 1);
    });
    return TALK_TIERS.reduce((best, tier) =>
      counts.get(tier.id) > counts.get(best.id) ? tier : best, TALK_TIERS[0]);
  }

  function countryTier(countryId) {
    return dominantTier(countryUnits(countryId));
  }

  function geometryCenter(geometry) {
    let minLongitude = 180;
    let maxLongitude = -180;
    let minLatitude = 90;
    let maxLatitude = -90;
    function visit(node) {
      if (!Array.isArray(node)) return;
      if (typeof node[0] === "number" && typeof node[1] === "number") {
        minLongitude = Math.min(minLongitude, node[0]);
        maxLongitude = Math.max(maxLongitude, node[0]);
        minLatitude = Math.min(minLatitude, node[1]);
        maxLatitude = Math.max(maxLatitude, node[1]);
        return;
      }
      node.forEach(visit);
    }
    visit(geometry.coordinates);
    return [(minLongitude + maxLongitude) / 2, (minLatitude + maxLatitude) / 2];
  }

  function initializeProvinces() {
    const map = echarts.getMap("china");
    if (!map || !map.geoJson) throw new Error("中国省级地图未正确载入。");
    map.geoJson.features.forEach((feature) => {
      const name = feature.properties && feature.properties.name;
      if (!name) return;
      const center = feature.properties.cp || feature.properties.center;
      const focus = Array.isArray(center) && center.length >= 2 ? center : geometryCenter(feature.geometry);
      provinceByName.set(name, { name, focus });
    });
  }

  function closestTargetCoord(coord) {
    const view = globeChart.getOption().globe[0].viewControl;
    const currentBeta = Number(view.beta) || 0;
    // Globe target beta is longitude + 90°. Adding full turns picks the shortest rotation.
    const turns = Math.round((currentBeta - (coord[0] + 90)) / 360);
    return [coord[0] + turns * 360, coord[1]];
  }

  function renderCountryList() {
    const list = document.getElementById("country-list");
    list.replaceChildren();
    countries.forEach((country) => {
      const button = createElement("button", "country-button");
      button.type = "button";
      button.dataset.countryId = country.id;
      button.style.setProperty("--country-color", "#68b8c8");
      button.setAttribute("aria-label", `放大${country.name}，${country.unitCount}家单位，${country.talkCount}场讲座`);
      button.append(createElement("i"));
      button.append(createElement("span", "", country.name));
      button.append(createElement("small", "", country.unitCount));
      button.addEventListener("click", () => selectCountry(country.id));
      list.append(button);
    });
  }

  function textureData() {
    // Country-level highlight is intentionally off. Dense provinces are
    // highlighted individually by the China province layer below.
    return countries.map((country) => {
      const selected = state.selectedCountryId === country.id;
      return {
        name: country.mapName,
        value: country.talkCount,
        itemStyle: {
          areaColor: "rgba(0,0,0,0)",
          borderColor: selected ? "#8fe4ff" : "rgba(0,0,0,0)",
          borderWidth: selected ? 1 : 0,
          shadowBlur: selected ? 9 : 0,
          shadowColor: selected ? "rgba(96,210,255,.58)" : "transparent",
        },
        emphasis: {
          itemStyle: {
            areaColor: "rgba(0,0,0,0)",
            borderColor: "#c9f5ff",
            borderWidth: selected ? 1 : 0.8,
          },
        },
      };
    });
  }

  function provinceSeriesOption() {
    const interactive = state.selectedCountryId === "china";
    return {
      id: "china-provinces",
      name: "中国省份",
      type: "map",
      map: "china",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      boundingCoords: [[-180, 90], [180, -90]],
      roam: false,
      selectedMode: false,
      silent: !interactive,
      z: 8,
      label: { show: false },
      itemStyle: { areaColor: "rgba(0,0,0,0)", borderColor: "rgba(0,0,0,0)", borderWidth: 0 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: "rgba(0,0,0,0)", borderWidth: 0 } },
      data: Array.from(provinceByName.values()).map((province) => {
        const selected = interactive && state.selectedProvinceName === province.name;
        const unitCount = provinceUnits(province.name).length;
        const tier = provinceTier(province.name);
        const dense = unitCount >= 3;
        // Only provinces with dense units glow. Country-level fill is disabled.
        const areaAlpha = selected ? 0.13 : dense ? 0.035 : 0;
        const borderAlpha = selected ? 1 : dense ? 0.55 : interactive ? 0.12 : 0;
        return {
          name: province.name,
          value: unitCount,
          itemStyle: {
            areaColor: areaAlpha ? hexToRgba(tier.color, areaAlpha) : "rgba(0,0,0,0)",
            borderColor: selected ? tier.color : hexToRgba(tier.color, borderAlpha),
            borderWidth: selected ? 1.2 : dense ? 0.5 : interactive ? 0.12 : 0,
            shadowBlur: selected ? 12 : dense ? 7 : 0,
            shadowColor: selected ? hexToRgba(tier.color, 0.7) : hexToRgba(tier.color, 0.45),
          },
          emphasis: {
            label: { show: false },
            itemStyle: {
              areaColor: hexToRgba(tier.color, selected ? 0.3 : dense ? 0.1 : 0),
              borderColor: tier.color,
              borderWidth: selected ? 1.2 : 0.7,
            },
          },
          label: {
            show: selected,
            color: "#f4fdff",
            fontSize: 15,
            fontWeight: 600,
            textBorderColor: "#05202f",
            textBorderWidth: 3,
          },
        };
      }),
    };
  }

  function createMapTexture() {
    const canvas = document.createElement("canvas");
    mapChart = echarts.init(canvas, null, {
      renderer: "canvas",
      width: 4096,
      height: 2048,
    });
    mapChart.setOption({
      animation: false,
      backgroundColor: "rgba(0,0,0,0)",
      series: [{
        id: "world-texture",
        name: "世界地图",
        type: "map",
        map: "world",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        boundingCoords: [[-180, 90], [180, -90]],
        roam: false,
        selectedMode: false,
        label: { show: false },
        itemStyle: {
          areaColor: "rgba(0,0,0,0)",
          borderColor: "rgba(0,0,0,0)",
          borderWidth: 0,
        },
        emphasis: {
          label: { show: false },
          itemStyle: { areaColor: "rgba(0,0,0,0)", borderColor: "#a8e3f0", borderWidth: 0.8 },
        },
        data: textureData(),
      }, provinceSeriesOption()],
    });

    // ECharts GL forwards globe mouse actions to this texture, enabling true polygon clicks.
    mapChart.on("click", (params) => {
      if (params.seriesId === "china-provinces" && state.selectedCountryId === "china") {
        selectProvince(params.name);
        return;
      }
      const country = countryByMapName.get(params.name);
      if (country) selectCountry(country.id);
    });
    mapChart.on("mouseover", (params) => {
      const provinceClickable = params.seriesId === "china-provinces" && state.selectedCountryId === "china";
      if (countryByMapName.has(params.name) || provinceClickable) globeElement.style.cursor = "pointer";
    });
    mapChart.on("mouseout", () => {
      if (!pinElement.classList.contains("is-visible")) globeElement.style.cursor = "grab";
    });
  }

  function markerItem(institution) {
    return {
      id: institution.id,
      name: institution.name,
      // Keep the verified city coordinate as the anchor. `coord` only adds a
      // tiny display-only offset for units sharing the exact same city point,
      // so overlapping tiers (for example Saarbrücken) remain separately
      // legible and keep their own legend color.
      value: [institution.coord[0], institution.coord[1], POINT_ALTITUDE],
    };
  }

  function withInteractionFallback(items) {
    // ECharts GL may not emit events for a series with only one visible point.
    // Keep compatibility points at the poles with zero size, away from all data regions.
    if (items.length !== 1) return items;
    const hiddenPoint = (latitude) => ({
      id: null,
      name: "",
      value: [0, latitude, POINT_ALTITUDE],
      symbolSize: 0,
      itemStyle: { color: "rgba(0,0,0,0)", borderColor: "rgba(0,0,0,0)", borderWidth: 0, opacity: 0 },
      label: { show: false },
    });
    return items.concat([hiddenPoint(-90), hiddenPoint(90)]);
  }

  function markerSeries() {
    const denseCountries = denseCountrySet();
    const denseProvinces = denseProvinceSet();
    const isHiddenDenseUnit = (item) => {
      if (item.countryId === "china") {
        const province = institutionProvince(item);
        return Boolean(province && denseProvinces.has(province));
      }
      return denseCountries.has(item.countryId);
    };
    // Visibility is independent of the selected country/province. Zooming in on
    // one region must not make other regions' points disappear.
    const markerUnits = institutions.filter((item) => !isHiddenDenseUnit(item));
    const backgroundUnits = [];
    const countryFocused = Boolean(state.selectedCountryId);
    const focusedInstitution = state.focusedUnitId ? institutionById.get(state.focusedUnitId) : null;
    const focusLabel = focusedInstitution && focusedInstitution.name.length > 24
      ? `${focusedInstitution.name.slice(0, 23)}…`
      : focusedInstitution ? focusedInstitution.name : "";
    const zoomScale = 1;
    const hitSize = 8;
    const backgroundItems = backgroundUnits.map(markerItem);
    const focusedItems = focusedInstitution ? [markerItem(focusedInstitution)] : [];
    const countryClusterItems = cityClusters()
      .filter((cluster) => cluster.countryId !== "china")
      .map((cluster) => {
        const tier = dominantTier(cluster.units);
        // Singapore is the only non-China dense city. Keep its single cluster
        // marker blue so it reads as a "4+ lectures" hub, not as a yellow unit.
        const color = cluster.countryId === "singapore" ? "#66ccff" : tier.color;
        return {
          id: `country-cluster:${cluster.key}`,
          name: `${cluster.city} ${cluster.units.length} 家单位`,
          value: [cluster.coord[0], cluster.coord[1], POINT_ALTITUDE],
          countryId: cluster.countryId,
          cityKey: cluster.key,
          unitCount: cluster.units.length,
          itemStyle: {
            color,
            borderColor: "rgba(255,255,255,.88)",
            borderWidth: 1,
            opacity: 1,
          },
        };
      });
    const tierGroups = TALK_TIERS.map((tier) => ({
      tier,
      items: markerUnits
        .filter((institution) => talkTier(institution.talkCount).id === tier.id)
        .map(markerItem),
    }));
    const glowSizes = { low: 11, mid: 14, high: 18 };
    const coreSizes = { low: 5.5, mid: 7, high: 9 };
    const glowOpacity = { low: 0.12, mid: 0.14, high: 0.16 };

    const glows = tierGroups.map(({ tier, items }) => ({
      id: `institution-glow-${tier.id}`,
      name: `${tier.label}单位光晕`,
      type: "scatter3D",
      coordinateSystem: "globe",
      data: items,
      symbol: "circle",
      symbolSize: glowSizes[tier.id] * zoomScale,
      distanceToGlobe: 2.6,
      silent: true,
      blendMode: "lighter",
      itemStyle: {
        color: tier.glow,
        opacity: countryFocused ? glowOpacity[tier.id] * 1.5 : glowOpacity[tier.id],
      },
      label: { show: false },
    }));
    const cores = tierGroups.map(({ tier, items }) => ({
      id: `institution-core-${tier.id}`,
      name: `${tier.label}讲者单位`,
      type: "scatter3D",
      coordinateSystem: "globe",
      data: items,
      symbol: "circle",
      symbolSize: coreSizes[tier.id] * zoomScale,
      distanceToGlobe: 3.4,
      silent: true,
      // Dense city clusters overlap heavily. Source-over keeps the tier hue
      // instead of clipping additive overlaps to white.
      blendMode: "source-over",
      itemStyle: {
        color: tier.color,
        borderColor: countryFocused ? "rgba(255,255,255,.72)" : "rgba(255,255,255,.32)",
        borderWidth: countryFocused ? 1 : 0.4,
        opacity: 1,
      },
      label: { show: false },
    }));

    return [
      ...glows,
      {
        id: "institutions-background",
        name: "其他国家单位",
        type: "scatter3D",
        coordinateSystem: "globe",
        data: backgroundItems,
        symbol: "circle",
        symbolSize: 2.8,
        distanceToGlobe: 2.2,
        silent: true,
        blendMode: "source-over",
        itemStyle: { color: "rgba(139,190,207,.75)", opacity: 0.34, borderWidth: 0 },
        label: { show: false },
      },
      ...cores,
      {
        id: "dense-country-cluster",
        name: "密集城市单位",
        type: "scatter3D",
        coordinateSystem: "globe",
        data: withInteractionFallback(countryClusterItems),
        symbol: "circle",
        symbolSize: 10,
        distanceToGlobe: 0,
        silent: false,
        tooltip: { show: false },
        blendMode: "source-over",
        label: { show: false },
        // Suppress the 3D series' default emphasis label (it renders the
        // altitude value "0" near the marker on hover).
        emphasis: { label: { show: false } },
      },
      {
        id: "focused-pulse",
        name: "搜索焦点光圈",
        type: "scatter3D",
        coordinateSystem: "globe",
        data: focusedItems,
        symbol: "circle",
        symbolSize: 20,
        animationDurationUpdate: 850,
        animationEasingUpdate: "cubicOut",
        distanceToGlobe: 4.2,
        silent: true,
        blendMode: "lighter",
        itemStyle: {
          color: "rgba(0,0,0,0)",
          borderColor: "#ffe07d",
          borderWidth: 1.2,
          opacity: 0.5,
        },
        label: { show: false },
      },
      {
        id: "focused-unit",
        name: "搜索定位单位",
        type: "scatter3D",
        coordinateSystem: "globe",
        data: focusedItems,
        symbol: "circle",
        symbolSize: 8,
        distanceToGlobe: 4.8,
        silent: true,
        blendMode: "lighter",
        itemStyle: { color: "#ffe36e", borderColor: "#fffbe6", borderWidth: 0.9, opacity: 1 },
        label: {
          show: Boolean(focusedInstitution),
          position: "top",
          distance: 14,
          formatter: focusLabel,
          textStyle: {
            fontSize: 10,
            color: "#f7f7e8",
            backgroundColor: "rgba(4,12,20,.84)",
            borderColor: "rgba(250,200,88,.32)",
            borderWidth: 1,
            borderRadius: 4,
            padding: [5, 8],
          },
        },
      },
      {
        id: "institutions",
        name: "讲者单位交互感应区",
        type: "scatter3D",
        coordinateSystem: "globe",
        data: withInteractionFallback(markerUnits.map(markerItem)),
        symbol: "circle",
        symbolSize: hitSize,
        distanceToGlobe: 5.2,
        silent: false,
        tooltip: { show: false },
        blendMode: "source-over",
        itemStyle: { color: "#ffffff", opacity: 0.01, borderWidth: 0 },
        emphasis: { itemStyle: { opacity: 0.016 }, label: { show: false } },
        label: { show: false },
      },
    ];
  }

  function createGlobe() {
    globeChart = echarts.init(globeElement, null, { renderer: "canvas" });
    globeChart.setOption({
      animation: !reducedMotion,
      backgroundColor: "transparent",
      // All globe labels are custom DOM (water-drop pin + card); disable the
      // chart-level tooltip so hovering a cluster never shows a raw "0".
      tooltip: { show: false },
      globe: {
        baseTexture: BASE_TEXTURE,
        heightTexture: HEIGHT_TEXTURE,
        displacementScale: 0.005,
        displacementQuality: "high",
        globeRadius: 100,
        globeOuterRadius: 100,
        shading: "realistic",
        realisticMaterial: {
          roughness: 0.96,
          metalness: 0,
        },
        environment: "assets/starfield.jpg",
        atmosphere: {
          show: returnView ? returnView.distance > 150 : true,
          offset: 0.08,
          color: "#477a99",
          glowPower: 30,
          innerGlowPower: 0,
        },
        // The ECharts GL post-processing pass produces a thin vertical artifact
        // along the sphere seam on this globe. Disable it and keep the raw
        // WebGL antialiased render instead.
        postEffect: {
          enable: false,
          FXAA: { enable: false },
          depthOfField: { enable: false },
        },
        temporalSuperSampling: {
          enable: false,
        },
        light: {
          main: { color: "#ffffff", intensity: 0.42, alpha: 35, beta: -25, shadow: false },
          ambient: { color: "#e4f0ff", intensity: 0.16 },
          ambientCubemap: {
            texture: "assets/lake.hdr",
            exposure: 1.1,
            diffuseIntensity: 1.0,
            specularIntensity: 0,
          },
        },
        layers: [{
          type: "blend",
          blendTo: "emission",
          texture: mapChart,
          intensity: 0.95,
        }],
        viewControl: {
          targetCoord: returnView ? null : [105, 20],
          alpha: returnView ? returnView.alpha : undefined,
          beta: returnView ? returnView.beta : undefined,
          distance: returnView ? returnView.distance : 172,
          minDistance: 60,
          maxDistance: 320,
          autoRotate: state.rotating,
          autoRotateDirection: "cw",
          autoRotateSpeed: 1.2,
          autoRotateAfterStill: 8,
          damping: 0.14,
          rotateSensitivity: 0.9,
          // 放大 / 缩小操控：滚轮与双指缩放的回应力度提高到默认值的 3 倍，
          // 一格滚轮即可看到明显变化；保留阻尼，避免一滚就冲过头。
          zoomSensitivity: 3,
        },
      },
      series: markerSeries(),
    });

    globeChart.on("mouseover", { seriesId: "institutions" }, (params) => {
      if (params.data && params.data.id) showUnitHover(params);
    });
    globeChart.on("mousemove", { seriesId: "institutions" }, (params) => {
      if (params.data && params.data.id) showUnitHover(params);
    });
    globeChart.on("mouseout", { seriesId: "institutions" }, hideUnitHover);
    globeChart.on("mouseover", { seriesId: "dense-country-cluster" }, showClusterHover);
    globeChart.on("mousemove", { seriesId: "dense-country-cluster" }, showClusterHover);
    globeChart.on("mouseout", { seriesId: "dense-country-cluster" }, hideUnitHover);
    // Clear only over empty space; do not race the 3D hit area on the same mousemove.
    globeChart.getZr().on("mousemove", (event) => {
      if (!event.target && performance.now() - lastUnitHoverAt > 90) hideUnitHover();
    });
    globeChart.getZr().on("globalout", hideUnitHover);
    globeChart.on("click", { seriesId: "institutions" }, (params) => {
      if (!params.data || !params.data.id) return;
      const institution = institutionById.get(params.data.id);
      if (institution) window.location.href = detailUrl(institution);
    });
    globeChart.on("click", { seriesId: "dense-country-cluster" }, (params) => {
      const countryId = params.data && params.data.countryId;
      if (!countryId || !countryById.has(countryId)) return;
      // Show the water-drop label at the cluster before the camera moves.
      showClusterHover(params);
      if (clusterClickTimer) window.clearTimeout(clusterClickTimer);
      clusterClickTimer = window.setTimeout(() => {
        clusterClickTimer = null;
        selectCountry(countryId);
      }, 450);
    });
    // Keep "退出放大" enabled for wheel zoom as well as country/province clicks.
    globeChart.on("finished", updateExitZoomButton);
  }

  function getInsetCountryClusters() {
    if (!state.selectedCountryId) return [];
    return cityClusters()
      .filter((cluster) => cluster.countryId === state.selectedCountryId)
      .sort((a, b) => b.units.length - a.units.length || a.city.localeCompare(b.city, "zh-CN"));
  }

  function getInsetScopeClusters() {
    const clusters = getInsetCountryClusters();
    if (!state.selectedProvinceName) return clusters;
    return clusters.filter((cluster) => cluster.provinceName === state.selectedProvinceName);
  }

  function getActiveInsetCity() {
    const scope = getInsetScopeClusters();
    if (!scope.length) return null;
    return scope.find((cluster) => cluster.key === state.selectedCityKey) || scope[0];
  }

  function singaporeCampusCoord(institution) {
    const name = institution.name || "";
    if (name.includes("国立")) return [103.7764, 1.2966]; // NUS, Kent Ridge
    if (name.includes("南洋理工")) return [103.6831, 1.3483]; // NTU, Jurong West
    if (name.includes("管理大学")) return [103.8501, 1.2966]; // SMU, Bras Basah
    if (name.toLowerCase().includes("duke")) return [103.8343, 1.2797]; // Duke-NUS, Outram
    return null;
  }

  // Display-only anchors inside the city's land area. The verification point for
  // every unit is still its true city coordinate on the main globe; the inset
  // spreads same-city units around a nearby inland anchor so no dot lands in the
  // sea or a lake.
  const CITY_INSET_ANCHORS = {
    "上海": [121.40, 31.235],
    "北京": [116.40, 39.93],
    "深圳": [114.06, 22.615],
    "杭州": [120.19, 30.31],
  };
  const CITY_INSET_RADIUS_SCALE = { "杭州": 1.7, "北京": 1.5 };
  // The detail inset zooms to the urban core instead of the whole prefecture.
  // Each bound is [top-left, bottom-right] and leaves room around the dots.
  const CITY_INSET_BOUNDS = {
    "上海": [[121.20, 31.40], [121.62, 31.08]],
    "北京": [[116.20, 40.05], [116.60, 39.75]],
    "深圳": [[113.90, 22.75], [114.28, 22.48]],
    "杭州": [[119.98, 30.43], [120.40, 30.16]],
  };

  function cityScatterCoord(cluster, index, institution) {
    // Singapore units use their known campus coordinates in the enlargement.
    if (cluster.city === "新加坡" && institution) {
      const campus = singaporeCampusCoord(institution);
      if (campus) return campus;
    }
    const anchor = CITY_INSET_ANCHORS[cluster.city];
    if (!anchor) return cluster.coord.slice();
    const count = cluster.units.length;
    if (count === 1) return anchor.slice();
    const ringCapacity = 8;
    const ring = Math.floor(index / ringCapacity);
    const position = index % ringCapacity;
    const inRing = Math.min(ringCapacity, count - ring * ringCapacity);
    const angle = 2 * Math.PI * position / inRing + ring * 0.55 - Math.PI / 2;
    const radius = (0.045 + ring * 0.035) * (CITY_INSET_RADIUS_SCALE[cluster.city] || 1);
    const longitudeScale = Math.max(Math.cos(anchor[1] * Math.PI / 180), 0.25);
    return [
      anchor[0] + radius * Math.cos(angle) / longitudeScale,
      anchor[1] + radius * Math.sin(angle),
    ];
  }

  function insetTooltip(params) {
    if (!params.data) return "";
    const name = params.data.name || "";
    const talkCount = params.data.talkCount ? `<br/>${params.data.talkCount} 场讲座` : "";
    const unitCount = params.data.unitCount ? `<br/>${params.data.unitCount} 家单位` : "";
    return `<strong>${name}</strong>${unitCount}${talkCount}`;
  }

  function renderInsetOverview(country, activeCity, clusters) {
    if (!insetOverviewChart) return;
    const china = country.id === "china";
    const singapore = country.id === "singapore";
    const regions = [];
    const highlightedProvince = state.selectedProvinceName || (activeCity && activeCity.provinceName);
    if (china && highlightedProvince) {
      regions.push({
        name: highlightedProvince,
        itemStyle: { areaColor: "rgba(102,204,255,.20)", borderColor: "rgba(228,252,255,.8)", borderWidth: 1.1 },
      });
    }
    // Nearby cities (Shanghai/Hangzhou) would otherwise overlap their labels on
    // the small China overview.
    const overviewLabelPosition = { "上海": "right", "杭州": "left", "深圳": "bottom", "北京": "top" };
    const overviewData = clusters.map((cluster) => ({
      name: cluster.city,
      value: [cluster.coord[0], cluster.coord[1], cluster.units.length],
      cityKey: cluster.key,
      unitCount: cluster.units.length,
      symbolSize: activeCity && activeCity.key === cluster.key ? 10 : 7,
      itemStyle: { color: activeCity && activeCity.key === cluster.key ? "#fff1c4" : "#ffc76f", borderColor: "#2a1b11", borderWidth: 1 },
      label: { position: overviewLabelPosition[cluster.city] || "right", distance: 6 },
    }));
    const geo = {
      map: china ? "china" : singapore ? "city-singapore" : "world",
      roam: false,
      left: china ? 10 : 8,
      right: china ? 10 : 8,
      top: 8,
      bottom: 8,
      aspectScale: china ? 0.86 : 1,
      label: { show: false },
      itemStyle: { areaColor: "#0d2433", borderColor: "rgba(123, 180, 208, .42)", borderWidth: singapore ? 0.35 : 0.55 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: "rgba(91,180,201,.20)", borderColor: "#eafdff" } },
      regions,
    };
    insetOverviewChart.setOption({
      animationDurationUpdate: reducedMotion ? 0 : 450,
      tooltip: { trigger: "item", confine: true, formatter: insetTooltip, backgroundColor: "rgba(8,18,31,.96)", borderColor: "rgba(151,194,218,.35)", textStyle: { color: "#eef7fb", fontSize: 11 } },
      geo,
      series: [{
        type: "scatter",
        coordinateSystem: "geo",
        data: overviewData,
        symbol: "circle",
        label: {
          show: true,
          position: "right",
          distance: 4,
          formatter: (params) => `${params.name} ${params.data.unitCount}`,
          textStyle: { color: "#ffe5b6", fontSize: 8, backgroundColor: "rgba(11,22,34,.82)", padding: [2, 4], borderRadius: 3 },
        },
        emphasis: { scale: 1.35, label: { show: true, textStyle: { color: "#ffffff" } } },
      }],
    }, true);
    insetOverviewChart.resize();
  }

  function renderInsetDetail(city) {
    if (!insetDetailChart || !city) return;
    const config = CITY_DETAIL_MAPS[city.city] || { map: "world", radius: 0.1 };
    const points = city.units.map((institution, index) => {
      // The main globe keeps the true city coordinate. In this enlargement,
      // same-city units are fanned out slightly so each unit has its own dot.
      const coord = cityScatterCoord(city, index, institution);
      const focused = state.focusedUnitId === institution.id;
      const tier = talkTier(institution.talkCount);
      const coreSize = focused ? 12 : institution.talkCount >= 4 ? 9 : institution.talkCount >= 2 ? 8 : 7;
      return {
        name: institution.name,
        value: coord,
        institutionId: institution.id,
        unitCount: 1,
        talkCount: institution.talkCount,
        symbolSize: coreSize,
        itemStyle: {
          color: focused ? "#ffe36e" : tier.color,
          borderColor: focused ? "#ffffff" : "rgba(255,255,255,.75)",
          borderWidth: focused ? 1.8 : 0.8,
          shadowBlur: focused ? 14 : 7,
          shadowColor: focused ? "rgba(255,227,110,.9)" : tier.glow,
        },
        label: {
          show: focused,
          position: "top",
          distance: 5,
          formatter: institution.name,
          textStyle: { color: "#fffbed", fontSize: 8, backgroundColor: "rgba(9,18,30,.9)", padding: [2, 4], borderRadius: 3 },
        },
      };
    });
    const geo = {
      map: config.map,
      roam: false,
      left: 5,
      right: 5,
      top: 5,
      bottom: 5,
      label: (config.map === "world" || config.map === "city-singapore")
        ? { show: false }
        : { show: true, color: "rgba(214,234,244,.40)", fontSize: 6 },
      itemStyle: {
        areaColor: "#102e40",
        borderColor: "rgba(132, 187, 211, .42)",
        borderWidth: config.map === "city-singapore" ? 0.35 : 0.55,
      },
      emphasis: { label: { show: false }, itemStyle: { areaColor: "rgba(100,183,204,.22)", borderColor: "#f0fdff" } },
    };
    const insetBounds = CITY_INSET_BOUNDS[city.city];
    if (insetBounds) geo.boundingCoords = insetBounds;
    else if (config.boundingCoords) geo.boundingCoords = config.boundingCoords;
    insetDetailChart.setOption({
      animationDurationUpdate: reducedMotion ? 0 : 450,
      tooltip: { trigger: "item", confine: true, formatter: insetTooltip, backgroundColor: "rgba(8,18,31,.96)", borderColor: "rgba(151,194,218,.35)", textStyle: { color: "#eef7fb", fontSize: 11 } },
      geo,
      series: [{
        type: "scatter",
        coordinateSystem: "geo",
        data: points,
        symbol: "circle",
        emphasis: {
          scale: 1.4,
          label: { show: true, position: "top", distance: 5, formatter: "{b}", textStyle: { color: "#fff", fontSize: 8, backgroundColor: "rgba(9,18,30,.94)", padding: [2, 4], borderRadius: 3 } },
        },
      }],
    }, true);
    insetDetailChart.resize();
  }

  function renderInsetUnitList(city) {
    const list = document.getElementById("inset-unit-list");
    list.replaceChildren();
    const units = city.units.slice().sort((a, b) =>
      b.talkCount - a.talkCount || a.name.localeCompare(b.name, "zh-CN"));
    units.forEach((institution) => {
      const link = createElement("a", "inset-unit-row");
      link.href = detailUrl(institution);
      link.title = `查看${institution.name}的讲座`;
      link.append(createElement("span", "inset-unit-name", institution.name));
      link.append(createElement("span", "inset-unit-meta", `${institution.talkCount} 场`));
      list.append(link);
    });
    list.hidden = units.length === 0;
  }

  function updateZoomInset() {
    const panel = document.getElementById("zoom-inset");
    const country = state.selectedCountryId ? countryById.get(state.selectedCountryId) : null;
    const allClusters = country ? getInsetCountryClusters() : [];
    const scopeClusters = country ? getInsetScopeClusters() : [];
    if (!country || !scopeClusters.length) {
      panel.hidden = true;
      return;
    }
    const activeCity = getActiveInsetCity() || scopeClusters[0];
    panel.hidden = false;
    document.getElementById("inset-title").textContent = `${activeCity.city} · 局部放大`;
    document.getElementById("inset-overview-caption").textContent = country.id === "china" ? "点击省份放大 / 切换城市" : "点击城市放大";
    document.getElementById("inset-detail-title").textContent = `${activeCity.city} 城市细节`;
    document.getElementById("inset-detail-caption").textContent = `${activeCity.units.length} 家单位 · 同城单位按显示位置展开`;

    const tabs = document.getElementById("inset-city-tabs");
    tabs.replaceChildren();
    allClusters.forEach((cluster) => {
      const button = createElement("button", `inset-city-chip${cluster.key === activeCity.key ? " is-active" : ""}`);
      button.type = "button";
      button.textContent = `${cluster.city} ${cluster.units.length}`;
      button.title = `放大到${cluster.city}的局部单位`;
      button.addEventListener("click", () => zoomToCity(cluster.key));
      tabs.append(button);
    });

    renderInsetOverview(country, activeCity, allClusters);
    renderInsetDetail(activeCity);
    renderInsetUnitList(activeCity);
  }

  function initializeInsetCharts() {
    const overviewElement = document.getElementById("inset-overview");
    const detailElement = document.getElementById("inset-detail");
    const insetDpr = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    insetOverviewChart = echarts.init(overviewElement, null, {
      renderer: "canvas",
      width: 276,
      height: 104,
      devicePixelRatio: insetDpr,
    });
    insetDetailChart = echarts.init(detailElement, null, {
      renderer: "canvas",
      width: 276,
      height: 132,
      devicePixelRatio: insetDpr,
    });
    insetOverviewChart.on("click", (params) => {
      if (params.seriesType === "scatter" && params.data && params.data.cityKey) {
        zoomToCity(params.data.cityKey);
        return;
      }
      if (params.componentType === "geo" && state.selectedCountryId === "china" && provinceByName.has(params.name)) {
        selectProvince(params.name);
        return;
      }
      if (params.componentType === "geo" && state.selectedCountryId === "singapore") {
        const cluster = getInsetCountryClusters()[0];
        if (cluster) zoomToCity(cluster.key);
      }
    });
    insetDetailChart.on("click", (params) => {
      if (params.data && params.data.institutionId) {
        const institution = institutionById.get(params.data.institutionId);
        if (institution) window.location.href = detailUrl(institution);
        return;
      }
      const city = getActiveInsetCity();
      if (city) zoomToCity(city.key);
    });
    ["inset-overview", "inset-detail"].forEach((id) => {
      const element = document.getElementById(id);
      element.addEventListener("mouseenter", () => { element.style.cursor = "pointer"; });
      element.addEventListener("mouseleave", () => { element.style.cursor = "default"; });
    });
    document.getElementById("inset-close").addEventListener("click", () => {
      document.getElementById("zoom-inset").hidden = true;
    });
  }

  function showHoverAt(params, name, location, action) {
    lastUnitHoverAt = performance.now();
    const originalEvent = params.event && (params.event.event || params.event);
    if (!originalEvent || typeof originalEvent.clientX !== "number") return;
    const bounds = globeElement.getBoundingClientRect();
    const x = originalEvent.clientX - bounds.left;
    const y = originalEvent.clientY - bounds.top;

    document.getElementById("hover-name").textContent = name;
    document.getElementById("hover-location").textContent = location;
    document.getElementById("hover-action").textContent = action;
    pinElement.style.left = `${x}px`;
    pinElement.style.top = `${y}px`;
    hoverCard.style.visibility = "hidden";
    hoverCard.classList.add("is-visible");
    const cardWidth = hoverCard.offsetWidth || 238;
    const cardHeight = hoverCard.offsetHeight || 100;
    const placeLeft = x + cardWidth + 50 > bounds.width;
    const cardX = placeLeft ? x - cardWidth - 29 : x + 29;
    const cardY = Math.max(10, Math.min(y - cardHeight - 25, bounds.height - cardHeight - 10));
    hoverCard.style.left = `${Math.max(10, cardX)}px`;
    hoverCard.style.top = `${cardY}px`;
    hoverCard.style.visibility = "visible";
    pinElement.classList.add("is-visible");
    globeElement.style.cursor = "pointer";
  }

  function showUnitHover(params) {
    const institution = institutionById.get(params.data.id);
    if (!institution) return;
    showHoverAt(
      params,
      institution.name,
      displayLocation(institution),
      `${institution.talkCount} 场讲座 · ${institution.speakerCount} 位讲者　点击查看`,
    );
  }

  function showClusterHover(params) {
    const country = params.data && countryById.get(params.data.countryId);
    if (!country) return;
    showHoverAt(
      params,
      country.name,
      `${country.unitCount} 家单位 · ${country.talkCount} 场讲座`,
      "点击进入局部放大",
    );
  }

  function hideUnitHover() {
    pinElement.classList.remove("is-visible");
    hoverCard.classList.remove("is-visible");
    globeElement.style.cursor = "grab";
  }

  function updateTexture() {
    mapChart.setOption({
      series: [
        { id: "world-texture", data: textureData() },
        provinceSeriesOption(),
      ],
    });
    // Satellite stays the base; the transparent map chart is an interactive overlay.
    globeChart.setOption({
      globe: {
        baseTexture: BASE_TEXTURE,
        layers: [{
          type: "blend",
          blendTo: "emission",
          texture: mapChart,
          intensity: 0.95,
        }],
      },
    });
  }

  function stopFocusPulse() {
    if (focusPulseTimer) window.clearInterval(focusPulseTimer);
    focusPulseTimer = null;
    focusPulseExpanded = false;
  }

  function startFocusPulse() {
    stopFocusPulse();
    if (reducedMotion || !state.focusedUnitId) return;
    focusPulseTimer = window.setInterval(() => {
      if (!state.focusedUnitId) return;
      focusPulseExpanded = !focusPulseExpanded;
      globeChart.setOption({
        series: [{
          id: "focused-pulse",
          symbolSize: focusPulseExpanded ? 39 : 23,
          itemStyle: { opacity: focusPulseExpanded ? 0.04 : 0.48 },
        }],
      });
    }, 900);
  }

  function selectCountry(countryId, options = {}) {
    const country = countryById.get(countryId);
    if (!country) return;
    if (clusterClickTimer) {
      window.clearTimeout(clusterClickTimer);
      clusterClickTimer = null;
    }
    const requestedFocus = options.focusUnitId ? institutionById.get(options.focusUnitId) : null;
    const focusedInstitution = requestedFocus && requestedFocus.countryId === countryId ? requestedFocus : null;
    stopFocusPulse();
    state.selectedCountryId = countryId;
    state.selectedProvinceName = countryId === "china" && focusedInstitution
      ? institutionProvince(focusedInstitution) : null;
    state.selectedCityKey = null;
    state.focusedUnitId = focusedInstitution ? focusedInstitution.id : null;
    if (!focusedInstitution) {
      document.getElementById("unit-search").value = "";
      clearSearchResults();
    } else {
      document.getElementById("search-results").hidden = true;
    }
    state.rotating = false;
    document.getElementById("country-list").hidden = true;
    document.getElementById("country-toggle").setAttribute("aria-expanded", "false");
    hideUnitHover();
    updateRotationButton();
    updateExitZoomButton();
    updateTexture();
    const closeDistance = ["singapore", "switzerland"].includes(countryId) ? 82 : countryId === "china" ? 100 : 92;
    globeChart.setOption({
      globe: {
        atmosphere: { show: false },
        viewControl: {
          targetCoord: closestTargetCoord(focusedInstitution ? focusedInstitution.baseCoord : country.focus),
          distance: focusedInstitution ? 92 : closeDistance,
          autoRotate: false,
        },
      },
      series: markerSeries(),
    });
    renderCountryPanel(country);
    updateCountrySelection();
    startFocusPulse();
    document.title = focusedInstitution
      ? `${focusedInstitution.name} · 已定位`
      : `${country.name} · 讲者单位星图`;
  }

  function selectProvince(provinceName) {
    const province = provinceByName.get(provinceName);
    if (!province || state.selectedCountryId !== "china") return;
    stopFocusPulse();
    state.selectedProvinceName = provinceName;
    state.selectedCityKey = null;
    state.focusedUnitId = null;
    state.rotating = false;
    document.getElementById("unit-search").value = "";
    clearSearchResults();
    document.getElementById("country-list").hidden = true;
    document.getElementById("country-toggle").setAttribute("aria-expanded", "false");
    hideUnitHover();
    updateRotationButton();
    updateExitZoomButton();
    updateTexture();
    const largeProvinces = ["新疆", "西藏", "青海", "甘肃", "内蒙古", "黑龙江", "四川"];
    const municipalities = ["北京", "上海", "天津", "重庆", "香港", "澳门"];
    const distance = largeProvinces.includes(provinceName) ? 104 : municipalities.includes(provinceName) ? 86 : 94;
    globeChart.setOption({
      globe: {
        atmosphere: { show: false },
        viewControl: {
          targetCoord: closestTargetCoord(province.focus),
          distance,
          autoRotate: false,
        },
      },
      series: markerSeries(),
    });
    renderCountryPanel(countryById.get("china"));
    updateCountrySelection();
    document.title = `${provinceName} · 中国省份分区`;
  }

  function zoomToCity(cityKey) {
    const cluster = cityClusters().find((item) => item.key === cityKey);
    if (!cluster) return;
    stopFocusPulse();
    state.selectedCountryId = cluster.countryId;
    state.selectedProvinceName = cluster.provinceName;
    state.selectedCityKey = cluster.key;
    state.focusedUnitId = null;
    state.rotating = false;
    document.getElementById("unit-search").value = "";
    clearSearchResults();
    document.getElementById("country-list").hidden = true;
    document.getElementById("country-toggle").setAttribute("aria-expanded", "false");
    hideUnitHover();
    updateRotationButton();
    updateExitZoomButton();
    updateTexture();
    globeChart.setOption({
      globe: {
        atmosphere: { show: false },
        viewControl: {
          targetCoord: closestTargetCoord(cluster.coord),
          distance: 68,
          autoRotate: false,
        },
      },
      series: markerSeries(),
    });
    renderCountryPanel(countryById.get(cluster.countryId));
    updateCountrySelection();
    document.title = `${cluster.city} · 局部区域放大`;
  }

  function locateInstitution(institutionId) {
    const institution = institutionById.get(institutionId);
    if (!institution) return;
    document.getElementById("search-results").hidden = true;
    document.getElementById("unit-search").value = institution.name;
    selectCountry(institution.countryId, { focusUnitId: institution.id });
  }

  function resetView() {
    stopFocusPulse();
    state.selectedCountryId = null;
    state.selectedProvinceName = null;
    state.selectedCityKey = null;
    state.focusedUnitId = null;
    state.rotating = state.rotationPreferred;
    hideUnitHover();
    document.getElementById("country-panel").hidden = true;
    document.getElementById("zoom-inset").hidden = true;
    document.getElementById("country-panel").classList.remove("has-focused-unit");
    document.getElementById("country-panel").classList.remove("has-provinces");
    document.getElementById("province-controls").hidden = true;
    document.getElementById("focused-unit-card").hidden = true;
    document.getElementById("unit-search").value = "";
    clearSearchResults();
    updateCountrySelection();
    updateRotationButton();
    updateExitZoomButton();
    updateTexture();
    globeChart.setOption({
      globe: {
        atmosphere: { show: true },
        viewControl: {
          targetCoord: closestTargetCoord([105, 20]),
          distance: 172,
          autoRotate: state.rotating,
        },
      },
      series: markerSeries(),
    });
    document.title = "全球午餐会 · 讲者单位星图";
  }

  function isZoomedView() {
    if (state.selectedCountryId || state.selectedProvinceName || state.selectedCityKey) return true;
    if (!globeChart) return false;
    const distance = Number(globeChart.getOption().globe[0].viewControl.distance);
    return Number.isFinite(distance) && distance < 171.5;
  }

  function updateExitZoomButton() {
    const button = document.getElementById("exit-zoom");
    if (button) button.disabled = !isZoomedView();
    updateZoomLevel();
  }

  // 在控制条上显示当前缩放倍率（以全球视角距离 172 为 1.0×）。
  function updateZoomLevel() {
    const label = document.getElementById("zoom-level");
    if (!label || !globeChart) return;
    const distance = Number(globeChart.getOption().globe[0].viewControl.distance);
    label.textContent = Number.isFinite(distance) && distance > 0
      ? `${(172 / distance).toFixed(1)}×`
      : "1.0×";
  }

  // 星图作为看板的一个视图：切换显示时重新量算画布，并在隐藏时暂停自动旋转，
  // 避免用户在看板中浏览时仍在后台渲染 8K 地球。
  function setAtlasActive(active) {
    if (!globeChart) return;
    globeChart.setOption({ globe: { viewControl: { autoRotate: active ? state.rotating : false } } });
    if (!active) return;
    globeChart.resize();
    if (!document.getElementById("zoom-inset").hidden && insetOverviewChart && insetDetailChart) {
      insetOverviewChart.resize();
      insetDetailChart.resize();
    }
    updateZoomLevel();
  }

  function exitZoom() {
    if (!isZoomedView()) return;
    if (clusterClickTimer) {
      window.clearTimeout(clusterClickTimer);
      clusterClickTimer = null;
    }
    stopFocusPulse();
    state.selectedCountryId = null;
    state.selectedProvinceName = null;
    state.selectedCityKey = null;
    state.focusedUnitId = null;
    hideUnitHover();
    document.getElementById("country-panel").hidden = true;
    document.getElementById("zoom-inset").hidden = true;
    document.getElementById("country-panel").classList.remove("has-focused-unit");
    document.getElementById("country-panel").classList.remove("has-provinces");
    document.getElementById("province-controls").hidden = true;
    document.getElementById("focused-unit-card").hidden = true;
    document.getElementById("unit-search").value = "";
    clearSearchResults();
    updateCountrySelection();
    // Change the camera distance first, with no targetCoord, so the globe keeps
    // the current orientation instead of rotating back to the initial target.
    globeChart.setOption({
      globe: {
        atmosphere: { show: true },
        viewControl: {
          targetCoord: null,
          distance: 172,
          autoRotate: state.rotating,
        },
      },
      series: markerSeries(),
    });
    updateTexture();
    updateRotationButton();
    updateExitZoomButton();
    document.title = "全球午餐会 · 讲者单位星图";
  }

  function updateCountrySelection() {
    document.querySelectorAll(".country-button").forEach((button) => {
      const active = button.dataset.countryId === state.selectedCountryId;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function renderProvinceControls(country) {
    const controls = document.getElementById("province-controls");
    const list = document.getElementById("province-list");
    const visible = country.id === "china";
    controls.hidden = !visible;
    document.getElementById("country-panel").classList.toggle("has-provinces", visible);
    list.replaceChildren();
    if (!visible) return;

    const all = createElement("button", `province-chip${state.selectedProvinceName || state.selectedCityKey ? "" : " is-active"}`);
    all.type = "button";
    all.textContent = "全国";
    all.addEventListener("click", () => selectCountry("china"));
    list.append(all);

    const names = Array.from(new Set(institutions.map(institutionProvince).filter(Boolean)));
    if (state.selectedProvinceName && !names.includes(state.selectedProvinceName)) {
      names.push(state.selectedProvinceName);
    }
    names.sort((a, b) => provinceUnits(b).length - provinceUnits(a).length || a.localeCompare(b, "zh-CN"));
    names.forEach((name) => {
      const button = createElement("button", `province-chip${state.selectedProvinceName === name && !state.selectedCityKey ? " is-active" : ""}`);
      button.type = "button";
      button.textContent = name;
      button.title = `${name}：${provinceUnits(name).length} 家讲者单位`;
      button.addEventListener("click", () => selectProvince(name));
      list.append(button);
    });
  }

  function renderCountryPanel(country) {
    const panel = document.getElementById("country-panel");
    const provinceName = country.id === "china" ? state.selectedProvinceName : null;
    const cityTarget = state.selectedCityKey ? cityClusters().find((cluster) => cluster.key === state.selectedCityKey) : null;
    const units = institutions
      .filter((institution) => institution.countryId === country.id)
      .filter((institution) => !provinceName || institutionProvince(institution) === provinceName)
      .filter((institution) => !state.selectedCityKey || institutionCityKey(institution) === state.selectedCityKey)
      .sort((a, b) => Number(b.id === state.focusedUnitId) - Number(a.id === state.focusedUnitId)
        || b.talkCount - a.talkCount || a.name.localeCompare(b.name, "zh-CN"));
    document.getElementById("country-title").textContent = cityTarget
      ? `${cityTarget.city} · 局部放大`
      : provinceName ? `中国 · ${provinceName}` : country.id === "china" ? "中国（含香港）" : country.name;
    const talkCount = new Set(units.flatMap((institution) => institution.talks.map((talk) => talk.id))).size;
    const summary = document.getElementById("country-summary");
    summary.replaceChildren(
      document.createTextNode(cityTarget ? `${cityTarget.city}局部现有` : provinceName ? `${provinceName}现有` : "这里汇聚了"),
      createElement("strong", "", units.length),
      document.createTextNode("家讲者单位、"),
      createElement("strong", "", talkCount),
      document.createTextNode("场讲座。"),
    );
    renderProvinceControls(country);

    const focusedInstitution = state.focusedUnitId ? institutionById.get(state.focusedUnitId) : null;
    const focusedCard = document.getElementById("focused-unit-card");
    panel.classList.toggle("has-focused-unit", Boolean(focusedInstitution));
    focusedCard.hidden = !focusedInstitution;
    if (focusedInstitution) {
      document.getElementById("focused-unit-name").textContent = focusedInstitution.name;
      document.getElementById("focused-unit-name").title = `${displayLocation(focusedInstitution)} · ${focusedInstitution.talkCount} 场讲座`;
      document.getElementById("focused-unit-link").href = detailUrl(focusedInstitution);
      document.getElementById("focused-unit-link").setAttribute("aria-label", `查看${focusedInstitution.name}的${focusedInstitution.talkCount}场讲座`);
    }
    const list = document.getElementById("country-units");
    const showUnitList = units.length > 0 && (!focusedInstitution || units.length > 1);
    panel.querySelector(".section-label").hidden = !showUnitList;
    list.hidden = !showUnitList && units.length > 0;
    list.replaceChildren();
    if (!units.length) {
      list.hidden = false;
      list.append(createElement("div", "province-empty", "该省份暂无讲者单位记录"));
    }
    units.forEach((institution) => {
      const link = createElement("a", `country-unit${institution.id === state.focusedUnitId ? " is-focused" : ""}`);
      link.href = detailUrl(institution);
      link.append(createElement("strong", "", institution.name));
      const meta = createElement("span");
      meta.append(createElement("span", "", institution.locationPrecision === "country" ? "城市未公开" : institution.city));
      meta.append(createElement("em", "", `${institution.talkCount} 场讲座 →`));
      link.append(meta);
      list.append(link);
    });
    panel.hidden = false;
    updateZoomInset();
  }

  function updateRotationButton() {
    document.getElementById("rotate-toggle").setAttribute("aria-pressed", String(state.rotating));
  }

  function zoomGlobe(direction) {
    const view = globeChart.getOption().globe[0].viewControl;
    // 按钮同样放大步进，单次点击即可看到明显变化。
    const factor = direction === "in" ? 0.7 : 1.42;
    const distance = Math.max(view.minDistance, Math.min(view.maxDistance, view.distance * factor));
    state.rotating = false;
    globeChart.setOption({
      globe: {
        atmosphere: { show: distance > 150 },
        viewControl: { distance, autoRotate: false },
      },
    });
    updateRotationButton();
    updateExitZoomButton();
    hideUnitHover();
  }

  function toggleRotation() {
    state.rotating = !state.rotating;
    state.rotationPreferred = state.rotating;
    // targetCoord pins the camera to the last selected country. Clear it when
    // starting rotation so the globe turns from the user's current position
    // instead of animating back to that old target first.
    globeChart.setOption({
      globe: {
        viewControl: {
          targetCoord: state.rotating ? null : globeChart.getOption().globe[0].viewControl.targetCoord,
          autoRotate: state.rotating,
        },
      },
    });
    updateRotationButton();
    hideUnitHover();
  }

  function clearSearchResults() {
    state.searchMatches = [];
    state.searchCountries = [];
    const results = document.getElementById("search-results");
    if (results) results.hidden = true;
  }

  function searchResultMeta(institution, normalized) {
    const matchedSpeakers = institution.speakerNames.filter((name) => name.toLocaleLowerCase().includes(normalized));
    if (matchedSpeakers.length) {
      return `讲者：${matchedSpeakers.slice(0, 2).join("、")} · ${institution.region} · ${institution.city}`;
    }
    return `${institution.region} · ${institution.city} · ${institution.talkCount} 场讲座`;
  }

  function countrySearchValues(country) {
    return [country.name, country.mapName, ...(COUNTRY_SEARCH_ALIASES[country.id] || [])]
      .map((value) => value.toLocaleLowerCase());
  }

  function countryMatchesQuery(country, normalized) {
    const isCjk = /[\u4e00-\u9fff]/.test(normalized);
    return countrySearchValues(country).some((value) =>
      value === normalized
      || value.startsWith(normalized)
      || (normalized.length >= 3 && value.includes(normalized))
      || (isCjk && value.includes(normalized)));
  }

  function renderSearchResults(query) {
    const container = document.getElementById("search-results");
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) {
      state.searchMatches = [];
      state.searchCountries = [];
      container.hidden = true;
      container.replaceChildren();
      return;
    }
    const countryMatches = countries
      .filter((country) => countryMatchesQuery(country, normalized))
      .slice(0, 4);
    state.searchCountries = countryMatches;
    // An exact country query (for example "德国" or "United States") is a
    // country-level search: Enter and the first result zoom the country itself
    // instead of listing its units.
    const exactCountry = countryMatches.some((country) =>
      countrySearchValues(country).includes(normalized));
    const matches = exactCountry ? [] : institutions.filter((institution) => {
      const haystack = [institution.name, institution.city, institution.region, institution.country]
        .concat(institution.speakerNames)
        .join(" ")
        .toLocaleLowerCase();
      return haystack.includes(normalized);
    }).slice(0, Math.max(0, 8 - countryMatches.length));
    state.searchMatches = matches;

    container.replaceChildren();
    countryMatches.forEach((country) => {
      const button = createElement("button", "search-result is-country");
      button.type = "button";
      button.title = `放大${country.name}，查看该国单位`;
      button.setAttribute("aria-label", `放大${country.name}，${country.unitCount}家单位，${country.talkCount}场讲座`);
      button.append(createElement("strong", "", country.name));
      const meta = createElement("span");
      meta.append(createElement("em", "search-country-badge", "国家"));
      meta.append(document.createTextNode(` ${country.unitCount} 家单位 · ${country.talkCount} 场讲座 · 点击放大`));
      button.append(meta);
      button.addEventListener("click", () => selectCountry(country.id));
      container.append(button);
    });
    matches.forEach((institution) => {
      const button = createElement("button", "search-result");
      button.type = "button";
      button.title = `定位到${institution.name}，不会打开新页面`;
      button.setAttribute("aria-label", `在地球上定位${institution.name}，${displayLocation(institution)}`);
      button.append(createElement("strong", "", institution.name));
      button.append(createElement("span", "", searchResultMeta(institution, normalized)));
      button.addEventListener("click", () => locateInstitution(institution.id));
      container.append(button);
    });
    if (!countryMatches.length && !matches.length) {
      container.append(createElement("div", "search-no-result", "没有找到匹配的国家、单位或讲者"));
    }
    container.hidden = false;
  }

  function bindInterface() {
    document.getElementById("reset-view").addEventListener("click", resetView);
    document.getElementById("zoom-in").addEventListener("click", () => zoomGlobe("in"));
    document.getElementById("zoom-out").addEventListener("click", () => zoomGlobe("out"));
    document.getElementById("exit-zoom").addEventListener("click", exitZoom);
    document.getElementById("close-country").addEventListener("click", resetView);
    document.getElementById("rotate-toggle").addEventListener("click", toggleRotation);
    const search = document.getElementById("unit-search");
    const countryToggle = document.getElementById("country-toggle");
    const countryList = document.getElementById("country-list");
    search.addEventListener("input", () => {
      countryList.hidden = true;
      countryToggle.setAttribute("aria-expanded", "false");
      renderSearchResults(search.value);
    });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && state.searchCountries.length) {
        event.preventDefault();
        selectCountry(state.searchCountries[0].id);
      } else if (event.key === "Enter" && state.searchMatches.length) {
        event.preventDefault();
        locateInstitution(state.searchMatches[0].id);
      }
      if (event.key === "Escape") {
        search.value = "";
        renderSearchResults("");
        search.blur();
      }
    });
    countryToggle.addEventListener("click", () => {
      const willOpen = countryList.hidden;
      countryList.hidden = !willOpen;
      countryToggle.setAttribute("aria-expanded", String(willOpen));
      document.getElementById("search-results").hidden = true;
    });
    document.addEventListener("click", (event) => {
      const results = document.getElementById("search-results");
      if (!results.hidden && !results.contains(event.target) && event.target !== search) {
        results.hidden = true;
      }
      if (!countryList.hidden && !countryList.contains(event.target) && !countryToggle.contains(event.target)) {
        countryList.hidden = true;
        countryToggle.setAttribute("aria-expanded", "false");
      }
    });
    window.addEventListener("resize", () => {
      globeChart.resize();
      if (!document.getElementById("zoom-inset").hidden) {
        insetOverviewChart.resize();
        insetDetailChart.resize();
      }
    });
    window.addEventListener("pagehide", saveReturnView);
    window.addEventListener("pageshow", (event) => {
      // If the index page comes back from the back-forward cache, its full
      // state is already intact; do not reuse the stored snapshot later.
      if (event.persisted) {
        try {
          sessionStorage.removeItem(RETURN_VIEW_KEY);
        } catch (error) {
          // ignore unavailable session storage
        }
      }
      // A cached page can restore with a stale zero-height chart container.
      // Re-apply the fixed full-viewport layout and resize after the frame.
      globeElement.style.position = "fixed";
      globeElement.style.inset = "0";
      window.requestAnimationFrame(() => {
        globeChart.resize();
        if (!document.getElementById("zoom-inset").hidden) {
          insetOverviewChart.resize();
          insetDetailChart.resize();
        }
      });
    });
  }

  function restoreReturnSelection() {
    if (!returnView || !state.selectedCountryId) return;
    const country = countryById.get(state.selectedCountryId);
    if (!country) return;
    renderCountryPanel(country);
    updateCountrySelection();
    updateRotationButton();
    updateExitZoomButton();
    startFocusPulse();
    if (state.selectedCityKey) {
      const city = cityClusters().find((cluster) => cluster.key === state.selectedCityKey);
      document.title = city ? `${city.city} · 局部区域放大` : `${country.name} · 讲者单位星图`;
    } else if (state.selectedProvinceName) {
      document.title = `${state.selectedProvinceName} · 中国省份分区`;
    } else if (state.focusedUnitId && institutionById.has(state.focusedUnitId)) {
      document.title = `${institutionById.get(state.focusedUnitId).name} · 已定位`;
    } else {
      document.title = `${country.name} · 讲者单位星图`;
    }
  }

  function initialize() {
    try {
      initializeMetadata();
      renderCountryList();
      initializeProvinces();
      createMapTexture();
      createGlobe();
      initializeInsetCharts();
      bindInterface();
      updateRotationButton();
      updateExitZoomButton();
      if (returnView) {
        restoreReturnSelection();
      } else {
        const requestedCountry = new URLSearchParams(window.location.search).get("country");
        if (requestedCountry && countryById.has(requestedCountry)) {
          window.setTimeout(() => selectCountry(requestedCountry), 180);
        }
      }
      window.setTimeout(() => loadingElement.classList.add("is-loaded"), 350);
      // Exposed read-only references make browser smoke tests and future maintenance easier.
      window.lunchAtlas = {
        get selectedCountryId() { return state.selectedCountryId; },
        get selectedProvinceName() { return state.selectedProvinceName; },
        get selectedCityKey() { return state.selectedCityKey; },
        get focusedUnitId() { return state.focusedUnitId; },
        get provinces() { return provinceByName; },
        get cityClusters() { return cityClusters(); },
        get chart() { return globeChart; },
        get textureChart() { return mapChart; },
        selectCountry,
        selectProvince,
        zoomToCity,
        locateInstitution,
        zoomGlobe,
        resetView,
        exitZoom,
        // 嵌入看板时，切换视图或窗口尺寸变化后由宿主调用。
        setActive: setAtlasActive,
        resize() { setAtlasActive(true); },
      };
    } catch (error) {
      showFatalError(error);
    }
  }

  initialize();
})();
