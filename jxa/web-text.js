// argv: pid, window name. The text and buttons of that window's web pages, read from the accessibility
// tree: each web area with its frame, and the static texts and buttons in it with theirs, in document order.
// Bambu Studio's Home tab is a pair of web pages (the menu on the left, the content on the right); it draws
// its other tabs itself, so they have no web areas. Read-only: nothing is clicked, pressed or focused.
ObjC.import("ApplicationServices");

const MAX_NODES = 8000;
const MAX_DEPTH = 60;

function axAttr(el, name) {
  let out = Ref();
  if ($.AXUIElementCopyAttributeValue(el, $(name), out) !== 0) return undefined;
  return out[0];
}

function axString(el, name) {
  let v = axAttr(el, name);
  if (v === undefined) return "";
  try {
    let s = ObjC.castRefToObject(v).js;
    return typeof s === "string" ? s : "";
  } catch (e) {
    return "";
  }
}

// An AXValue's description reads like "{value = x:12.0 y:34.0 ...}" or "{value = w:56.0 h:78.0 ...}".
function axNumbers(el, name, keys) {
  let v = axAttr(el, name);
  if (v === undefined) return null;
  let d = ObjC.castRefToObject(v).description.js;
  let out = [];
  for (let k of keys) {
    let m = d.match(new RegExp(`${k}:(-?[\\d.]+)`));
    if (m === null) return null;
    out.push(parseFloat(m[1]));
  }
  return out;
}

function frame(el) {
  let p = axNumbers(el, "AXPosition", ["x", "y"]);
  let s = axNumbers(el, "AXSize", ["w", "h"]);
  if (p === null || s === null) return null;
  return { x: p[0], y: p[1], w: s[0], h: s[1] };
}

function children(el) {
  let v = axAttr(el, "AXChildren");
  if (v === undefined) return [];
  let arr = ObjC.castRefToObject(v);
  let out = [];
  for (let i = 0; i < arr.count; i++) out.push(arr.objectAtIndex(i));
  return out;
}

function run(argv) {
  let pid = parseInt(argv[0], 10);
  studioProcess(pid);
  let app = $.AXUIElementCreateApplication(pid);
  let win = children(app).find(
    (el) => axString(el, "AXRole") === "AXWindow" && axString(el, "AXTitle") === argv[1],
  );
  if (win === undefined) throw new Error(`BSM_WINDOWS: Bambu Studio shows no window '${argv[1]}'`);

  let areas = [];
  let seen = 0;
  function collect(el, depth, area) {
    if (seen >= MAX_NODES || depth > MAX_DEPTH) return;
    seen++;
    let role = axString(el, "AXRole");
    if (role === "AXWebArea") {
      let f = frame(el);
      area = {
        name: axString(el, "AXTitle") || axString(el, "AXDescription"),
        ...(f || { x: 0, y: 0, w: 0, h: 0 }),
        items: [],
      };
      areas.push(area);
    } else if (area !== null && (role === "AXStaticText" || role === "AXButton")) {
      let t = (axString(el, "AXValue") || axString(el, "AXTitle") || axString(el, "AXDescription")).trim();
      let f = frame(el);
      if (t !== "" && f !== null)
        area.items.push({ role: role === "AXButton" ? "button" : "text", t: t, ...f });
    }
    for (let c of children(el)) collect(c, depth + 1, area);
  }
  collect(win, 0, null);
  return emit({ areas: areas, complete: seen < MAX_NODES });
}
