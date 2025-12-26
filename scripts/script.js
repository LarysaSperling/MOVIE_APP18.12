(() => {
  "use strict";


  const CONFIG = {
    API_KEY: "6b09bc78",
    BASE_URL: "https://www.omdbapi.com/",
    LS_FAV: "omdb_favorites_v1",
    LS_THEME: "omdb_theme_v1",
    LS_ENRICH: "omdb_enrich_cache_v1",
    ENRICH_CACHE_LIMIT: 250,
    ENRICH_CONCURRENCY: 4,
  };

  const $ = (id) => document.getElementById(id);

  const DOM = {
    q: $("q"),
    btnSearch: $("btnSearch"),
    btnLucky: $("btnLucky"),
    favLink: $("favLink"),
    favCount: $("favCount"),
    favIcon: $("favIcon"),
    themeToggle: $("themeToggle"),
    themeIcon: $("themeIcon"),

    yearFrom: $("yearFrom"),
    yearTo: $("yearTo"),
    ratingFrom: $("ratingFrom"),
    ratingTo: $("ratingTo"),
    btnResetFilters: $("btnResetFilters"),

    sort: $("sort"),
    pageTitle: $("pageTitle"),
    sidebarTitle: $("sidebarTitle"),
    filtersBox: $("filtersBox"),
    foundLine: $("foundLine"),
    movies: $("movies"),
    stateBox: $("stateBox"),
    moreBox: $("moreBox"),
    btnMore: $("btnMore"),
    apiKeyLabel: $("apiKeyLabel"),

    modalOverlay: $("modalOverlay"),
    modalBody: $("modalBody"),
    modalFooter: $("modalFooter"),
    btnCloseModal: $("btnCloseModal"),
  };

  if (DOM.apiKeyLabel) DOM.apiKeyLabel.textContent = CONFIG.API_KEY;

 
  const Utils = {
    safeParse(value, fallback) {
      try {
        return JSON.parse(value);
      } catch {
        return fallback;
      }
    },

    clamp(n, min, max) {
      return Math.max(min, Math.min(max, n));
    },

    debounce(fn, delay = 250) {
      let t;
      return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), delay);
      };
    },

    escapeHtml(s) {
      return String(s ?? "").replace(/[&<>'\"]/g, (c) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;",
      }[c]));
    },

    normalizeYear(v) {
      if (!v || v === "N/A") return null;
      const m = String(v).match(/\d{4}/);
      return m ? parseInt(m[0], 10) : null;
    },

    normalizeRating(v) {
      if (!v || v === "N/A") return null;
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : null;
    },

    splitGenres(s) {
      if (!s || s === "N/A") return [];
      return String(s).split(",").map((x) => x.trim()).filter(Boolean);
    },

    safePoster(p) {
      if (!p || p === "N/A") return "";
      const url = String(p).trim();
      const cleaned = url.replace(/[\s"'<>]+/g, "");
      if (cleaned.startsWith("http://")) return "https://" + cleaned.slice(7);
      if (cleaned.startsWith("https://")) return cleaned;
      return "";
    },

    starsText(r10) {
      if (r10 == null) return "—";
      const stars5 = r10 / 2;
      const full = Math.floor(stars5);
      const half = stars5 - full >= 0.5;
      const empty = 5 - full - (half ? 1 : 0);
      return "★".repeat(full) + (half ? "☆" : "") + "✩".repeat(empty);
    },

    getRandomLuckyQuery() {
      const words = [
        "star","dark","moon","love","night","lost","road","home","game","time",
        "blue","black","red","king","girl","man","war","city","world","dead",
        "secret","last","first","fire","snow","dream","shadow",
      ];
      const w = words[Math.floor(Math.random() * words.length)];
      const letters = "abcdefghijklmnopqrstuvwxyz";
      const tail = Math.random() < 0.5 ? "" : letters[Math.floor(Math.random() * letters.length)];
      return (w + tail).slice(0, 8);
    },
  };

 
  const State = {
    view: "search", 
    query: "",
    page: 1,
    totalResults: 0,

    rawResults: [], 
    loading: false,
    enriching: false,
    error: null,

    sort: "relevance",
    favorites: new Map(),

    modal: { open: false, loading: false, error: null, data: null },
  };

  
  const Storage = {
    loadTheme() {
      const t = localStorage.getItem(CONFIG.LS_THEME);
      const dark = t === "dark";
      document.body.classList.toggle("light", !dark);
      if (DOM.themeToggle) DOM.themeToggle.checked = dark;
      if (DOM.themeIcon) DOM.themeIcon.textContent = dark ? "dark_mode" : "light_mode";
    },

    setTheme(dark) {
      document.body.classList.toggle("light", !dark);
      localStorage.setItem(CONFIG.LS_THEME, dark ? "dark" : "light");
      if (DOM.themeIcon) DOM.themeIcon.textContent = dark ? "dark_mode" : "light_mode";
    },

    loadFavorites() {
      const arr = Utils.safeParse(localStorage.getItem(CONFIG.LS_FAV), []);
      State.favorites = new Map();
      if (Array.isArray(arr)) {
        for (const m of arr) if (m?.imdbID) State.favorites.set(m.imdbID, m);
      }
      UI.updateFavUI();
    },

    saveFavorites() {
      localStorage.setItem(CONFIG.LS_FAV, JSON.stringify(Array.from(State.favorites.values())));
      UI.updateFavUI();
    },
  };


  const Api = {
    async omdb(params) {
      const url = new URL(CONFIG.BASE_URL);
      url.searchParams.set("apikey", CONFIG.API_KEY);
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null || v === "") continue;
        url.searchParams.set(k, String(v));
      }

      const res = await fetch(url.toString());
      if (!res.ok) throw new Error("HTTP " + res.status);

      const data = await res.json();
      if (data?.Response === "False") {
        const err = new Error(data?.Error || "OMDb error");
        err.name = "OMDbError";
        err.omdbError = data?.Error;
        throw err;
      }
      return data;
    },
  };

 
  const EnrichCache = (() => {
    const mem = new Map(); 

    function load() {
      const arr = Utils.safeParse(localStorage.getItem(CONFIG.LS_ENRICH), []);
      if (!Array.isArray(arr)) return;
      for (const m of arr) if (m?.imdbID) mem.set(m.imdbID, m);
    }

    const saveDebounced = Utils.debounce(() => {
      const values = Array.from(mem.values()).slice(-CONFIG.ENRICH_CACHE_LIMIT);
      try {
        localStorage.setItem(CONFIG.LS_ENRICH, JSON.stringify(values));
      } catch {
        try {
          localStorage.setItem(CONFIG.LS_ENRICH, JSON.stringify(values.slice(-120)));
        } catch {}
      }
    }, 700);

    function get(id) { return mem.get(id); }
    function has(id) { return mem.has(id); }
    function set(id, value) { mem.set(id, value); saveDebounced(); }

    async function enrich(items) {
      const out = new Array(items.length);
      let idx = 0;

      async function worker() {
        while (idx < items.length) {
          const i = idx++;
          const m = items[i];
          const id = m.imdbID;

          if (!id) {
            out[i] = null;
            continue;
          }

          if (has(id)) {
            out[i] = { ...get(id), ...m };
            continue;
          }

          try {
            const d = await Api.omdb({ i: id, plot: "short" });
            const enriched = {
              ...m,
              _genres: Utils.splitGenres(d.Genre),
              _imdbRating: Utils.normalizeRating(d.imdbRating),
              _plotShort: d.Plot && d.Plot !== "N/A" ? d.Plot.slice(0, 140) : "",
            };
            set(id, enriched);
            out[i] = enriched;
          } catch {
            const fallback = { ...m, _genres: [], _imdbRating: null, _plotShort: "" };
            set(id, fallback);
            out[i] = fallback;
          }
        }
      }

      await Promise.all(
        Array.from({ length: Math.min(CONFIG.ENRICH_CONCURRENCY, items.length) }, () => worker())
      );

      return out.filter(Boolean);
    }

    return { load, enrich };
  })();

  
  const Filters = {
    selectedGenres() {
      return Array.from(document.querySelectorAll(".genreCb:checked")).map((cb) => cb.value);
    },

    apply(arr) {
      const yFrom = DOM.yearFrom?.value ? parseInt(DOM.yearFrom.value, 10) : null;
      const yTo = DOM.yearTo?.value ? parseInt(DOM.yearTo.value, 10) : null;

      let rFrom = DOM.ratingFrom?.value ? parseFloat(DOM.ratingFrom.value) : null;
      let rTo = DOM.ratingTo?.value ? parseFloat(DOM.ratingTo.value) : null;
      if (rFrom != null) rFrom = Utils.clamp(rFrom, 0, 10);
      if (rTo != null) rTo = Utils.clamp(rTo, 0, 10);

      const genres = Filters.selectedGenres();

      return arr.filter((m) => {
        const y = Utils.normalizeYear(m.Year);
        const r = m._imdbRating;
        const gs = m._genres || [];

        if (yFrom != null && (y == null || y < yFrom)) return false;
        if (yTo != null && (y == null || y > yTo)) return false;

        if (rFrom != null || rTo != null) {
          if (r == null) return State.enriching ? true : false;
          if (rFrom != null && r < rFrom) return false;
          if (rTo != null && r > rTo) return false;
        }

        if (genres.length) {
          if (!gs.length) return State.enriching ? true : false;
          const set = new Set(gs);
          if (!genres.some((g) => set.has(g))) return false;
        }

        return true;
      });
    },

    sort(arr) {
      const s = State.sort;
      const a = arr.slice();

      switch (s) {
        case "title_asc":
          a.sort((x, y) => String(x.Title).localeCompare(String(y.Title), "ru"));
          break;
        case "year_desc":
          a.sort((x, y) => (Utils.normalizeYear(y.Year) ?? -1) - (Utils.normalizeYear(x.Year) ?? -1));
          break;
        case "year_asc":
          a.sort((x, y) => (Utils.normalizeYear(x.Year) ?? 9999) - (Utils.normalizeYear(y.Year) ?? 9999));
          break;
        case "rating_desc":
          a.sort((x, y) => (y._imdbRating ?? -1) - (x._imdbRating ?? -1));
          break;
        case "rating_asc":
          a.sort((x, y) => (x._imdbRating ?? 999) - (y._imdbRating ?? 999));
          break;
        case "relevance":
        default:
          break;
      }
      return a;
    },
  };


  const UI = {
    updateFavUI() {
      if (DOM.favCount) DOM.favCount.textContent = String(State.favorites.size);
      if (DOM.favIcon) DOM.favIcon.classList.toggle("is-active", State.favorites.size > 0);
    },

    renderStateBox(kind, text) {
      if (!DOM.stateBox) return;
      DOM.stateBox.innerHTML = "";
      if (!kind) return;

      const box = document.createElement("div");
      box.className = "empty";

      if (kind === "loading") {
        box.innerHTML = `
          <div class="spinner" style="margin:0 auto 10px;"></div>
          <div style="font-weight:900">Загрузка</div>
          <div class="muted" style="margin-top:6px">${Utils.escapeHtml(text || "Ищем фильмы…")}</div>
        `;
      } else {
        box.innerHTML = `<div style="font-weight:950">${Utils.escapeHtml(text || "")}</div>`;
      }

      DOM.stateBox.appendChild(box);
    },

    renderSkeletons(count = 6) {
      if (!DOM.movies) return;
      DOM.movies.innerHTML = Array.from({ length: count })
        .map(() => `
          <article class="card movie">
            <div class="inner">
              <div class="poster skeleton"></div>
              <div class="skeleton line"></div>
              <div class="skeleton line short"></div>
              <div class="skeleton line"></div>
            </div>
          </article>
        `)
        .join("");
    },

    movieCard(m) {
      const favOn = State.favorites.has(m.imdbID);
      const img = Utils.safePoster(m.Poster);
      const genres = (m._genres || []).slice(0, 3);
      const r = m._imdbRating;
      const plot = m._plotShort || "";

      return `
        <article class="card movie">
          <div class="inner">
            <div class="poster ${img ? "" : "noimg"}">
              ${
                img
                  ? `<img src="${img}" alt="${Utils.escapeHtml(m.Title)}" loading="lazy"
                      onerror="this.parentElement.classList.add('noimg'); this.remove();">`
                  : ``
              }
            </div>

            <div class="titleRow">
              <div style="min-width:0">
                <div class="mTitle" title="${Utils.escapeHtml(m.Title)}">${Utils.escapeHtml(m.Title)}</div>
                <div class="mYear">${Utils.escapeHtml(m.Year || "—")}</div>
              </div>

              <button class="iconBtn ${favOn ? "favOn" : ""}" data-fav="${m.imdbID}" title="Избранное">
                <span class="material-symbols-rounded">favorite</span>
              </button>
            </div>

            <div class="chips">
              ${genres.map((g) => `<span class="chip">${Utils.escapeHtml(g)}</span>`).join("")}
            </div>

            <div class="rating">
              <span class="stars">${Utils.starsText(r)}</span>
              <span style="font-size:13px">${r != null ? r.toFixed(1) : "N/A"}</span>
            </div>

            <div class="plot">${Utils.escapeHtml(plot)}</div>

            <div class="actions">
              <button class="btn" data-details="${m.imdbID}">Подробнее</button>
            </div>
          </div>
        </article>
      `;
    },

    renderList(arr) {
      if (!DOM.movies) return;
      DOM.movies.innerHTML = arr.map(UI.movieCard).join("");
    },

    render() {
      UI.updateFavUI();

      document.querySelectorAll(".genreCb").forEach((cb) => {
        cb.disabled = State.view === "search" && State.enriching;
      });

      if (State.view === "favorites") {
        if (DOM.pageTitle) DOM.pageTitle.textContent = "Избранное";
        if (DOM.sidebarTitle) DOM.sidebarTitle.textContent = "Фильтры";
        if (DOM.moreBox) DOM.moreBox.style.display = "none";

        const favs = Array.from(State.favorites.values());
        const filtered = Filters.apply(favs);
        const sorted = Filters.sort(filtered);

        if (DOM.foundLine) DOM.foundLine.textContent = `Найдено ${sorted.length} фильмов (из ${favs.length})`;

        if (!sorted.length) {
          UI.renderStateBox("empty", favs.length ? "В избранном нет фильмов по выбранным фильтрам" : "Вы ещё не добавили ни одного фильма в избранное");
          if (DOM.movies) DOM.movies.innerHTML = "";
          return;
        }

        UI.renderStateBox(null);
        UI.renderList(sorted);
        return;
      }

      if (DOM.pageTitle) DOM.pageTitle.textContent = "Результаты";
      if (DOM.sidebarTitle) DOM.sidebarTitle.textContent = "Фильтры";
      if (DOM.filtersBox) DOM.filtersBox.style.display = "";

      if (State.loading && State.rawResults.length === 0) {
        UI.renderStateBox("loading", "Ищем фильмы…");
        UI.renderSkeletons(6);
        if (DOM.foundLine) DOM.foundLine.textContent = "Загрузка…";
        if (DOM.moreBox) DOM.moreBox.style.display = "none";
        return;
      }

      if (State.error) {
        UI.renderStateBox("error", State.error);
        if (DOM.movies) DOM.movies.innerHTML = "";
        if (DOM.foundLine) DOM.foundLine.textContent = "Найдено 0 фильмов";
        if (DOM.moreBox) DOM.moreBox.style.display = "none";
        return;
      }

      const filtered = Filters.apply(State.rawResults);
      const sorted = Filters.sort(filtered);

      const extra = State.enriching ? " · жанры/рейтинг загружаются…" : "";
      if (DOM.foundLine) DOM.foundLine.textContent = `Найдено ${sorted.length} фильмов` + extra;

      if (!sorted.length) {
        UI.renderStateBox("empty", "Фильмы не найдены, попробуйте изменить запрос или фильтры");
        if (DOM.movies) DOM.movies.innerHTML = "";
        if (DOM.moreBox) DOM.moreBox.style.display = "none";
        return;
      }

      UI.renderStateBox(null);
      UI.renderList(sorted);

      const canMore = State.rawResults.length < State.totalResults && !State.loading;
      if (DOM.moreBox) DOM.moreBox.style.display = "grid";
      if (DOM.btnMore) {
        DOM.btnMore.disabled = !canMore;
        DOM.btnMore.textContent = State.loading ? "Подгружаем…" : "Показать ещё";
      }
    },
  };


  const Favorites = {
    isFav(id) {
      return State.favorites.has(id);
    },

    toggle(movie) {
      if (!movie?.imdbID) return;

      if (State.favorites.has(movie.imdbID)) {
        State.favorites.delete(movie.imdbID);
      } else {
        const genres = movie._genres ?? Utils.splitGenres(movie.Genre);
        const rating = movie._imdbRating ?? Utils.normalizeRating(movie.imdbRating);
        const plot = movie._plotShort ?? (movie.Plot && movie.Plot !== "N/A" ? movie.Plot.slice(0, 140) : "");
        State.favorites.set(movie.imdbID, {
          ...movie,
          _genres: genres || [],
          _imdbRating: rating ?? null,
          _plotShort: plot || "",
        });
      }

      Storage.saveFavorites();
      UI.render();
    },
  };


  const Modal = {
    open() {
      State.modal.open = true;
      State.modal.loading = true;
      State.modal.error = null;
      State.modal.data = null;
      Modal.render();
    },

    close() {
      State.modal.open = false;
      State.modal.loading = false;
      State.modal.error = null;
      State.modal.data = null;
      Modal.render();
    },

    async show(imdbID) {
      if (!imdbID) return;
      Modal.open();

      try {
        const d = await Api.omdb({ i: imdbID, plot: "full" });
        State.modal.data = d;
      } catch (e) {
        State.modal.error = e?.message || "Ошибка";
      } finally {
        State.modal.loading = false;
        Modal.render();
      }
    },

    render() {
      if (!DOM.modalOverlay) return;

      DOM.modalOverlay.classList.toggle("open", State.modal.open);
      DOM.modalOverlay.setAttribute("aria-hidden", State.modal.open ? "false" : "true");
      if (!State.modal.open) return;

      if (State.modal.loading) {
        if (DOM.modalBody) DOM.modalBody.innerHTML = `<div class="center"><div class="spinner"></div><div class="muted" style="margin-top:10px">Загружаем детали…</div></div>`;
        if (DOM.modalFooter) DOM.modalFooter.innerHTML = `<button class="btn" id="btnBack"><span class="material-symbols-rounded">arrow_back</span> Назад</button>`;
        Modal.bindFooter();
        return;
      }

      if (State.modal.error) {
        if (DOM.modalBody) DOM.modalBody.innerHTML = `<div class="empty"><div style="font-weight:950">Ошибка</div><div class="muted" style="margin-top:8px">${Utils.escapeHtml(State.modal.error)}</div></div>`;
        if (DOM.modalFooter) DOM.modalFooter.innerHTML = `<button class="btn" id="btnBack"><span class="material-symbols-rounded">arrow_back</span> Назад</button>`;
        Modal.bindFooter();
        return;
      }

      const d = State.modal.data;
      if (!d) {
        if (DOM.modalBody) DOM.modalBody.innerHTML = `<div class="empty"><div style="font-weight:950">Нет данных</div></div>`;
        if (DOM.modalFooter) DOM.modalFooter.innerHTML = `<button class="btn" id="btnBack"><span class="material-symbols-rounded">arrow_back</span> Назад</button>`;
        Modal.bindFooter();
        return;
      }

      const img = Utils.safePoster(d.Poster);
      const year = Utils.normalizeYear(d.Year) ?? d.Year;
      const genres = Utils.splitGenres(d.Genre);
      const rating = Utils.normalizeRating(d.imdbRating);
      const favOn = Favorites.isFav(d.imdbID);

      const trailerQ = encodeURIComponent(`${d.Title} ${year} trailer`);
      const trailerUrl = `https://www.youtube.com/results?search_query=${trailerQ}`;

      if (DOM.modalBody) {
        DOM.modalBody.innerHTML = `
          <div class="detailGrid">
            <div class="poster ${img ? "" : "noimg"}" style="border-radius:22px;">
              ${
                img
                  ? `<img src="${img}" alt="${Utils.escapeHtml(d.Title)}"
                      onerror="this.parentElement.classList.add('noimg'); this.remove();">`
                  : ``
              }
            </div>

            <div>
              <div class="detailTitle">${Utils.escapeHtml(d.Title)}</div>

              <div class="detailMeta">
                <span>${Utils.escapeHtml(String(year))}</span>
                <span>•</span>
                <span>${d.Runtime && d.Runtime !== "N/A" ? Utils.escapeHtml(d.Runtime) : "Длительность: —"}</span>
              </div>

              <div class="chips" style="margin-top:10px">
                ${genres.map((g) => `<span class="chip">${Utils.escapeHtml(g)}</span>`).join("")}
              </div>

              <div class="rating" style="margin-top:10px">
                <span class="stars">${Utils.starsText(rating)}</span>
                <span style="font-size:13px">${rating != null ? rating.toFixed(1) : "N/A"}</span>
              </div>

              <div style="margin-top:10px; font-size:14px;">
                <div><b>Режиссёр:</b> <span class="muted">${Utils.escapeHtml(d.Director && d.Director !== "N/A" ? d.Director : "—")}</span></div>
                <div style="margin-top:6px;"><b>Актёры:</b> <span class="muted">${Utils.escapeHtml(d.Actors && d.Actors !== "N/A" ? d.Actors : "—")}</span></div>
              </div>

              <div class="detailText">
                ${Utils.escapeHtml(d.Plot && d.Plot !== "N/A" ? d.Plot : "Описание отсутствует.")}
              </div>

              <div style="margin-top:12px; display:flex; gap:10px; flex-wrap:wrap;">
                <button class="btn ${favOn ? "primary" : ""}" id="btnFavInModal">
                  <span class="material-symbols-rounded">favorite</span>
                  ${favOn ? "В избранном" : "Добавить в избранное"}
                </button>

                <button class="btn primary" id="btnTrailer">
                  <span class="material-symbols-rounded">smart_display</span>
                  Трейлер
                </button>
              </div>
            </div>
          </div>
        `;
      }

      if (DOM.modalFooter) {
        DOM.modalFooter.innerHTML = `
          <button class="btn" id="btnBack">
            <span class="material-symbols-rounded">arrow_back</span> Назад
          </button>
        `;
      }

      Modal.bindFooter(d, trailerUrl);
    },

    bindFooter(details, trailerUrl) {
      const back = document.getElementById("btnBack");
      if (back) back.onclick = Modal.close;

      const btnFav = document.getElementById("btnFavInModal");
      if (btnFav && details) {
        btnFav.onclick = () => {
          const movieLike = {
            imdbID: details.imdbID,
            Title: details.Title,
            Year: details.Year,
            Poster: details.Poster,
            _genres: Utils.splitGenres(details.Genre),
            _imdbRating: Utils.normalizeRating(details.imdbRating),
            _plotShort: details.Plot && details.Plot !== "N/A" ? details.Plot.slice(0, 140) : "",
          };
          Favorites.toggle(movieLike);
          Modal.render();
        };
      }

      const btnTrailer = document.getElementById("btnTrailer");
      if (btnTrailer && trailerUrl) {
        btnTrailer.onclick = () => window.open(trailerUrl, "_blank", "noopener,noreferrer");
      }
    },
  };


  const Search = {
    async run({ nextPage = false } = {}) {
      if (State.view === "favorites") State.view = "search";

      const q = (DOM.q?.value || "").trim();

      if (!q) {
        State.query = "";
        State.page = 1;
        State.totalResults = 0;
        State.rawResults = [];
        State.error = null;
        State.loading = false;
        State.enriching = false;

        UI.renderStateBox("empty", "Введите название фильма для поиска. OMDb не поддерживает пустой поиск по фильтрам.");
        if (DOM.movies) DOM.movies.innerHTML = "";
        if (DOM.moreBox) DOM.moreBox.style.display = "none";
        if (DOM.foundLine) DOM.foundLine.textContent = "Введите название фильма…";
        UI.render();
        return;
      }

      State.query = q;
      State.error = null;
      State.loading = true;

      const targetPage = nextPage ? State.page + 1 : 1;

      const yFromVal = DOM.yearFrom?.value ? parseInt(DOM.yearFrom.value, 10) : null;
      const yToVal = DOM.yearTo?.value ? parseInt(DOM.yearTo.value, 10) : null;
      const exactYear = (yFromVal && yToVal && yFromVal === yToVal) ? yFromVal : undefined;

      UI.render();

      try {
        const data = await Api.omdb({ s: q, type: "movie", page: targetPage, y: exactYear });
        const items = Array.isArray(data.Search) ? data.Search : [];

        State.totalResults = parseInt(data.totalResults || "0", 10) || 0;
        State.page = targetPage;

        UI.renderStateBox("loading", "Загружаем карточки…");
        UI.renderSkeletons(items.length || 6);

        State.enriching = true;
        UI.render();

        const enriched = await EnrichCache.enrich(items);
        State.rawResults = nextPage ? State.rawResults.concat(enriched) : enriched;
      } catch (e) {
        State.rawResults = [];
        State.totalResults = 0;
        State.page = 1;

        const msg = String(e?.message || "");
        if (/too many results/i.test(msg)) {
          State.error = null;
          UI.renderStateBox("empty", "Слишком много результатов. Уточните запрос (например: “Avatar 2009” или “Inception”).");
        } else if (/movie not found/i.test(msg)) {
          State.error = null;
          UI.renderStateBox("empty", "Фильмы не найдены, попробуйте изменить запрос.");
        } else {
          State.error = "Произошла ошибка при загрузке данных: " + msg;
        }
      } finally {
        State.loading = false;
        State.enriching = false;
        UI.render();
      }
    },

    async lucky() {
      try {
        if (State.view === "favorites") {
          const favs = Array.from(State.favorites.values());
          if (!favs.length) return alert("Избранное пустое 🙂");
          const pick = favs[Math.floor(Math.random() * favs.length)];
          await Modal.show(pick.imdbID);
          return;
        }

        if (State.rawResults.length) {
          const pick = State.rawResults[Math.floor(Math.random() * State.rawResults.length)];
          await Modal.show(pick.imdbID);
          return;
        }

        const q = (DOM.q?.value || "").trim();
        const query = q || Utils.getRandomLuckyQuery();

        UI.renderStateBox("loading", "Подбираем фильм…");
        UI.renderSkeletons(6);

        const data = await Api.omdb({ s: query, type: "movie", page: 1 });
        const items = Array.isArray(data.Search) ? data.Search : [];

        if (!items.length) {
          UI.renderStateBox("empty", "Не удалось подобрать фильм. Попробуйте ещё раз 🙂");
          return;
        }

        const pick = items[Math.floor(Math.random() * items.length)];
        await Modal.show(pick.imdbID);
        UI.renderStateBox(null);
      } catch (e) {
        console.error("Lucky error:", e);
        UI.renderStateBox("empty", "Ошибка при подборе фильма");
      }
    },
  };


  const Events = {
    bind() {
      DOM.btnSearch?.addEventListener("click", () => Search.run({ nextPage: false }));
      DOM.q?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") Search.run({ nextPage: false });
      });

      DOM.btnLucky?.addEventListener("click", () => Search.lucky());
      DOM.btnMore?.addEventListener("click", () => Search.run({ nextPage: true }));

      DOM.favLink?.addEventListener("click", (e) => {
        e.preventDefault();
        State.view = State.view === "favorites" ? "search" : "favorites";
        if (State.view === "favorites") State.enriching = false;
        UI.render();
      });

      DOM.themeToggle?.addEventListener("change", () => Storage.setTheme(DOM.themeToggle.checked));

      DOM.sort?.addEventListener("change", () => {
        State.sort = DOM.sort.value;
        UI.render();
      });

      DOM.btnResetFilters?.addEventListener("click", () => {
        document.querySelectorAll(".genreCb").forEach((cb) => (cb.checked = false));
        if (DOM.yearFrom) DOM.yearFrom.value = "";
        if (DOM.yearTo) DOM.yearTo.value = "";
        if (DOM.ratingFrom) DOM.ratingFrom.value = "";
        if (DOM.ratingTo) DOM.ratingTo.value = "";
        UI.render();
      });

      document.querySelectorAll(".genreCb").forEach((cb) => cb.addEventListener("change", UI.render));
      [DOM.yearFrom, DOM.yearTo, DOM.ratingFrom, DOM.ratingTo].forEach((el) =>
        el?.addEventListener("input", Utils.debounce(UI.render, 120))
      );

      document.addEventListener("click", (e) => {
        const favBtn = e.target.closest("[data-fav]");
        if (favBtn?.dataset?.fav) {
          const id = favBtn.dataset.fav;
          const m = State.rawResults.find((x) => x.imdbID === id) || State.favorites.get(id);
          if (m) Favorites.toggle(m);
          return;
        }

        const detailsBtn = e.target.closest("[data-details]");
        if (detailsBtn?.dataset?.details) Modal.show(detailsBtn.dataset.details);
      });

      DOM.btnCloseModal?.addEventListener("click", Modal.close);
      DOM.modalOverlay?.addEventListener("click", (e) => {
        if (e.target === DOM.modalOverlay) Modal.close();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && State.modal.open) Modal.close();
      });
    },
  };


  function init() {
    EnrichCache.load();
    Storage.loadFavorites();
    Storage.loadTheme();

    if (DOM.foundLine) DOM.foundLine.textContent = "Введите название фильма…";
    if (DOM.moreBox) DOM.moreBox.style.display = "none";
    UI.renderStateBox("empty", "Введите название фильма для поиска.");
    UI.render();

    Events.bind();
  }

  init();
})();
