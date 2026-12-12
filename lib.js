/* Field Tree Schedule Lite — pure parse / format / change-detect helpers.
   Works in the browser and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TreeFieldLib = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var PAGE_SIZE = 30;
  var PAGE_SIZES = [30, 50, 100];

  /* Light yellow / light orange — used for Triage Colour column in the UI and export. */
  var TRIAGE = {
    Yellow: { bg: "#FFF3B0", argb: "FFFFF3B0", label: "Yellow", labelZh: "淺黃" },
    Orange: { bg: "#FFD8A8", argb: "FFFFD8A8", label: "Orange", labelZh: "淺橙" },
    Red: { bg: "#FFCDD2", argb: "FFFFCDD2", label: "Red", labelZh: "淺紅" },
    Black: { bg: "#D0D0D0", argb: "FFD0D0D0", label: "Black", labelZh: "灰" }
  };

  /* Changed-cell highlight (distinct from light yellow triage). */
  var CHANGED = { bg: "#FFD27A", argb: "FFFFD27A", border: "#C45A00" };

  /* Complete / done row colors, matched to field-tree-schedule. */
  var DONE = { row: "#d8eadc", rowEven: "#cfe4d5", num: "#1b5e3b", active: "#e7f4eb" };

  /*
   * Planting location abbreviations.
   * The Form 1 Excel and the reference Tree Assessment Schedule app do not
   * themselves use short codes. These initials are taken from the official
   * full names already used in Tree Inventory Record (and in tree-inventory-check).
   * Longest match first.
   */
  var PLANTING_ABBREV = [
    { full: "KERB PLANTER (CONFINED)", abbr: "KP(C)" },
    { full: "KERB PLANTER", abbr: "KP" },
    { full: "RAISED PLANTER", abbr: "RP" },
    { full: "TREE PIT", abbr: "TP" },
    { full: "SLOPE", abbr: "SL" }
  ];

  var SKIP_ABBREV_WORDS = { OF: 1, AND: 1, THE: 1, OR: 1, A: 1, AN: 1 };

  var CONDITION_FROM = {
    G: "G", GOOD: "G",
    N: "N", NORMAL: "N",
    F: "F", FAIR: "F",
    P: "P", POOR: "P",
    VP: "VP", "VERY POOR": "VP", "V.POOR": "VP", "V POOR": "VP", VERYPOOR: "VP",
    D: "D", DEAD: "D"
  };
  var CONDITION_LABEL = {
    G: "GOOD",
    N: "NORMAL",
    F: "FAIR",
    P: "POOR",
    VP: "VERY POOR",
    D: "DEAD"
  };
  var CONDITION_ORDER = ["G", "N", "F", "P", "VP", "D"];

  var FIELD_DEFS = [
    { key: "treeNo", label: "Tree No", labelZh: "Tree No" },
    { key: "species", label: "Tree Species", labelZh: "品種（中文）" },
    { key: "height", label: "Height (m)", labelZh: "Height" },
    { key: "spread", label: "Crown Spread (m)", labelZh: "Spread" },
    { key: "aggDbh", label: "Aggregated DBH (mm)", labelZh: "Aggregated DBH" },
    { key: "cavity", label: "Cavity", labelZh: "Cavity" },
    { key: "triage", label: "Triage Colour", labelZh: "Triage" },
    { key: "planting", label: "Planting Location", labelZh: "Planting location" },
    { key: "health", label: "Health", labelZh: "Health" },
    { key: "form", label: "Tree Form", labelZh: "Form" },
    { key: "remarks", label: "Remarks", labelZh: "Remarks", virtual: true }
  ];

  var HEADER_ALIASES = {
    treeNo: ["tree no", "tree no.", "tree number", "tree_no"],
    species: ["tree species", "species", "species name"],
    height: ["height (m)", "height", "h", "h (m)", "overall height (m)"],
    spread: ["crown spread (m)", "crown spread", "spread (m)", "spread", "s", "s (m)"],
    aggDbh: ["aggregated dbh (mm)", "aggregated dbh", "agg. dbh", "agg dbh", "agg.dbh (mm)", "tree dbh (mm)"],
    triage: ["triage colour", "triage color", "triage"],
    remedial: ["remedial action"],
    remOthers: ["remedial action (others)", "remedial action others", "others"],
    planting: ["planting location", "planting location ", "planting locaiton"],
    health: ["health", "health condition", "health conditions"],
    form: ["tree form", "form", "form condition", "structural form"],
    status: ["tree status", "status"],
    overall: ["overall conditions", "overall condition"],
    notInspected: ["tree not inspected reason", "not inspected reason"],
    notInspectedOther: ["tree not inspected (other reason)", "tree not inspected other reason"],
    form2Attached: ["form2 attached", "form 2 attached"],
    locationEng: ["location (eng)", "location (english)"],
    locationChi: ["location (chi)", "location (chinese)"],
    sn: ["s/n", "sn", "serial no"],
    cavity: ["cavity"],
    remarks: ["remarks", "remark", "defects", "defect"]
  };

  function trim(v) {
    if (v == null) return "";
    return String(v).trim();
  }

  function normHeader(v) {
    return trim(v).toLowerCase().replace(/\s+/g, " ");
  }

  function isBlank(v) {
    return trim(v) === "";
  }

  function extractChineseSpecies(raw) {
    var s = trim(raw);
    if (!s) return "";
    var slash = s.lastIndexOf("/");
    if (slash >= 0) {
      var after = s.slice(slash + 1).trim();
      if (/[\u4e00-\u9fff]/.test(after)) return after;
    }
    var m = s.match(/[\u4e00-\u9fff][\u4e00-\u9fff0-9A-Za-z\s（）()\-·，、]*/);
    if (m) {
      var out = m[0].trim();
      var open = (out.match(/[（(]/g) || []).length;
      var close = (out.match(/[）)]/g) || []).length;
      if (open > close) {
        var rest = s.slice(s.indexOf(m[0]) + m[0].length);
        var closers = rest.match(/^[）)]+/);
        if (closers) out += closers[0];
      }
      return out;
    }
    return s;
  }

  function normalizePlantingKey(v) {
    return trim(v).toUpperCase().replace(/\s+/g, " ");
  }

  function fallbackPlantingAbbr(full) {
    var words = normalizePlantingKey(full).replace(/[()]/g, " ").split(/\s+/).filter(Boolean)
      .filter(function (w) { return !SKIP_ABBREV_WORDS[w]; });
    if (!words.length) return "";
    if (words.length === 1 && words[0].length <= 4) return words[0];
    return words.map(function (w) { return w.charAt(0); }).join("");
  }

  function abbreviatePlanting(raw) {
    var s = trim(raw);
    if (!s) return "";
    var key = normalizePlantingKey(s);
    var i, item;
    for (i = 0; i < PLANTING_ABBREV.length; i++) {
      item = PLANTING_ABBREV[i];
      if (key === item.full || key === item.abbr) return item.abbr;
    }
    for (i = 0; i < PLANTING_ABBREV.length; i++) {
      if (s === PLANTING_ABBREV[i].abbr) return PLANTING_ABBREV[i].abbr;
    }
    return fallbackPlantingAbbr(s);
  }

  function expandPlanting(raw) {
    var s = trim(raw);
    if (!s) return "";
    var key = normalizePlantingKey(s);
    var i, item;
    for (i = 0; i < PLANTING_ABBREV.length; i++) {
      item = PLANTING_ABBREV[i];
      if (key === item.full || key === item.abbr) return item.full;
    }
    return s;
  }

  function plantingOptions() {
    return PLANTING_ABBREV.slice();
  }

  function normalizeTriage(raw) {
    var s = trim(raw);
    if (!s) return "";
    var t = s.toLowerCase();
    if (t === "yellow" || t === "y" || t.indexOf("yellow") >= 0 || s === "黃" || s === "浅黄" || s === "淺黃") return "Yellow";
    if (t === "orange" || t === "o" || t.indexOf("orange") >= 0 || s === "橙" || s === "淺橙" || s === "浅橙") return "Orange";
    if (t === "red" || t.indexOf("red") >= 0 || s === "紅" || s === "红") return "Red";
    if (t === "black" || t.indexOf("black") >= 0 || s === "黑") return "Black";
    return s;
  }

  function triageBg(raw) {
    var t = normalizeTriage(raw);
    return (TRIAGE[t] && TRIAGE[t].bg) || "";
  }

  function triageArgb(raw) {
    var t = normalizeTriage(raw);
    return (TRIAGE[t] && TRIAGE[t].argb) || "";
  }

  function normalizeCondition(raw) {
    var s = trim(raw);
    if (!s) return "";
    var key = s.toUpperCase().replace(/\s+/g, " ");
    if (CONDITION_FROM[key]) return CONDITION_FROM[key];
    key = key.replace(/\./g, "");
    if (CONDITION_FROM[key]) return CONDITION_FROM[key];
    return s;
  }

  function conditionLabel(code) {
    var c = normalizeCondition(code);
    return CONDITION_LABEL[c] || trim(code);
  }

  function formatHealthForm(health, form) {
    var h = normalizeCondition(health);
    var f = normalizeCondition(form);
    if (!h && !f) return "";
    return (h || "–") + " / " + (f || "–");
  }

  function parseHealthForm(text) {
    var s = trim(text);
    if (!s) return { health: "", form: "" };
    var parts = s.split(/\s*\/\s*/);
    return {
      health: normalizeCondition(parts[0] || ""),
      form: normalizeCondition(parts[1] || "")
    };
  }

  function formatRemedial(rem, remOthers) {
    var r = trim(rem);
    var o = trim(remOthers);
    if (/^others$/i.test(r)) return o || r;
    if (r && o && !/^nil$/i.test(o)) return r + " — " + o;
    return r || o;
  }

  function splitRemedial(display) {
    var s = trim(display);
    if (!s) return { remedial: "", remOthers: "" };
    if (/^form\s*2/i.test(s)) return { remedial: "Form 2 Assessment", remOthers: "" };
    if (/^reinspection/i.test(s)) return { remedial: "Others", remOthers: s };
    var m = s.split(/\s+—\s+|\s+-\s+/);
    if (m.length >= 2) return { remedial: m[0], remOthers: m.slice(1).join(" — ") };
    return { remedial: s, remOthers: "" };
  }


  function normalizeCavity(raw) {
    var s = trim(raw).toUpperCase();
    if (!s) return "";
    if (s === "YES" || s === "Y" || s === "TRUE" || s === "1" || s === "有") return "YES";
    if (s === "NO" || s === "N" || s === "FALSE" || s === "0" || s === "無" || s === "没有" || s === "沒有") return "NO";
    return trim(raw);
  }

  function formatCavity(raw) {
    var c = normalizeCavity(raw);
    if (c === "YES") return "Y";
    if (c === "NO") return "N";
    return c;
  }

  function remarksList(row) {
    if (!row) return [];
    if (Array.isArray(row.remarksDefects)) {
      return row.remarksDefects.map(trim).filter(Boolean);
    }
    return parseRemarks(row.remarks || "").defects;
  }

  function remarksNoteOf(row) {
    if (!row) return "";
    if (row.remarksNote != null && String(row.remarksNote) !== "") return trim(row.remarksNote);
    return parseRemarks(row.remarks || "").note;
  }

  function formatRemarks(defects, note) {
    var list = (defects || []).map(trim).filter(Boolean);
    var n = trim(note);
    var s = list.join("; ");
    if (s && n) return s + " — " + n;
    return s || n;
  }

  function formatRemarksRow(row) {
    return formatRemarks(remarksList(row), remarksNoteOf(row));
  }

  function parseRemarks(text) {
    var s = trim(text);
    if (!s) return { defects: [], note: "" };
    var note = "";
    var dash = s.split(/\s+—\s+|\s+–\s+/);
    if (dash.length >= 2) {
      note = dash.slice(1).join(" — ").trim();
      s = dash[0].trim();
    }
    var defects = s ? s.split(/\s*;\s*|\s*\|\s*/).map(trim).filter(Boolean) : [];
    return { defects: defects, note: note };
  }

  function formatNumber(v) {
    if (v == null || v === "") return "";
    if (typeof v === "number") {
      if (!isFinite(v)) return "";
      if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
      return String(Number(v.toFixed(3))).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    }
    var s = trim(v);
    if (!s) return "";
    var n = Number(s);
    if (isFinite(n) && /^-?\d+(\.\d+)?$/.test(s)) return formatNumber(n);
    return s;
  }

  function parseNumber(v) {
    if (v == null || v === "") return "";
    if (typeof v === "number") return isFinite(v) ? v : "";
    var s = trim(v).replace(/,/g, "");
    if (!s) return "";
    var n = Number(s);
    return isFinite(n) ? n : s;
  }

  function numbersEqual(a, b) {
    var na = parseNumber(a);
    var nb = parseNumber(b);
    if (na === "" && nb === "") return true;
    if (typeof na === "number" && typeof nb === "number") return Math.abs(na - nb) < 1e-9;
    return String(formatNumber(a)) === String(formatNumber(b));
  }

  function textEqual(a, b) {
    return trim(a) === trim(b);
  }

  function comparableRow(row) {
    return {
      treeNo: trim(row.treeNo),
      species: trim(row.species),
      height: formatNumber(row.height),
      spread: formatNumber(row.spread),
      aggDbh: formatNumber(row.aggDbh),
      triage: normalizeTriage(row.triage),
      cavity: normalizeCavity(row.cavity),
      planting: normalizePlantingKey(expandPlanting(row.planting) || row.planting),
      health: normalizeCondition(row.health),
      form: normalizeCondition(row.form),
      remarks: formatRemarksRow(row)
    };
  }

  function changedFields(row, original) {
    if (!original) return [];
    var a = comparableRow(row);
    var b = comparableRow(original);
    var out = [];
    FIELD_DEFS.forEach(function (f) {
      var av = a[f.key];
      var bv = b[f.key];
      var same;
      if (f.key === "height" || f.key === "spread" || f.key === "aggDbh") same = numbersEqual(av, bv);
      else same = textEqual(av, bv);
      if (!same) {
        out.push({
          key: f.key,
          label: f.label,
          labelZh: f.labelZh,
          from: displayField(original, f.key),
          to: displayField(row, f.key)
        });
      }
    });
    return out;
  }

  function displayField(row, key) {
    if (key === "remarks") return formatRemarksRow(row);
    if (key === "cavity") return formatCavity(row.cavity);
    if (key === "height" || key === "spread" || key === "aggDbh") return formatNumber(row[key]);
    if (key === "health" || key === "form") return normalizeCondition(row[key]) || "";
    if (key === "triage") return normalizeTriage(row.triage) || "";
    if (key === "planting") return abbreviatePlanting(row.planting) || trim(row.planting);
    if (key === "species") return trim(row.species);
    return trim(row[key]);
  }

  function isRowChanged(row, original) {
    return changedFields(row, original).length > 0;
  }

  function findHeaderRow(aoa) {
    var r, c, row, map, hits, key, aliases, i, cell;
    for (r = 0; r < aoa.length && r < 30; r++) {
      row = aoa[r] || [];
      map = {};
      hits = 0;
      for (c = 0; c < row.length; c++) {
        cell = normHeader(row[c]);
        if (!cell) continue;
        for (key in HEADER_ALIASES) {
          if (!Object.prototype.hasOwnProperty.call(HEADER_ALIASES, key)) continue;
          if (map[key] != null) continue;
          aliases = HEADER_ALIASES[key];
          for (i = 0; i < aliases.length; i++) {
            if (cell === aliases[i]) {
              map[key] = c;
              hits++;
              break;
            }
          }
        }
      }
      if (map.treeNo != null && (map.species != null || map.aggDbh != null || map.triage != null)) {
        return { index: r, map: map, hits: hits };
      }
    }
    return null;
  }

  function cellAt(row, idx) {
    if (idx == null || !row) return "";
    return row[idx];
  }

  function parseMeta(aoa, headerIndex) {
    var meta = {
      title: "",
      inspectionDate: "",
      contract: "",
      estate: "",
      printDate: "",
      sheetName: ""
    };
    var limit = headerIndex == null ? Math.min(8, aoa.length) : headerIndex;
    var r, c, row, val, next, low;
    for (r = 0; r < limit; r++) {
      row = aoa[r] || [];
      for (c = 0; c < row.length; c++) {
        val = trim(row[c]);
        if (!val) continue;
        low = val.toLowerCase();
        if (/tree inventory record/i.test(val) && !meta.title) meta.title = val;
        if (/^print date/i.test(val)) {
          next = firstNonEmpty(row, c + 1);
          if (next) meta.printDate = stringifyMeta(next);
        }
        if (/^inspection date/i.test(val)) {
          next = firstNonEmpty(row, c + 1);
          if (next) meta.inspectionDate = stringifyMeta(next);
        }
        if (/contract no/i.test(val)) {
          next = firstNonEmpty(row, c + 1);
          if (next) meta.contract = stringifyMeta(next);
          var after = firstNonEmpty(row, c + 2);
          /* In the sample, F5 = contract, G5 = estate name */
          if (after && after !== next) meta.estate = stringifyMeta(after);
        }
        if (/^location\s*:?\s*$/i.test(val) && !meta.estate) {
          next = firstNonEmpty(row, c + 1);
          /* Location: cell itself is often empty; estate may appear later on the row. */
          if (next && !/contract no/i.test(String(next))) meta.estate = stringifyMeta(next);
        }
      }
    }
    return meta;
  }

  function firstNonEmpty(row, start) {
    var c, v;
    for (c = start; c < row.length; c++) {
      v = row[c];
      if (v != null && trim(v) !== "") return v;
    }
    return "";
  }

  function stringifyMeta(v) {
    if (v instanceof Date) {
      var y = v.getFullYear();
      var m = String(v.getMonth() + 1).padStart(2, "0");
      var d = String(v.getDate()).padStart(2, "0");
      return y + "-" + m + "-" + d;
    }
    return trim(v);
  }

  function emptyRow() {
    return {
      id: "",
      sn: "",
      treeNo: "",
      species: "",
      speciesRaw: "",
      height: "",
      spread: "",
      aggDbh: "",
      triage: "",
      cavity: "",
      remedial: "",
      remOthers: "",
      planting: "",
      health: "",
      form: "",
      remarksDefects: [],
      remarksNote: "",
      remarks: "",
      status: "",
      overall: "",
      notInspected: "",
      notInspectedOther: "",
      form2Attached: "",
      locationEng: "",
      locationChi: "",
      done: false
    };
  }

  function parseInventoryAoa(aoa, opts) {
    opts = opts || {};
    var header = findHeaderRow(aoa || []);
    if (!header) {
      return { ok: false, error: "找不到表頭（需要 Tree No 等欄位）", meta: {}, rows: [] };
    }
    var meta = parseMeta(aoa, header.index);
    if (opts.sheetName) meta.sheetName = opts.sheetName;
    var map = header.map;
    var rows = [];
    var r, src, row, treeNo, reason;
    for (r = header.index + 1; r < aoa.length; r++) {
      src = aoa[r] || [];
      treeNo = trim(cellAt(src, map.treeNo));
      if (!treeNo) continue;
      row = emptyRow();
      row.sn = trim(cellAt(src, map.sn));
      row.treeNo = treeNo;
      row.speciesRaw = trim(cellAt(src, map.species));
      row.species = extractChineseSpecies(row.speciesRaw);
      row.height = parseNumber(cellAt(src, map.height));
      row.spread = parseNumber(cellAt(src, map.spread));
      row.aggDbh = parseNumber(cellAt(src, map.aggDbh));
      row.triage = normalizeTriage(cellAt(src, map.triage));
      row.cavity = normalizeCavity(cellAt(src, map.cavity));
      row.remedial = trim(cellAt(src, map.remedial));
      row.remOthers = trim(cellAt(src, map.remOthers));
      if (/^nil$/i.test(row.remOthers)) row.remOthers = "";
      row.planting = expandPlanting(cellAt(src, map.planting)) || trim(cellAt(src, map.planting));
      var remParsed = parseRemarks(cellAt(src, map.remarks));
      row.remarksDefects = remParsed.defects;
      row.remarksNote = remParsed.note;
      row.remarks = formatRemarks(row.remarksDefects, row.remarksNote);
      row.health = normalizeCondition(cellAt(src, map.health));
      row.form = normalizeCondition(cellAt(src, map.form));
      row.status = trim(cellAt(src, map.status));
      row.overall = trim(cellAt(src, map.overall));
      reason = trim(cellAt(src, map.notInspected));
      row.notInspected = reason;
      row.notInspectedOther = trim(cellAt(src, map.notInspectedOther));
      row.form2Attached = trim(cellAt(src, map.form2Attached));
      row.locationEng = trim(cellAt(src, map.locationEng));
      row.locationChi = trim(cellAt(src, map.locationChi));
      row.done = false;
      row.id = "r" + String(rows.length + 1).padStart(4, "0") + ":" + treeNo;
      rows.push(row);
    }
    if (!meta.estate) {
      for (r = 0; r < rows.length; r++) {
        if (rows[r].locationEng) { meta.estate = rows[r].locationEng; break; }
      }
    }
    return { ok: true, error: "", meta: meta, rows: rows, header: header };
  }

  function workbookToAoa(wb, sheetName) {
    if (!wb) return { sheetName: "", aoa: [] };
    var XLSX = (typeof globalThis !== "undefined" && globalThis.XLSX) || (typeof require === "function" ? require(require.resolve("./vendor/xlsx.full.min.js", { paths: [__dirname] })) : null);
    if (typeof module === "object" && typeof require === "function") {
      try {
        XLSX = XLSX || require("./vendor/xlsx.full.min.js");
      } catch (e) {
        XLSX = require("xlsx");
      }
    }
    if (!XLSX) throw new Error("XLSX library not available");
    var name = sheetName || pickInventorySheet(wb);
    var ws = wb.Sheets[name];
    if (!ws) {
      name = wb.SheetNames[0];
      ws = wb.Sheets[name];
    }
    var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
    return { sheetName: name, aoa: aoa };
  }

  function pickInventorySheet(wb) {
    var names = (wb && wb.SheetNames) || [];
    var prefer = /form\s*one|formone|inventory|tree\s*inventory/i;
    var i;
    for (i = 0; i < names.length; i++) if (prefer.test(names[i])) return names[i];
    return names[0] || "";
  }

  function parseInventoryWorkbook(wb) {
    var picked = workbookToAoa(wb);
    var result = parseInventoryAoa(picked.aoa, { sheetName: picked.sheetName });
    return result;
  }

  function snapshotOriginal(row) {
    return {
      treeNo: row.treeNo,
      species: row.species,
      height: row.height,
      spread: row.spread,
      aggDbh: row.aggDbh,
      triage: row.triage,
      cavity: row.cavity,
      remedial: row.remedial,
      remOthers: row.remOthers,
      planting: row.planting,
      health: row.health,
      form: row.form,
      remarksDefects: (row.remarksDefects || []).slice(),
      remarksNote: row.remarksNote || "",
      remarks: formatRemarksRow(row)
    };
  }

  function changedRows(rows, originalsById) {
    return (rows || []).filter(function (row) {
      return isRowChanged(row, originalsById[row.id]);
    });
  }

  function xmlEscape(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function colLetter(n) {
    var s = "", x = n;
    while (x > 0) {
      var m = (x - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      x = Math.floor((x - 1) / 26);
    }
    return s;
  }

  var EXPORT_COLS = [
    { key: "treeNo", header: "Tree No", width: 14 },
    { key: "species", header: "Tree Species", width: 22 },
    { key: "height", header: "Height (m)", width: 12 },
    { key: "spread", header: "Crown Spread (m)", width: 16 },
    { key: "aggDbh", header: "Aggregated DBH (mm)", width: 20 },
    { key: "cavity", header: "Cavity", width: 10 },
    { key: "triage", header: "Triage Colour", width: 14 },
    { key: "plantingAbbr", header: "Planting Location (簡寫)", width: 16 },
    { key: "planting", header: "Planting Location", width: 24 },
    { key: "health", header: "Health", width: 12 },
    { key: "form", header: "Tree Form", width: 12 },
    { key: "healthForm", header: "Health / Form", width: 14 },
    { key: "remarks", header: "Remarks", width: 40 },
    { key: "changedFields", header: "改動欄位", width: 36 },
    { key: "done", header: "完成", width: 8 },
    { key: "notInspected", header: "Tree not inspected Reason", width: 22 }
  ];

  function exportCellValue(row, key, original) {
    if (key === "cavity") return normalizeCavity(row.cavity);
    if (key === "remarks") return formatRemarksRow(row);
    if (key === "plantingAbbr") return abbreviatePlanting(row.planting);
    if (key === "planting") return expandPlanting(row.planting) || trim(row.planting);
    if (key === "health") return conditionLabel(row.health);
    if (key === "form") return conditionLabel(row.form);
    if (key === "healthForm") return formatHealthForm(row.health, row.form);
    if (key === "changedFields") {
      return changedFields(row, original).map(function (f) { return f.label; }).join(", ");
    }
    if (key === "done") return row.done ? "Y" : "";
    if (key === "height" || key === "spread" || key === "aggDbh") {
      var n = parseNumber(row[key]);
      return n === "" ? "" : n;
    }
    if (key === "triage") return normalizeTriage(row.triage);
    return trim(row[key]);
  }

  function buildExportModel(rows, originalsById, meta, opts) {
    opts = opts || {};
    var list = changedRows(rows, originalsById || {});
    var exportedAt = opts.exportedAt || "";
    var headerNote = [];
    if (meta) {
      if (meta.estate) headerNote.push("Estate: " + meta.estate);
      if (meta.contract) headerNote.push("Contract: " + meta.contract);
      if (meta.inspectionDate) headerNote.push("Inspection Date: " + meta.inspectionDate);
    }
    if (exportedAt) headerNote.push("Exported: " + exportedAt);
    headerNote.push("只列出有改動的列（" + list.length + " 列）");

    var changedSheet = {
      name: "有改動",
      title: "HA TRAM 現場改動",
      note: headerNote.join("  ·  "),
      columns: EXPORT_COLS.slice(),
      rows: list.map(function (row) {
        var original = originalsById[row.id];
        var cells = EXPORT_COLS.map(function (col) {
          var value = exportCellValue(row, col.key, original);
          var changed = false;
          if (col.key === "remarks") changed = fieldChanged(row, original, "remarks");
          else if (col.key === "plantingAbbr" || col.key === "planting") changed = fieldChanged(row, original, "planting");
          else if (col.key === "healthForm") {
            changed = fieldChanged(row, original, "health") || fieldChanged(row, original, "form");
          } else if (col.key === "changedFields" || col.key === "done" || col.key === "notInspected") {
            changed = false;
          } else {
            changed = fieldChanged(row, original, col.key);
          }
          return {
            key: col.key,
            value: value,
            changed: changed,
            triageFill: col.key === "triage" ? normalizeTriage(row.triage) : ""
          };
        });
        return { treeNo: row.treeNo, cells: cells };
      })
    };

    var detailRows = [];
    list.forEach(function (row) {
      changedFields(row, originalsById[row.id]).forEach(function (f) {
        detailRows.push({
          treeNo: row.treeNo,
          field: f.label,
          from: f.from,
          to: f.to
        });
      });
    });
    var detailSheet = {
      name: "改動明細",
      columns: [
        { key: "treeNo", header: "Tree No", width: 14 },
        { key: "field", header: "欄位", width: 24 },
        { key: "from", header: "原本", width: 36 },
        { key: "to", header: "而家", width: 36 }
      ],
      rows: detailRows
    };

    return {
      changedCount: list.length,
      totalCount: (rows || []).length,
      sheets: [changedSheet, detailSheet]
    };
  }

  function fieldChanged(row, original, key) {
    if (!original) return false;
    return changedFields(row, original).some(function (f) { return f.key === key; });
  }

  /* ---- minimal XLSX writer with fills (store-only zip fallback) ---- */

  function crc32(buf) {
    if (!crc32.t) {
      var t = new Uint32Array(256);
      var i, c, k;
      for (i = 0; i < 256; i++) {
        c = i;
        for (k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
      }
      crc32.t = t;
    }
    c = 0xffffffff;
    for (i = 0; i < buf.length; i++) c = crc32.t[(c ^ buf[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function u16(n) { return new Uint8Array([n & 255, (n >>> 8) & 255]); }
  function u32(n) { return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]); }
  function concat(parts) {
    var len = parts.reduce(function (s, p) { return s + p.length; }, 0);
    var out = new Uint8Array(len);
    var o = 0;
    parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return out;
  }

  function deflateRawSync(data) {
    return { method: 0, bytes: data };
  }

  function makeZipSync(files) {
    var enc = new TextEncoder();
    var locals = [];
    var centrals = [];
    var offset = 0;
    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
      var compressed = deflateRawSync(data);
      var crc = crc32(data);
      var local = concat([
        u32(0x04034b50), u16(20), u16(0), u16(compressed.method),
        u16(0), u16(0), u32(crc), u32(compressed.bytes.length), u32(data.length),
        u16(name.length), u16(0), name, compressed.bytes
      ]);
      var central = concat([
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(compressed.method),
        u16(0), u16(0), u32(crc), u32(compressed.bytes.length), u32(data.length),
        u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset),
        name
      ]);
      locals.push(local);
      centrals.push(central);
      offset += local.length;
    });
    var center = concat(centrals);
    var eocd = concat([
      u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(center.length), u32(offset), u16(0)
    ]);
    return concat(locals.concat([center, eocd]));
  }

  var CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    "</Types>";

  var RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  var WB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="有改動" sheetId="1" r:id="rId1"/>' +
    '<sheet name="改動明細" sheetId="2" r:id="rId2"/>' +
    "</sheets></workbook>";

  var WB_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  /* cellXfs:
     0 default, 1 header (green), 2 data, 3 yellow, 4 orange, 5 red, 6 black,
     7 changed, 8 yellow+changed, 9 orange+changed, 10 title, 11 note
  */
  var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="4">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="14"/><color rgb="FF13462C"/><name val="Calibri"/></font>' +
    '<font><sz val="10"/><color rgb="FF5C6B62"/><name val="Calibri"/></font>' +
    "</fonts>" +
    '<fills count="8">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1B5E3B"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3B0"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFD8A8"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFCDD2"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFD0D0D0"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFD27A"/><bgColor indexed="64"/></patternFill></fill>' +
    "</fills>" +
    '<borders count="3">' +
    "<border/>" +
    '<border><left style="thin" /><right style="thin"/><top style="thin"/><bottom style="thin"/></border>' +
    '<border><left style="medium" rgb="FFC45A00"/><right style="medium" rgb="FFC45A00"/><top style="medium" rgb="FFC45A00"/><bottom style="medium" rgb="FFC45A00"><left style="medium"><color rgb="FFC45A00"/></left><right style="medium"><color rgb="FFC45A00"/></right><top style="medium"><color rgb="FFC45A00"/></top><bottom style="medium"><color rgb="FFC45A00"/></bottom></bottom></border>' +
    "</borders>" +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="12">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="7" borderId="2" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="3" borderId="2" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="4" borderId="2" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    "</cellXfs>" +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>";

  /* Fix the messy border 2 — write a clean one instead. The above border 2 XML is invalid.
     I'll rebuild STYLES more carefully in a corrected constant below if tests fail.
     Let me provide a cleaner STYLES via function. */

  function stylesXml() {
    var fills = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FF1B5E3B"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3B0"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFD8A8"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFCDD2"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFD0D0D0"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFD27A"/><bgColor indexed="64"/></patternFill></fill>'
    ];
    var borderThin = "<border><left style=\"thin\"/><right style=\"thin\"/><top style=\"thin\"/><bottom style=\"thin\"/></border>";
    var side = function (n) { return "<" + n + " style=\"medium\"><color rgb=\"FFC45A00\"/></" + n + ">"; };
    var borderChanged = "<border>" + side("left") + side("right") + side("top") + side("bottom") + "</border>";
    var xfs = [
      xf(0, 0, 0, 0, ""),
      xf(1, 2, 1, 1, ' applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/>'),
      xf(0, 0, 1, 1, ' applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 3, 1, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 4, 1, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 5, 1, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 6, 1, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 7, 2, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 3, 2, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(0, 4, 2, 1, ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>'),
      xf(2, 0, 0, 1, ' applyFont="1" applyAlignment="1"><alignment vertical="center"/>'),
      xf(3, 0, 0, 1, ' applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/>')
    ];
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="4">' +
      '<font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="14"/><color rgb="FF13462C"/><name val="Calibri"/></font>' +
      '<font><sz val="10"/><color rgb="FF5C6B62"/><name val="Calibri"/></font>' +
      "</fonts>" +
      '<fills count="' + fills.length + '">' + fills.join("") + "</fills>" +
      '<borders count="3"><border/>' + borderThin + borderChanged + "</borders>" +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + xfs.length + '">' + xfs.join("") + "</cellXfs>" +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>";
  }

  function xf(fontId, fillId, borderId, closeAlign, extra) {
    var selfClose = extra === "";
    return '<xf numFmtId="0" fontId="' + fontId + '" fillId="' + fillId + '" borderId="' + borderId + '" xfId="0"' +
      (selfClose ? "/>" : (extra + "</xf>"));
  }

  function styleForCell(cell) {
    var triage = cell.triageFill;
    if (cell.changed && triage === "Yellow") return 8;
    if (cell.changed && triage === "Orange") return 9;
    if (cell.changed) return 7;
    if (triage === "Yellow") return 3;
    if (triage === "Orange") return 4;
    if (triage === "Red") return 5;
    if (triage === "Black") return 6;
    return 2;
  }

  function cellXml(ref, value, style) {
    var sAttr = style != null ? ' s="' + style + '"' : "";
    if (value === "" || value == null) return '<c r="' + ref + '"' + sAttr + "/>";
    if (typeof value === "number" && isFinite(value)) {
      return '<c r="' + ref + '"' + sAttr + ' t="n"><v>' + value + "</v></c>";
    }
    var text = String(value);
    return '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(text) + "</t></is></c>";
  }

  function colWidthXml(columns) {
    return "<cols>" + columns.map(function (col, i) {
      var w = col.width || 14;
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }).join("") + "</cols>";
  }

  function buildChangedSheetXml(model) {
    var cols = model.columns;
    var lastCol = colLetter(cols.length);
    var rows = [];
    rows.push('<row r="1" ht="22">' + cellXml("A1", model.title || "HA TRAM 現場改動", 10) + "</row>");
    rows.push('<row r="2" ht="18">' + cellXml("A2", model.note || "", 11) + "</row>");
    var headerCells = cols.map(function (col, i) {
      return cellXml(colLetter(i + 1) + "3", col.header, 1);
    }).join("");
    rows.push('<row r="3" ht="24">' + headerCells + "</row>");
    model.rows.forEach(function (row, idx) {
      var r = idx + 4;
      var cells = (row.cells || []).map(function (cell, i) {
        return cellXml(colLetter(i + 1) + r, cell.value, styleForCell(cell));
      }).join("");
      rows.push('<row r="' + r + '" ht="20">' + cells + "</row>");
    });
    var lastRow = Math.max(3, 3 + model.rows.length);
    var mergeLast = colLetter(cols.length);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetFormatPr defaultRowHeight="18"/>' +
      colWidthXml(cols) +
      "<sheetData>" + rows.join("") + "</sheetData>" +
      '<autoFilter ref="A3:' + lastCol + lastRow + '"/>' +
      '<mergeCells count="2"><mergeCell ref="A1:' + mergeLast + '1"/><mergeCell ref="A2:' + mergeLast + '2"/></mergeCells>' +
      "</worksheet>";
  }

  function buildDetailSheetXml(model) {
    var cols = model.columns;
    var headerCells = cols.map(function (col, i) {
      return cellXml(colLetter(i + 1) + "1", col.header, 1);
    }).join("");
    var rows = ['<row r="1" ht="24">' + headerCells + "</row>"];
    model.rows.forEach(function (row, idx) {
      var r = idx + 2;
      var cells = [
        cellXml("A" + r, row.treeNo, 2),
        cellXml("B" + r, row.field, 2),
        cellXml("C" + r, row.from, 2),
        cellXml("D" + r, row.to, 7)
      ].join("");
      rows.push('<row r="' + r + '" ht="20">' + cells + "</row>");
    });
    var lastRow = Math.max(1, 1 + model.rows.length);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetFormatPr defaultRowHeight="18"/>' +
      colWidthXml(cols) +
      "<sheetData>" + rows.join("") + "</sheetData>" +
      '<autoFilter ref="A1:D' + lastRow + '"/>' +
      "</worksheet>";
  }

  function buildExportXlsxBytes(rows, originalsById, meta, opts) {
    var model = buildExportModel(rows, originalsById, meta, opts);
    var zip = makeZipSync([
      { name: "[Content_Types].xml", data: CONTENT_TYPES },
      { name: "_rels/.rels", data: RELS },
      { name: "xl/workbook.xml", data: WB },
      { name: "xl/_rels/workbook.xml.rels", data: WB_RELS },
      { name: "xl/styles.xml", data: stylesXml() },
      { name: "xl/worksheets/sheet1.xml", data: buildChangedSheetXml(model.sheets[0]) },
      { name: "xl/worksheets/sheet2.xml", data: buildDetailSheetXml(model.sheets[1]) }
    ]);
    return { bytes: zip, model: model };
  }

  function jobFromMeta(meta) {
    meta = meta || {};
    return trim(meta.estate) || trim(meta.contract) || "";
  }

  function defaultExportFileName(job, ext, date) {
    var d = date || new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
    var j = trim(job).replace(/[\\/:*?"<>|]+/g, "_");
    return (j ? j + "_" : "") + "HA_TRAM_Changes_" + stamp + (ext || ".xlsx");
  }

  return {
    PAGE_SIZE: PAGE_SIZE,
    PAGE_SIZES: PAGE_SIZES,
    TRIAGE: TRIAGE,
    CHANGED: CHANGED,
    DONE: DONE,
    PLANTING_ABBREV: PLANTING_ABBREV,
    CONDITION_ORDER: CONDITION_ORDER,
    CONDITION_LABEL: CONDITION_LABEL,
    FIELD_DEFS: FIELD_DEFS,
    EXPORT_COLS: EXPORT_COLS,
    trim: trim,
    extractChineseSpecies: extractChineseSpecies,
    abbreviatePlanting: abbreviatePlanting,
    expandPlanting: expandPlanting,
    plantingOptions: plantingOptions,
    normalizeTriage: normalizeTriage,
    triageBg: triageBg,
    triageArgb: triageArgb,
    normalizeCondition: normalizeCondition,
    conditionLabel: conditionLabel,
    formatHealthForm: formatHealthForm,
    parseHealthForm: parseHealthForm,
    formatRemedial: formatRemedial,
    splitRemedial: splitRemedial,
    normalizeCavity: normalizeCavity,
    formatCavity: formatCavity,
    formatRemarks: formatRemarks,
    formatRemarksRow: formatRemarksRow,
    parseRemarks: parseRemarks,
    remarksList: remarksList,
    remarksNoteOf: remarksNoteOf,
    formatNumber: formatNumber,
    parseNumber: parseNumber,
    changedFields: changedFields,
    isRowChanged: isRowChanged,
    changedRows: changedRows,
    snapshotOriginal: snapshotOriginal,
    parseInventoryAoa: parseInventoryAoa,
    parseInventoryWorkbook: parseInventoryWorkbook,
    workbookToAoa: workbookToAoa,
    pickInventorySheet: pickInventorySheet,
    buildExportModel: buildExportModel,
    buildExportXlsxBytes: buildExportXlsxBytes,
    jobFromMeta: jobFromMeta,
    defaultExportFileName: defaultExportFileName,
    emptyRow: emptyRow
  };
});
