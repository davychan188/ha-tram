/* Field Tree Schedule Lite — UI */
(function () {
  "use strict";
  const Lib = window.TreeFieldLib;
  const PAGE_SIZE = Lib.PAGE_SIZE || 30;
  const PAGE_SIZES = Lib.PAGE_SIZES || [30, 50, 100];

  function normalizePageSize(v) {
    const n = parseInt(v, 10);
    return PAGE_SIZES.indexOf(n) >= 0 ? n : PAGE_SIZE;
  }

  function isForm2Row(row) {
    if (!row) return false;
    // Highlight only when Remedial Action itself is Form 2 (not Others text mentioning Form 2).
    return /form\s*2/i.test(String(row.remedial || ""));
  }
  const STORE_KEY = "ha-tram-v1";
  const UNDO_MAX = 50;

  const MEASURE_KEYS = { height: "H（m）", spread: "S（m）", aggDbh: "Aggregated DBH（mm）" };
  const EDIT_ORDER = ["species", "height", "spread", "aggDbh", "cavity", "triage", "planting", "healthForm", "remarks"];
  const DEFECTS = window.HA_TRAM_DEFECTS || [];
  const DEFECT_SHORTCUTS = window.HA_TRAM_DEFECT_SHORTCUTS || [];

  const state = {
    job: "",
    meta: {},
    rows: [],
    originals: {},
    page: 0,
    pageSize: PAGE_SIZE,
    filter: "all",
    query: "",
    activeId: "",
    lockCompleted: true,
    revision: 0,
    undo: [],
    redo: [],
    editor: null,
    pendingFile: null,
    pendingUnlock: null,
    syncingFromStorage: false
  };

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function snapshotData() {
    return JSON.parse(JSON.stringify({
      job: state.job,
      meta: state.meta,
      rows: state.rows,
      originals: state.originals,
      lockCompleted: state.lockCompleted,
      activeId: state.activeId,
      page: state.page,
      pageSize: state.pageSize,
      filter: state.filter,
      query: state.query,
      revision: state.revision || 0
    }));
  }

  function applySnapshot(data) {
    state.job = data.job || "";
    state.meta = data.meta || {};
    state.rows = data.rows || [];
    state.originals = data.originals || {};
    state.lockCompleted = data.lockCompleted !== false;
    state.activeId = data.activeId || "";
    state.page = data.page || 0;
    state.pageSize = normalizePageSize(data.pageSize);
    state.filter = data.filter || "all";
    state.query = data.query || "";
    state.revision = Number(data.revision) || 0;
  }

  function readStored() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.rows)) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  function nextRevision() {
    const stored = readStored();
    const a = Number(state.revision) || 0;
    const b = stored ? (Number(stored.revision) || 0) : 0;
    return Math.max(a, b) + 1;
  }

  function migrateOriginals(originals) {
    Object.keys(originals || {}).forEach((id) => {
      const o = originals[id];
      if (o && o.cavity == null) o.cavity = "";
      if (o && !Array.isArray(o.remarksDefects)) {
        const parsed = Lib.parseRemarks(o.remarks || "");
        o.remarksDefects = parsed.defects;
        o.remarksNote = o.remarksNote || parsed.note;
      }
    });
  }

  function hydrateFromData(data, opts) {
    opts = opts || {};
    if (!data || !Array.isArray(data.rows)) return false;
    state.syncingFromStorage = true;
    try {
      applySnapshot(data);
      migrateRows(state.rows);
      migrateOriginals(state.originals);
      if ($("job")) $("job").value = state.job;
      if ($("lockCompletedChk")) $("lockCompletedChk").checked = !!state.lockCompleted;
      if ($("q") && document.activeElement !== $("q")) $("q").value = state.query || "";
      hideEditors();
      render();
      if (opts.toastMsg) toast(opts.toastMsg);
      return true;
    } finally {
      state.syncingFromStorage = false;
    }
  }

  function syncFromStorage(reason) {
    const stored = readStored();
    if (!stored) {
      // Storage empty/missing: if this page still shows rows, another tab may have cleared.
      // Only blank the UI when we know storage was intentionally emptied (revision present as 0 rows).
      return false;
    }
    const storedRev = Number(stored.revision) || 0;
    const myRev = Number(state.revision) || 0;
    const storedRows = stored.rows.length;
    const myRows = state.rows.length;
    const mustTake =
      storedRev > myRev ||
      (storedRows > 0 && myRows === 0) ||
      (storedRows === 0 && myRows > 0 && storedRev >= myRev) ||
      reason === "pageshow-persisted";
    if (!mustTake && storedRev === myRev && storedRows === myRows) {
      // Same revision: still refresh UI from storage after bfcache so screen matches disk.
      if (reason === "pageshow") {
        return hydrateFromData(stored, {});
      }
      return false;
    }
    if (!mustTake && reason !== "pageshow" && reason !== "pageshow-persisted" && reason !== "storage") {
      return false;
    }
    const msg =
      reason === "storage" ? "另一個分頁更新咗資料，已同步" :
      (storedRows > 0 && myRows === 0) ? "已還原已儲存嘅資料" :
      (storedRows === 0 && myRows > 0) ? "已同步：資料已喺其他地方清除" :
      "";
    return hydrateFromData(stored, { toastMsg: msg });
  }

  function save(opts) {
    opts = opts || {};
    const force = !!opts.force;
    if (state.syncingFromStorage) {
      syncUndoButtons();
      return false;
    }
    try {
      if (!force) {
        const stored = readStored();
        if (stored) {
          const storedRev = Number(stored.revision) || 0;
          const myRev = Number(state.revision) || 0;
          if (storedRev > myRev) {
            hydrateFromData(stored, { toastMsg: "已載入較新嘅儲存資料，冇覆寫" });
            syncUndoButtons();
            return false;
          }
          if (state.rows.length === 0 && stored.rows.length > 0) {
            hydrateFromData(stored, { toastMsg: "已還原已儲存嘅資料，冇覆寫" });
            syncUndoButtons();
            return false;
          }
        }
      }
      const payload = snapshotData();
      payload.query = state.query;
      payload.savedAt = new Date().toISOString();
      payload.revision = nextRevision();
      localStorage.setItem(STORE_KEY, JSON.stringify(payload));
      state.revision = payload.revision;
      syncUndoButtons();
      return true;
    } catch (e) {
      const name = e && e.name ? e.name : "";
      const detail = name === "QuotaExceededError"
        ? "儲存空間已滿，請匯出改動後再清除部分網站資料。"
        : ("瀏覽器拒絕儲存（" + (name || "錯誤") + "）。請檢查是否私人模式或已封鎖網站資料。");
      toast("無法儲存資料：" + detail);
      console.error("HA TRAM save failed", e);
      syncUndoButtons();
      return false;
    }
  }

  function loadStore() {
    try {
      const data = readStored();
      if (!data) return false;
      applySnapshot(data);
      migrateRows(state.rows);
      migrateOriginals(state.originals);
      if ($("job")) $("job").value = state.job;
      if ($("lockCompletedChk")) $("lockCompletedChk").checked = !!state.lockCompleted;
      if ($("q")) $("q").value = state.query || "";
      return data.rows.length > 0;
    } catch (e) {
      return false;
    }
  }

  function persistOpenEditor() {
    if (!state.editor) return;
    try {
      settleEditor();
    } catch (e) {
      console.error("HA TRAM settle on hide failed", e);
    }
  }

  function migrateRows(rows) {
    (rows || []).forEach((r) => {
      if (r.cavity == null) r.cavity = "";
      else r.cavity = Lib.normalizeCavity(r.cavity);
      if (!Array.isArray(r.remarksDefects)) {
        const parsed = Lib.parseRemarks(r.remarks || "");
        r.remarksDefects = parsed.defects;
        if (r.remarksNote == null) r.remarksNote = parsed.note;
      }
      if (r.remarksNote == null) r.remarksNote = "";
      r.remarks = Lib.formatRemarks(r.remarksDefects, r.remarksNote);
    });
  }

  function pushUndo() {
    state.undo.push(snapshotData());
    if (state.undo.length > UNDO_MAX) state.undo.shift();
    state.redo = [];
    syncUndoButtons();
  }

  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshotData());
    applySnapshot(state.undo.pop());
    $("job").value = state.job;
    $("lockCompletedChk").checked = !!state.lockCompleted;
    hideEditors();
    save({ force: true });
    render();
    toast("已還原上一步");
  }

  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshotData());
    applySnapshot(state.redo.pop());
    $("job").value = state.job;
    $("lockCompletedChk").checked = !!state.lockCompleted;
    hideEditors();
    save({ force: true });
    render();
    toast("已重做");
  }

  function syncUndoButtons() {
    $("btnUndo").disabled = !state.undo.length;
    $("btnRedo").disabled = !state.redo.length;
  }

  function rowById(id) {
    return state.rows.find((r) => r.id === id);
  }

  function originalOf(row) {
    return row ? state.originals[row.id] : null;
  }

  function isChanged(row) {
    return Lib.isRowChanged(row, originalOf(row));
  }

  function fieldIsChanged(row, key) {
    return Lib.changedFields(row, originalOf(row)).some((f) => f.key === key);
  }

  function rowMatchesQuery(row, q) {
    if (!q) return true;
    const remedialText = Lib.formatRemedial(row.remedial, row.remOthers);
    const blob = [
      row.treeNo, row.species,
      Lib.abbreviatePlanting(row.planting), row.planting,
      row.triage, row.cavity, Lib.formatCavity(row.cavity),
      Lib.formatHealthForm(row.health, row.form),
      Lib.formatRemarksRow(row), row.notInspected,
      row.remedial, row.remOthers, remedialText,
      /form\s*2/i.test([row.remedial, row.remOthers, remedialText].join(" ")) ? "form2 form 2" : "",
      row.form2Attached
    ].map((v) => (v == null ? "" : String(v))).join(" ").toLowerCase();
    if (blob.indexOf(q) >= 0) return true;
    // Space-insensitive match so "form 2" and "form2" both hit.
    const qCompact = q.replace(/\s+/g, "");
    if (!qCompact) return true;
    return blob.replace(/\s+/g, "").indexOf(qCompact) >= 0;
  }

  function filteredIndexes() {
    const q = state.query.trim().toLowerCase();
    const out = [];
    state.rows.forEach((row, i) => {
      if (state.filter === "done" && !row.done) return;
      if (state.filter === "undone" && row.done) return;
      if (state.filter === "changed" && !isChanged(row)) return;
      if (!rowMatchesQuery(row, q)) return;
      out.push(i);
    });
    return out;
  }

  function pageIndexes() {
    const all = filteredIndexes();
    const size = normalizePageSize(state.pageSize);
    const pages = Math.max(1, Math.ceil(all.length / size) || 1);
    if (state.page >= pages) state.page = pages - 1;
    if (state.page < 0) state.page = 0;
    const start = state.page * size;
    return { all, slice: all.slice(start, start + size), pages };
  }

  function updateCount() {
    const total = state.rows.length;
    const changed = Lib.changedRows(state.rows, state.originals).length;
    const done = state.rows.filter((r) => r.done).length;
    if (!total) {
      $("count").textContent = "未匯入";
    } else {
      $("count").textContent = "共 " + total + " 棵 · 已完成 " + done + " · 有改動 " + changed;
    }
    const bits = [];
    if (state.meta.estate) bits.push(state.meta.estate);
    if (state.meta.contract) bits.push(state.meta.contract);
    if (state.meta.inspectionDate) bits.push(state.meta.inspectionDate);
    $("metaBits").textContent = bits.join(" · ");
  }

  function hideEditors() {
    $("numpad").classList.remove("open");
    $("editorBar").classList.remove("open");
    state.editor = null;
  }

  function rejectLocked(row) {
    if (!row) return true;
    if (state.lockCompleted && row.done) {
      state.pendingUnlock = row.id;
      const dlg = $("unlockDlg");
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
      return true;
    }
    return false;
  }

  function setActive(id) {
    state.activeId = id;
  }

  function toggleDone(row) {
    if (!row) return;
    if (state.lockCompleted && row.done) {
      state.pendingUnlock = row.id;
      const dlg = $("unlockDlg");
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
      return;
    }
    pushUndo();
    row.done = !row.done;
    setActive(row.id);
    save();
    render();
    toast(row.done ? row.treeNo + " 已完成" : row.treeNo + " 已取消完成");
  }

  function applyEdit(row, mutator) {
    if (!row || rejectLocked(row)) return false;
    pushUndo();
    mutator(row);
    setActive(row.id);
    save();
    render();
    return true;
  }

  function cellClass(row, keys, extra) {
    const changed = [].concat(keys).some((k) => {
      if (k === "healthForm") return fieldIsChanged(row, "health") || fieldIsChanged(row, "form");
      return fieldIsChanged(row, k);
    });
    return (extra || "") + (changed ? " changed" : "");
  }

  function render() {
    const tbody = $("tbody");
    const hint = $("dropHint");
    const wrap = $("wrap");
    const info = pageIndexes();
    $("pageLabel").textContent = "第 " + (info.pages ? state.page + 1 : 1) + " / " + info.pages + " 頁";
    $("btnPrev").disabled = state.page <= 0;
    $("btnNext").disabled = state.page >= info.pages - 1;
    document.querySelectorAll("#pageSize button[data-size]").forEach((btn) => {
      btn.classList.toggle("on", normalizePageSize(btn.getAttribute("data-size")) === normalizePageSize(state.pageSize));
    });
    document.querySelectorAll("#viewFilter button[data-filter]").forEach((btn) => {
      btn.classList.toggle("on", btn.getAttribute("data-filter") === state.filter);
    });
    $("btnMarkDone").classList.toggle("on", !!(state.activeId && rowById(state.activeId) && rowById(state.activeId).done));

    updateCount();

    if (!state.rows.length) {
      hint.hidden = false;
      wrap.hidden = true;
      tbody.replaceChildren();
      return;
    }
    hint.hidden = true;
    wrap.hidden = false;

    const frag = document.createDocumentFragment();
    const q = state.query.trim().toLowerCase();
    info.slice.forEach((idx) => {
      const row = state.rows[idx];
      const tr = document.createElement("tr");
      if (row.done) tr.classList.add("done");
      if (row.id === state.activeId) tr.classList.add("active");
      if (row.notInspected && /removed/i.test(row.notInspected)) tr.classList.add("removed");
      if (isForm2Row(row)) tr.classList.add("form2-row");
      if (q && rowMatchesQuery(row, q)) tr.classList.add("search-hit");
      tr.dataset.id = row.id;

      tr.appendChild(numCell(row, idx + 1));
      tr.appendChild(treeCell(row));
      tr.appendChild(textCell(row, "sp", "species", row.species || "—", "species"));
      tr.appendChild(textCell(row, "h", "height", Lib.formatNumber(row.height) || "—", "height"));
      tr.appendChild(textCell(row, "s", "spread", Lib.formatNumber(row.spread) || "—", "spread"));
      tr.appendChild(textCell(row, "dbh", "aggDbh", Lib.formatNumber(row.aggDbh) || "—", "aggDbh"));
      tr.appendChild(cavityCell(row));
      tr.appendChild(triageCell(row));
      tr.appendChild(plantingCell(row));
      tr.appendChild(healthFormCell(row));
      tr.appendChild(remarksCell(row));
      frag.appendChild(tr);
    });
    tbody.replaceChildren(frag);
  }

  function numCell(row, n) {
    const td = document.createElement("td");
    td.className = "num" + (row.done ? " done" : "");
    td.title = row.done ? "已完成（再撳可取消／解鎖）" : "撳此標記完成";
    const mark = row.done ? '<span class="done-mark">✓</span>' : '<span class="done-mark">完成</span>';
    td.innerHTML = '<div class="cell"><span>' + n + "</span>" + mark + "</div>";
    td.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setActive(row.id);
      toggleDone(row);
    });
    return td;
  }

  function treeCell(row) {
    const td = document.createElement("td");
    td.className = cellClass(row, "treeNo", "tree");
    let html = '<div class="cell"><span class="v">' + escapeHtml(row.treeNo) + "</span>";
    if (row.notInspected) html += '<span class="badge-ni">' + escapeHtml(row.notInspected) + "</span>";
    html += "</div>";
    td.innerHTML = html;
    td.addEventListener("click", () => { setActive(row.id); save(); render(); });
    return td;
  }

  function textCell(row, cls, key, text, editKey) {
    const td = document.createElement("td");
    td.className = cellClass(row, key, cls);
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(text) + "</span></div>";
    td.addEventListener("click", () => openEditor(row, editKey));
    return td;
  }

  function triageCell(row) {
    const td = document.createElement("td");
    const t = Lib.normalizeTriage(row.triage);
    td.className = cellClass(row, "triage", "tri" + (t ? " t-" + t : ""));
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(t || "—") + "</span></div>";
    td.addEventListener("click", () => openEditor(row, "triage"));
    return td;
  }

  function plantingCell(row) {
    const td = document.createElement("td");
    const abbr = Lib.abbreviatePlanting(row.planting);
    const full = Lib.expandPlanting(row.planting) || row.planting || "";
    td.className = cellClass(row, "planting", "pl");
    td.title = full;
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(abbr || "—") + "</span></div>";
    td.addEventListener("click", () => openEditor(row, "planting"));
    return td;
  }

  function healthFormCell(row) {
    const td = document.createElement("td");
    td.className = cellClass(row, "healthForm", "hf");
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(Lib.formatHealthForm(row.health, row.form) || "—") + "</span></div>";
    td.addEventListener("click", () => openEditor(row, "healthForm"));
    return td;
  }

  function cavityCell(row) {
    const td = document.createElement("td");
    td.className = cellClass(row, "cavity", "cav");
    td.title = Lib.normalizeCavity(row.cavity) || "Cavity";
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(Lib.formatCavity(row.cavity) || "—") + "</span></div>";
    td.addEventListener("click", () => openEditor(row, "cavity"));
    return td;
  }

  function remarksCell(row) {
    const td = document.createElement("td");
    td.className = cellClass(row, "remarks", "rmk");
    const text = Lib.formatRemarksRow(row);
    td.title = text;
    td.innerHTML = '<div class="cell"><span class="v">' + escapeHtml(text || "—") + "</span></div>";
    td.addEventListener("click", () => openEditor(row, "remarks"));
    return td;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function openEditor(row, key) {
    if (state.editor && (state.editor.id !== row.id || state.editor.key !== key)) {
      settleEditor();
    }
    setActive(row.id);
    if (rejectLocked(row)) { render(); return; }
    if (MEASURE_KEYS[key]) {
      openNumpad(row, key);
      return;
    }
    openBar(row, key);
    render();
  }

  function openNumpad(row, key) {
    hideEditors();
    const original = Lib.formatNumber(row[key]);
    state.editor = { id: row.id, key: key, original: original, value: "", replacing: true };
    const grid = $("numpadGrid");
    grid.replaceChildren();
    ["1","2","3","4","5","6","7","8","9",".","0","⌫"].forEach((k) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = k;
      if (k === "⌫") b.className = "fn";
      b.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        numpadPress(k);
      });
      grid.appendChild(b);
    });
    $("numpad").classList.add("open");
    liveMeasure(state.editor);
    render();
  }

  function numpadPress(key) {
    const ed = state.editor;
    if (!ed) return;
    if (ed.replacing) {
      ed.replacing = false;
      ed.value = "";
    }
    let v = String(ed.value || "");
    if (key === "⌫") v = v.slice(0, -1);
    else if (key === ".") { if (v.indexOf(".") < 0) v += "."; }
    else v += key;
    ed.value = v;
    liveMeasure(ed);
  }

  function liveMeasure(ed) {
    const row = rowById(ed.id);
    if (!row) return;
    const orig = ed.original == null ? "" : String(ed.original);
    let text = (row.treeNo || "") + " · " + MEASURE_KEYS[ed.key];
    if (ed.replacing || ed.value === "") text += "　原本 " + (orig || "（空）") + "　← 輸入新數字取代";
    else if (orig && orig !== String(ed.value)) text += "　" + orig + " → " + ed.value;
    else text += "　" + ed.value;
    $("numpadLabel").textContent = text;
  }

  function measureCommitValue(ed) {
    const typed = String(ed.value || "").trim();
    if (typed === "") return ed.original === "" ? "" : Lib.parseNumber(ed.original);
    return Lib.parseNumber(typed);
  }

  function quietCommitMeasure() {
    const ed = state.editor;
    if (!ed || !MEASURE_KEYS[ed.key]) return;
    const row = rowById(ed.id);
    if (!row) return;
    const nextVal = measureCommitValue(ed);
    if (String(Lib.formatNumber(row[ed.key])) !== String(Lib.formatNumber(nextVal))) {
      applyEdit(row, (r) => { r[ed.key] = nextVal; });
    } else {
      setActive(row.id);
    }
  }

  function commitMeasure(moveNext) {
    const ed = state.editor;
    if (!ed) return;
    const row = rowById(ed.id);
    if (!row) { hideEditors(); return; }
    const nextVal = measureCommitValue(ed);
    if (String(Lib.formatNumber(row[ed.key])) !== String(Lib.formatNumber(nextVal))) {
      applyEdit(row, (r) => { r[ed.key] = nextVal; });
    } else {
      setActive(row.id); render();
    }
    const key = ed.key;
    if (moveNext) openNext(row, key);
    else hideEditors();
  }

  function settleEditor() {
    const ed = state.editor;
    if (!ed) return;
    if (MEASURE_KEYS[ed.key]) quietCommitMeasure();
    else quietCommitBar();
    hideEditors();
  }

  function openBar(row, key) {
    $("numpad").classList.remove("open");
    state.editor = { id: row.id, key: key };
    const label = $("editorLabel");
    const input = $("editorInput");
    const chips = $("editorChips");
    const extra = $("editorExtra");
    chips.replaceChildren();
    extra.replaceChildren();
    input.style.display = "";
    input.value = "";
    const search = $("editorSearch");
    if (search) { search.hidden = true; search.value = ""; }

    if (key === "species") {
      label.textContent = (row.treeNo || "") + " · 品種（中文）";
      input.placeholder = "輸入或手寫中文名";
      input.value = row.species || "";
      input.lang = "zh-HK";
    } else if (key === "triage") {
      label.textContent = (row.treeNo || "") + " · Triage Colour";
      input.style.display = "none";
      [["", "（空白）", ""], ["Yellow", "Yellow 淺黃", "yellow"], ["Orange", "Orange 淺橙", "orange"], ["Red", "Red", "red"]].forEach((item) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip " + item[2] + (Lib.normalizeTriage(row.triage) === item[0] ? " on" : "");
        b.textContent = item[1];
        b.addEventListener("click", () => {
          applyEdit(row, (r) => { r.triage = item[0]; });
          state.editor = { id: row.id, key: key };
          openBar(rowById(row.id), key);
        });
        chips.appendChild(b);
      });
    } else if (key === "planting") {
      label.textContent = (row.treeNo || "") + " · Planting location（簡寫）";
      input.placeholder = "簡寫或全寫，例如 RP / RAISED PLANTER";
      input.value = Lib.abbreviatePlanting(row.planting) || row.planting || "";
      Lib.plantingOptions().forEach((opt) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip" + (Lib.abbreviatePlanting(row.planting) === opt.abbr ? " on" : "");
        b.innerHTML = escapeHtml(opt.abbr) + '<span class="chip-sub">' + escapeHtml(opt.full) + "</span>";
        b.addEventListener("click", () => {
          applyEdit(row, (r) => { r.planting = opt.full; });
          state.editor = { id: row.id, key: key };
          openBar(rowById(row.id), key);
        });
        chips.appendChild(b);
      });
      const clr = document.createElement("button");
      clr.type = "button";
      clr.className = "chip danger-lite";
      clr.textContent = "清空";
      clr.addEventListener("click", () => {
        applyEdit(row, (r) => { r.planting = ""; });
        state.editor = { id: row.id, key: key };
        openBar(rowById(row.id), key);
      });
      chips.appendChild(clr);
    } else if (key === "cavity") {
      label.textContent = (row.treeNo || "") + " · Cavity";
      input.style.display = "none";
      [["YES", "Y ／ YES"], ["NO", "N ／ NO"], ["", "（空白）"]].forEach((item) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip" + (Lib.normalizeCavity(row.cavity) === item[0] ? " on" : "");
        b.textContent = item[1];
        b.addEventListener("click", () => {
          applyEdit(row, (r) => { r.cavity = item[0]; });
          state.editor = { id: row.id, key: key };
          openBar(rowById(row.id), key);
        });
        chips.appendChild(b);
      });
    } else if (key === "remarks") {
      fillRemarksEditor(row, label, input, search, chips, extra);
    } else if (key === "healthForm") {
      label.textContent = (row.treeNo || "") + " · Health / Form";
      input.style.display = "none";
      extra.appendChild(buildConditionPad(row));
    }
    $("editorBar").classList.add("open");
    if (input.style.display !== "none") {
      setTimeout(() => { input.focus(); input.select(); }, 30);
    }
  }


  function fillRemarksEditor(row, label, input, search, chips, extra) {
    const prev = state.editor;
    const keepDraft = prev && prev.key === "remarks" && prev.id === row.id && Array.isArray(prev.defects);
    const current = keepDraft ? prev.defects.slice() : Lib.remarksList(row).slice();
    const note = keepDraft && prev.note != null ? prev.note : Lib.remarksNoteOf(row);
    const filter = keepDraft ? (prev.filter || "") : "";
    state.editor = { id: row.id, key: "remarks", defects: current, note: note, filter: filter };
    label.textContent = (row.treeNo || "") + " · Remarks（可多選官方缺陷）";
    input.style.display = "none";
    if (search) {
      search.hidden = false;
      search.value = state.editor.filter || "";
      search.placeholder = "搜尋缺陷（官方名單）";
    }
    DEFECT_SHORTCUTS.forEach((name) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (current.indexOf(name) >= 0 ? " on" : "");
      b.textContent = name;
      b.addEventListener("click", () => toggleRemarkDefect(row.id, name));
      chips.appendChild(b);
    });
    const clr = document.createElement("button");
    clr.type = "button";
    clr.className = "chip danger-lite";
    clr.textContent = "清空已選";
    clr.addEventListener("click", () => {
      const ed = state.editor;
      if (!ed || ed.key !== "remarks") return;
      ed.defects = [];
      refreshRemarksEditor();
    });
    chips.appendChild(clr);

    const selected = document.createElement("div");
    selected.className = "selected-defects";
    selected.id = "selectedDefects";
    current.forEach((name) => {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = name;
      selected.appendChild(tag);
    });
    extra.appendChild(selected);

    const list = document.createElement("div");
    list.className = "defect-list";
    list.id = "defectList";
    extra.appendChild(list);
    renderDefectList();

    const noteBox = document.createElement("div");
    noteBox.className = "defect-note";
    noteBox.innerHTML = '<div class="lab">額外備註（可選）</div>';
    const noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.id = "remarksNoteInput";
    noteInput.lang = "zh-HK";
    noteInput.autocomplete = "off";
    noteInput.placeholder = "可加短註，或用手寫";
    noteInput.value = note;
    noteInput.addEventListener("input", () => {
      if (state.editor && state.editor.key === "remarks") state.editor.note = noteInput.value;
    });
    noteBox.appendChild(noteInput);
    extra.appendChild(noteBox);
  }

  function toggleRemarkDefect(rowId, name) {
    const ed = state.editor;
    if (!ed || ed.key !== "remarks" || ed.id !== rowId) return;
    const i = ed.defects.indexOf(name);
    if (i >= 0) ed.defects.splice(i, 1);
    else ed.defects.push(name);
    refreshRemarksEditor();
  }

  function renderDefectList() {
    const list = $("defectList");
    const ed = state.editor;
    if (!list || !ed || ed.key !== "remarks") return;
    const q = (ed.filter || "").trim().toLowerCase();
    const selected = new Set(ed.defects);
    list.replaceChildren();
    let shown = 0;
    DEFECTS.forEach((name) => {
      if (q && name.toLowerCase().indexOf(q) < 0) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = selected.has(name) ? "on" : "";
      b.textContent = (selected.has(name) ? "✓ " : "") + name;
      b.addEventListener("click", () => toggleRemarkDefect(ed.id, name));
      list.appendChild(b);
      shown++;
    });
    if (!shown) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding:10px;color:#5c6b62;font-size:13px;";
      empty.textContent = q ? "名單冇呢個名（只可用官方缺陷）" : "官方名單空白";
      list.appendChild(empty);
    }
  }

  function refreshRemarksEditor() {
    const ed = state.editor;
    const row = ed && rowById(ed.id);
    if (!row) return;
    const label = $("editorLabel");
    const input = $("editorInput");
    const search = $("editorSearch");
    const chips = $("editorChips");
    const extra = $("editorExtra");
    chips.replaceChildren();
    extra.replaceChildren();
    fillRemarksEditor(row, label, input, search, chips, extra);
  }

  function buildConditionPad(row) {
    const wrap = document.createElement("div");
    wrap.className = "condition-pad";
    [["health", "Health"], ["form", "Form"]].forEach((pair) => {
      const col = document.createElement("div");
      col.className = "condition-col";
      const lab = document.createElement("div");
      lab.className = "lab";
      lab.textContent = pair[1];
      col.appendChild(lab);
      const btns = document.createElement("div");
      btns.className = "btns";
      const cur = Lib.normalizeCondition(row[pair[0]]);
      Lib.CONDITION_ORDER.forEach((code) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip" + (cur === code ? " on" : "");
        b.textContent = code;
        b.title = Lib.CONDITION_LABEL[code] || code;
        b.addEventListener("click", () => {
          applyEdit(row, (r) => { r[pair[0]] = r[pair[0]] === code ? "" : code; });
          state.editor = { id: row.id, key: "healthForm" };
          openBar(rowById(row.id), "healthForm");
        });
        btns.appendChild(b);
      });
      col.appendChild(btns);
      wrap.appendChild(col);
    });
    return wrap;
  }

  function applyBarChanges(ed, row) {
    const input = $("editorInput");
    if (ed.key === "species" && input && input.style.display !== "none") {
      const next = Lib.extractChineseSpecies(input.value);
      if (next !== (row.species || "")) applyEdit(row, (r) => { r.species = next; });
      else setActive(row.id);
    } else if (ed.key === "planting" && input && input.style.display !== "none") {
      const typed = Lib.trim(input.value);
      const full = typed ? (Lib.expandPlanting(typed) || typed) : "";
      if ((full || "") !== (row.planting || "")) applyEdit(row, (r) => { r.planting = full; });
      else setActive(row.id);
    } else if (ed.key === "remarks") {
      const noteEl = $("remarksNoteInput");
      const defects = (ed.defects || []).slice();
      const note = Lib.trim(noteEl ? noteEl.value : ed.note);
      const next = Lib.formatRemarks(defects, note);
      if (next !== Lib.formatRemarksRow(row)) {
        applyEdit(row, (r) => {
          r.remarksDefects = defects;
          r.remarksNote = note;
          r.remarks = next;
        });
      } else setActive(row.id);
    } else {
      setActive(row.id);
    }
  }

  function quietCommitBar() {
    const ed = state.editor;
    if (!ed || MEASURE_KEYS[ed.key]) return;
    const row = rowById(ed.id);
    if (!row) return;
    applyBarChanges(ed, row);
  }

  function commitBar(moveNext) {
    const ed = state.editor;
    if (!ed) return;
    const row = rowById(ed.id);
    if (!row) { hideEditors(); return; }
    const key = ed.key;
    applyBarChanges(ed, row);
    render();
    if (moveNext) openNext(row, key);
    else hideEditors();
  }

  function openNext(row, key) {
    const info = pageIndexes();
    const pos = info.slice.findIndex((i) => state.rows[i].id === row.id);
    let nextKey = EDIT_ORDER[EDIT_ORDER.indexOf(key) + 1];
    let nextRow = row;
    if (!nextKey) {
      if (pos >= 0 && pos < info.slice.length - 1) {
        nextRow = state.rows[info.slice[pos + 1]];
        nextKey = EDIT_ORDER[0];
      } else {
        hideEditors();
        toast("已到本頁最後一項");
        return;
      }
    }
    openEditor(nextRow, nextKey);
  }

  function parseArrayBuffer(buf) {
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheetName = Lib.pickInventorySheet(wb);
    const ws = wb.Sheets[sheetName] || wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
    return Lib.parseInventoryAoa(aoa, { sheetName: sheetName || wb.SheetNames[0] });
  }

  function applyImport(parsed) {
    pushUndo();
    const originals = {};
    parsed.rows.forEach((r) => { originals[r.id] = Lib.snapshotOriginal(r); });
    state.meta = parsed.meta || {};
    state.rows = parsed.rows;
    state.originals = originals;
    state.page = 0;
    state.activeId = parsed.rows[0] ? parsed.rows[0].id : "";
    state.filter = "all";
    if (!Lib.trim(state.job)) {
      state.job = Lib.jobFromMeta(state.meta);
      $("job").value = state.job;
    }
    hideEditors();
    save({ force: true });
    render();
    toast("已匯入 " + parsed.rows.length + " 棵");
  }

  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseArrayBuffer(reader.result);
        if (!parsed.ok) {
          toast(parsed.error || "匯入失敗");
          return;
        }
        if (!parsed.rows.length) {
          toast("檔案冇找到樹木列");
          return;
        }
        if (state.rows.length) {
          state.pendingFile = parsed;
          $("importMsg").textContent = "檔案有 " + parsed.rows.length + " 棵（" + (parsed.meta.estate || parsed.meta.sheetName || "") + "）。取代而家嘅 " + state.rows.length + " 棵記錄？";
          const dlg = $("importDlg");
          if (typeof dlg.showModal === "function") dlg.showModal();
          else dlg.setAttribute("open", "");
          return;
        }
        applyImport(parsed);
      } catch (e) {
        console.error(e);
        toast("無法讀取 Excel：" + (e.message || e));
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function hkStamp(d) {
    const dt = d || new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false
    }).formatToParts(dt);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value;
    return get("year") + "-" + get("month") + "-" + get("day") + " " + get("hour") + ":" + get("minute") + " HKT";
  }

  function isAppleTouchDevice() {
    const ua = navigator.userAgent || "";
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  }

  function saveBlobWithAnchor(blob, filename) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    // iPad Safari / Excel may still be reading the blob after a couple of seconds.
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60000);
  }

  function downloadBlob(blob, filename) {
    const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const file = new File([blob], filename, { type: type });
    if (isAppleTouchDevice() && navigator.share && navigator.canShare) {
      try {
        if (navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: filename }).catch((err) => {
            if (err && err.name === "AbortError") return;
            saveBlobWithAnchor(blob, filename);
          });
          return "share";
        }
      } catch (e) {}
    }
    saveBlobWithAnchor(blob, filename);
    return "download";
  }

  function doExport() {
    if (!state.rows.length) { toast("未有資料可匯出"); return; }
    const changed = Lib.changedRows(state.rows, state.originals);
    if (!changed.length) {
      const dlg = $("exportEmptyDlg");
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
      return;
    }
    writeExport();
  }

  function writeExport() {
    const built = Lib.buildExportXlsxBytes(state.rows, state.originals, state.meta, { exportedAt: hkStamp() });
    const name = Lib.defaultExportFileName(state.job || Lib.jobFromMeta(state.meta), ".xlsx");
    const how = downloadBlob(new Blob([built.bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
    const base = built.model.changedCount ? "已匯出 " + built.model.changedCount + " 條有改動的列" : "已匯出空白改動表";
    toast(how === "share" ? base + "。請揀「儲存到檔案」，再用 Excel 或「檔案」打開" : base);
  }

  function wire() {
    $("btnPrev").addEventListener("click", () => { state.page--; save(); render(); });
    $("btnNext").addEventListener("click", () => { state.page++; save(); render(); });
    document.querySelectorAll("#pageSize button[data-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const size = normalizePageSize(btn.getAttribute("data-size"));
        if (size === state.pageSize) return;
        state.pageSize = size;
        state.page = 0;
        save();
        render();
      });
    });
    $("btnUndo").addEventListener("click", undo);
    $("btnRedo").addEventListener("click", redo);
    $("btnExport").addEventListener("click", doExport);
    $("btnImport").addEventListener("click", () => $("file").click());
    $("file").addEventListener("change", (ev) => {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = "";
      handleFile(f);
    });
    $("btnClear").addEventListener("click", () => {
      const dlg = $("clearDlg");
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
    });
    $("clearCancel").addEventListener("click", () => $("clearDlg").close());
    $("clearConfirm").addEventListener("click", () => {
      $("clearDlg").close();
      pushUndo();
      state.rows = [];
      state.originals = {};
      state.meta = {};
      state.activeId = "";
      state.page = 0;
      hideEditors();
      save({ force: true });
      render();
      toast("已清除");
    });
    $("lockCompletedChk").addEventListener("change", (ev) => {
      state.lockCompleted = ev.target.checked;
      save();
    });
    document.querySelectorAll("#viewFilter button[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.getAttribute("data-filter");
        state.page = 0;
        save();
        render();
      });
    });
    $("q").addEventListener("input", (ev) => {
      state.query = ev.target.value;
      state.page = 0;
      render();
    });
    $("job").addEventListener("input", (ev) => { state.job = ev.target.value; save(); });
    $("btnMarkDone").addEventListener("click", () => {
      const row = rowById(state.activeId) || (pageIndexes().slice[0] != null ? state.rows[pageIndexes().slice[0]] : null);
      if (!row) { toast("請先選一行"); return; }
      toggleDone(row);
    });

    $("numpadNext").addEventListener("click", () => commitMeasure(true));
    $("numpadDone").addEventListener("click", () => commitMeasure(false));
    $("editorNext").addEventListener("click", () => commitBar(true));
    $("editorDone").addEventListener("click", () => commitBar(false));
    $("editorInput").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commitBar(false); }
    });
    $("editorSearch").addEventListener("input", (ev) => {
      if (state.editor && state.editor.key === "remarks") {
        state.editor.filter = ev.target.value;
        renderDefectList();
      }
    });

    $("unlockCancel").addEventListener("click", () => { state.pendingUnlock = null; $("unlockDlg").close(); });
    $("unlockConfirm").addEventListener("click", () => {
      const id = state.pendingUnlock;
      $("unlockDlg").close();
      const row = rowById(id);
      state.pendingUnlock = null;
      if (!row) return;
      pushUndo();
      row.done = false;
      setActive(row.id);
      save();
      render();
      toast("已解鎖 " + row.treeNo);
    });
    $("importCancel").addEventListener("click", () => { state.pendingFile = null; $("importDlg").close(); });
    $("importReplace").addEventListener("click", () => {
      const parsed = state.pendingFile;
      state.pendingFile = null;
      $("importDlg").close();
      if (parsed) applyImport(parsed);
    });
    $("exportEmptyCancel").addEventListener("click", () => $("exportEmptyDlg").close());
    $("exportEmptyConfirm").addEventListener("click", () => { $("exportEmptyDlg").close(); writeExport(); });

    const hint = $("dropHint");
    const body = document.body;
    ["dragenter", "dragover"].forEach((evName) => {
      body.addEventListener(evName, (ev) => {
        ev.preventDefault();
        hint.classList.add("over");
      });
    });
    ["dragleave", "drop"].forEach((evName) => {
      body.addEventListener(evName, (ev) => {
        ev.preventDefault();
        hint.classList.remove("over");
      });
    });
    body.addEventListener("drop", (ev) => {
      ev.preventDefault();
      const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    window.addEventListener("pageshow", (ev) => {
      // Safari / iPad 右滑返回會用 bfcache 還原舊畫面；要以 localStorage 為準。
      syncFromStorage(ev.persisted ? "pageshow-persisted" : "pageshow");
    });
    window.addEventListener("storage", (ev) => {
      if (ev.key !== STORE_KEY) return;
      syncFromStorage("storage");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") persistOpenEditor();
    });
    window.addEventListener("pagehide", () => {
      persistOpenEditor();
    });

    if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  wire();
  if (loadStore()) {
    render();
    toast("已載入上次記錄");
  } else {
    render();
  }
})();
