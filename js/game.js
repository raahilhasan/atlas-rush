// =============================================================
//  game.js — draws the maps and runs the quiz.
// =============================================================
//  Sections:
//   1. Setup and helpers
//   2. Name matching (turning what you type into a country)
//   3. Drawing maps (start-screen thumbnails and the game map)
//   4. The game itself (start, answers, timer, end)
//   5. Start screen
// =============================================================

(function () {
  "use strict";

  // ---------- 1. Setup and helpers ----------
  const W = 1000, H = 640;              // size of the game map's drawing area
  const REGIONS = window.REGIONS;
  const COUNTRIES = window.COUNTRIES;
  const $ = (id) => document.getElementById(id);

  // Unpack the map data into a list of country shapes (skip Antarctica).
  const unpack = (topo) =>
    topojson.feature(topo, topo.objects.countries).features
      .filter((f) => f.properties.name !== "Antarctica");
  const shapes = unpack(window.WORLD_50M);     // detailed, for the game
  const thumbShapes = unpack(window.WORLD_110M); // simpler, for thumbnails

  const shapeByName = new Map(shapes.map((f) => [f.properties.name, f]));
  const geoNames = (c) => (c.point ? [] : [].concat(c.geo || c.name));

  // Which quiz country owns each shape in the map data?
  const ownerOf = new Map();
  COUNTRIES.forEach((c) => geoNames(c).forEach((n) => ownerOf.set(n, c)));

  const countriesIn = (regionId) =>
    regionId === "world" ? COUNTRIES : COUNTRIES.filter((c) => c.region === regionId);

  const byName = (a, b) => a.name.localeCompare(b.name);

  function formatTime(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  // Best scores are kept in this browser only.
  const BEST_KEY = "atlasRush.best";
  function loadBest() {
    try { return JSON.parse(localStorage.getItem(BEST_KEY)) || {}; } catch (e) { return {}; }
  }
  function saveBest(all) {
    try { localStorage.setItem(BEST_KEY, JSON.stringify(all)); } catch (e) { /* storage blocked */ }
  }
  // How long a best score took. Older saves only kept the time left on the clock,
  // so for those we work it out from the region's time limit.
  function bestTimeUsed(region, best) {
    return best.timeUsed != null ? best.timeUsed : Math.max(0, region.time - best.timeLeft);
  }
  // A score beats another if it found more countries, or the same number faster.
  function isBetter(region, score, old) {
    if (!old) return true;
    return score.found > old.found ||
      (score.found === old.found && score.timeUsed < bestTimeUsed(region, old));
  }
  const bestLabel = (region, b) => `${b.found} / ${b.total} in ${formatTime(bestTimeUsed(region, b))}`;

  // ---------- 2. Name matching ----------
  // "Côte d'Ivoire" -> "cotedivoire", "The Gambia" -> "gambia", "St. Lucia" -> "stlucia"
  function normalize(text) {
    return text
      .toLowerCase()
      .normalize("NFD").replace(/[̀-ͯ]/g, "") // strip accents
      .replace(/&/g, " and ")
      .replace(/\bsaint\b/g, "st")
      .replace(/^\s*the\s+/, "")
      .replace(/[^a-z0-9]/g, "");                        // drop spaces & punctuation
  }

  // Every accepted answer -> the country it belongs to.
  const answerToCountry = new Map();
  COUNTRIES.forEach((c) => {
    [c.name, ...(c.aliases || [])].forEach((a) => answerToCountry.set(normalize(a), c));
  });

  // ---------- 3. Drawing maps ----------
  // A box of points around the region, used to zoom the map to fit it.
  function boundsShape([[west, south], [east, north]]) {
    const pts = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const lon = west + ((east - west) * i) / steps;
      const lat = south + ((north - south) * i) / steps;
      pts.push([lon, south], [lon, north], [west, lat], [east, lat]);
    }
    return { type: "MultiPoint", coordinates: pts };
  }

  function makeProjection(region, width, height, pad) {
    const v = region.view;
    const projection = v.projection === "naturalEarth"
      ? d3.geoNaturalEarth1()
      : d3.geoAzimuthalEqualArea().rotate(v.rotate).clipAngle(90);
    return projection.fitExtent([[pad, pad], [width - pad, height - pad]], boundsShape(v.bounds));
  }

  // Small map picture for a start-screen card.
  function drawThumbnail(svgEl, region, width, height) {
    const path = d3.geoPath(makeProjection(region, width, height, 6));
    const svg = d3.select(svgEl).attr("viewBox", `0 0 ${width} ${height}`);
    for (const f of thumbShapes) {
      const owner = ownerOf.get(f.properties.name);
      const inRegion = owner && (region.id === "world" || owner.region === region.id);
      const d = path(f);
      if (d) svg.append("path").attr("d", d).attr("class", inRegion ? "thumb-region" : "thumb-land");
    }
  }

  // ---------- 4. The game ----------
  const svg = d3.select("#map");
  const input = $("answer");
  const tooltip = $("tooltip");
  let game = null;   // everything about the round being played
  let zoom = null;

  function startGame(region) {
    stopTimer();
    const countries = countriesIn(region.id);
    game = {
      region,
      countries,
      inQuiz: new Set(countries),
      found: new Set(),
      elements: new Map(),   // country -> its shapes on the map
      answers: [...answerToCountry].filter(([, c]) => c.region === region.id || region.id === "world"),
      endAt: performance.now() + region.time * 1000,
      timeLeft: region.time,
      over: false,
      paused: false,
      ticker: null,
      pending: null,
    };

    $("menu").hidden = true;
    $("game").hidden = false;
    $("region-title").textContent = region.name;
    $("result").hidden = true;
    $("missed-title").hidden = true;
    $("missed-list").hidden = true;
    $("found-list").innerHTML = "";
    $("missed-list").innerHTML = "";
    $("giveup-btn").disabled = false;
    $("pause-btn").disabled = false;
    $("pause-btn").textContent = "Pause";
    $("pause-overlay").hidden = true;
    input.disabled = false;
    input.value = "";

    drawGameMap();
    updateScore();
    updateTimer();
    game.ticker = setInterval(updateTimer, 200);
    input.focus();
    window.scrollTo({ top: 0 });
  }

  function drawGameMap() {
    svg.selectAll("*").remove();
    const isWorld = game.region.id === "world";
    const projection = makeProjection(game.region, W, H, 16);
    const path = d3.geoPath(projection);

    const root = svg.append("g");
    root.append("path").datum(d3.geoGraticule10()).attr("class", "graticule").attr("d", path);
    const contextLayer = root.append("g");
    const countryLayer = root.append("g");
    const markerLayer = root.append("g");

    const remember = (country, el) => {
      if (!game.elements.has(country)) game.elements.set(country, []);
      game.elements.get(country).push(el);
    };

    // Country shapes: quiz countries are grey, everything else is faded.
    for (const f of shapes) {
      const d = path(f);
      if (!d) continue;
      const owner = ownerOf.get(f.properties.name);
      if (owner && game.inQuiz.has(owner)) {
        remember(owner, countryLayer.append("path").attr("class", "country").attr("d", d).datum(owner).node());
      } else {
        contextLayer.append("path").attr("class", "context").attr("d", d);
      }
    }

    // Tiny countries get a dot so you can see them.
    const tinyArea = isWorld ? 20 : 60;
    const dotSize = isWorld ? 3.5 : 7;
    for (const c of game.countries) {
      let centre;
      if (c.point) {
        centre = projection(c.point);
      } else {
        const own = geoNames(c).map((n) => shapeByName.get(n)).filter(Boolean);
        const area = d3.sum(own, (f) => path.area(f));
        if (area >= tinyArea) continue;
        const biggest = own.reduce((a, b) => (path.area(a) >= path.area(b) ? a : b));
        centre = path.centroid(biggest);
      }
      if (!centre || !isFinite(centre[0]) || !isFinite(centre[1])) continue;
      remember(c, markerLayer.append("circle")
        .attr("class", "marker").attr("cx", centre[0]).attr("cy", centre[1])
        .attr("r", dotSize).datum(c).node());
    }

    // Zoom and drag the map. Dots grow only a little as you zoom in,
    // so they never cover up their neighbours.
    zoom = d3.zoom()
      .scaleExtent([1, 20])
      .translateExtent([[0, 0], [W, H]])
      .on("zoom", (event) => {
        root.attr("transform", event.transform);
        markerLayer.selectAll("circle").attr("r", dotSize / Math.sqrt(event.transform.k));
        tooltip.hidden = true;
      });
    svg.call(zoom).on("dblclick.zoom", null);
  }

  function zoomBy(factor) { svg.transition().duration(300).call(zoom.scaleBy, factor); }
  $("zoom-in").addEventListener("click", () => { zoomBy(1.8); refocus(); });
  $("zoom-out").addEventListener("click", () => { zoomBy(1 / 1.8); refocus(); });
  $("zoom-reset").addEventListener("click", () => {
    svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity);
    refocus();
  });

  // Keep the typing box focused after clicking the map (on computers).
  function refocus() {
    if (game && !game.over && window.matchMedia("(pointer: fine)").matches) input.focus();
  }
  svg.on("mouseup", refocus);

  // Hover a country to see its name — only once you've found it, or after the round.
  svg.on("pointermove", (event) => {
    const c = event.target.__data__;
    const known = c && c.name && game && (game.over || game.found.has(c));
    if (!known) { tooltip.hidden = true; return; }
    const box = svg.node().parentNode.getBoundingClientRect();
    tooltip.textContent = c.name;
    tooltip.style.left = event.clientX - box.left + "px";
    tooltip.style.top = event.clientY - box.top + "px";
    tooltip.hidden = false;
  });
  svg.on("pointerleave", () => { tooltip.hidden = true; });

  // ----- Typing answers -----
  input.addEventListener("input", () => checkAnswer(false));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") checkAnswer(true); });

  function checkAnswer(force) {
    if (!game || game.over) return;
    clearTimeout(game.pending);
    const typed = normalize(input.value);
    if (!typed) return;
    const country = answerToCountry.get(typed);
    if (!country || !game.inQuiz.has(country) || game.found.has(country)) return;

    // If you typed "Guinea" you might be heading for "Guinea-Bissau",
    // so wait a moment (or for Enter) before accepting it.
    const couldBeLonger = game.answers.some(([key, c]) =>
      key.length > typed.length && key.startsWith(typed) && !game.found.has(c));
    if (couldBeLonger && !force) {
      game.pending = setTimeout(() => checkAnswer(true), 700);
      return;
    }
    acceptAnswer(country);
  }

  function acceptAnswer(country) {
    game.found.add(country);
    for (const el of game.elements.get(country) || []) {
      el.classList.add("found", "pop");
      setTimeout(() => el.classList.remove("pop"), 650);
    }
    input.value = "";
    input.classList.add("flash");
    setTimeout(() => input.classList.remove("flash"), 300);
    addToList($("found-list"), country, true);
    updateScore();
    if (game.found.size === game.countries.length) endGame("won");
  }

  // Insert a name into a list, keeping it in A–Z order.
  function addToList(list, country, animate) {
    const li = document.createElement("li");
    li.textContent = country.name;
    if (animate) li.className = "new";
    const after = [...list.children].find((x) => x.textContent.localeCompare(country.name) > 0);
    list.insertBefore(li, after || null);
  }

  function updateScore() {
    const total = game.countries.length;
    $("score").textContent = `${game.found.size} / ${total}`;
    $("progress-bar").style.width = (100 * game.found.size) / total + "%";
  }

  // ----- Timer -----
  function updateTimer() {
    game.timeLeft = Math.max(0, (game.endAt - performance.now()) / 1000);
    const timer = $("timer");
    timer.textContent = formatTime(game.timeLeft);
    timer.classList.toggle("low", game.timeLeft <= 30);
    if (game.timeLeft <= 0 && !game.over) endGame("time");
  }
  function stopTimer() { if (game) clearInterval(game.ticker); }

  // ----- Pause -----
  // Pausing remembers how much time is left, stops the clock and hides the map.
  // Resuming sets a new finish time from what was left.
  function pauseGame() {
    if (!game || game.over || game.paused) return;
    updateTimer();
    if (game.over) return; // the clock ran out at that exact moment
    stopTimer();
    clearTimeout(game.pending);
    game.paused = true;
    input.disabled = true;
    tooltip.hidden = true;
    $("pause-btn").textContent = "Resume";
    $("pause-overlay").hidden = false;
    $("resume-btn").focus();
  }

  function resumeGame() {
    if (!game || game.over || !game.paused) return;
    game.paused = false;
    game.endAt = performance.now() + game.timeLeft * 1000;
    game.ticker = setInterval(updateTimer, 200);
    input.disabled = false;
    $("pause-btn").textContent = "Pause";
    $("pause-overlay").hidden = true;
    input.focus();
  }

  $("pause-btn").addEventListener("click", () => (game && game.paused ? resumeGame() : pauseGame()));
  $("resume-btn").addEventListener("click", resumeGame);

  // Esc pauses and resumes, but only while you're on the game screen.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || $("game").hidden) return;
    if (game && game.paused) resumeGame(); else pauseGame();
  });

  // ----- End of a round -----
  function endGame(reason) {
    stopTimer();
    clearTimeout(game.pending);
    game.over = true;
    game.paused = false;
    input.disabled = true;
    input.value = "";
    $("giveup-btn").disabled = true;
    $("pause-btn").disabled = true;
    $("pause-btn").textContent = "Pause";
    $("pause-overlay").hidden = true;

    // Show what you missed in red.
    const missed = game.countries.filter((c) => !game.found.has(c)).sort(byName);
    for (const c of missed) {
      for (const el of game.elements.get(c) || []) el.classList.add("missed");
      addToList($("missed-list"), c, false);
    }
    $("missed-title").hidden = false;
    $("missed-list").hidden = false;

    // Score and best score.
    const found = game.found.size, total = game.countries.length;
    // Time used matches what the clock showed (paused time doesn't count).
    const timeUsed = Math.max(0, game.region.time - Math.ceil(game.timeLeft));
    const all = loadBest();
    const old = all[game.region.id];
    const isBest = found > 0 && isBetter(game.region, { found, timeUsed }, old);
    if (isBest) { all[game.region.id] = { found, total, timeUsed }; saveBest(all); }

    const titles = { won: "You got them all! 🎉", time: "Time's up!", gaveup: "Round over" };
    let text = reason === "won"
      ? `All ${total} countries in ${formatTime(timeUsed)}.`
      : `You named ${found} of ${total} countries (${Math.round((100 * found) / total)}%) in ${formatTime(timeUsed)}.`;
    if (isBest) text += " New best!";
    else if (old) text += ` Your best: ${bestLabel(game.region, old)}.`;
    if (missed.length) text += " Hover the red countries to see their names.";

    $("result-title").textContent = titles[reason];
    $("result-text").textContent = text;
    $("result").hidden = false;
    $("again-btn").focus();
  }

  $("giveup-btn").addEventListener("click", () => { if (game && !game.over) endGame("gaveup"); });
  $("again-btn").addEventListener("click", () => startGame(game.region));
  $("menu-btn").addEventListener("click", showMenu);
  $("back-btn").addEventListener("click", showMenu);

  // ---------- 5. Start screen ----------
  const cards = new Map(); // region id -> the "best" line on its card

  function buildMenu() {
    const grid = $("region-grid");
    for (const region of REGIONS) {
      const isWorld = region.id === "world";
      const card = document.createElement("button");
      card.type = "button";
      card.className = "region-card" + (isWorld ? " featured" : "");
      card.innerHTML = `
        <svg aria-hidden="true"></svg>
        <div class="info">
          <h3>${region.name}</h3>
          <div class="meta">${countriesIn(region.id).length} countries · ${formatTime(region.time)} on the clock</div>
          <div class="best"></div>
        </div>`;
      drawThumbnail(card.querySelector("svg"), region, isWorld ? 760 : 400, isWorld ? 340 : 230);
      card.addEventListener("click", () => startGame(region));
      grid.appendChild(card);
      cards.set(region.id, card.querySelector(".best"));
    }
  }

  function showMenu() {
    stopTimer();
    if (game) clearTimeout(game.pending);
    $("game").hidden = true;
    $("menu").hidden = false;
    const best = loadBest();
    for (const [id, el] of cards) {
      const b = best[id];
      const region = REGIONS.find((r) => r.id === id);
      el.textContent = b ? `Best: ${bestLabel(region, b)}` : "";
    }
  }

  buildMenu();
  showMenu();
})();
