// argv: pid, window name. Every static text, button and text field in that window, read from the accessibility
// tree in document order: its text (value or title), description, help (a tooltip), whether it is enabled, its
// frame in global points, and whether it sits in a web page. Bambu Studio's Device tab gives its progress panel
// as native texts (job, percentage, stage, layer, time left, finish), its print controls as buttons whose help is
// "Pause", "Resume" or "Stop", and its Control and AMS panels as web pages (temperatures, slots).
// Read-only: nothing is clicked, pressed or focused.
ObjC.import("ApplicationServices");

const MAX_NODES = 8000;
const MAX_DEPTH = 60;
const ROLES = { AXStaticText: "text", AXButton: "button", AXTextField: "field" };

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

function axBool(el, name) {
  let v = axAttr(el, name);
  if (v === undefined) return true;
  try {
    return ObjC.castRefToObject(v).js !== false;
  } catch (e) {
    return true;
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

  let items = [];
  let seen = 0;
  function collect(el, depth, web) {
    if (seen >= MAX_NODES || depth > MAX_DEPTH) return;
    seen++;
    let role = axString(el, "AXRole");
    let kind = ROLES[role];
    if (kind !== undefined && axString(el, "AXSubrole") === "") {
      let t = (axString(el, "AXValue") || axString(el, "AXTitle")).trim();
      let desc = axString(el, "AXDescription").trim();
      let help = axString(el, "AXHelp").trim();
      let f = frame(el);
      if ((t !== "" || desc !== "" || help !== "") && f !== null) {
        items.push({
          role: kind,
          t: t,
          desc: desc,
          help: help,
          enabled: axBool(el, "AXEnabled"),
          web: web,
          ...f,
        });
      }
    }
    for (let c of children(el)) collect(c, depth + 1, web || role === "AXWebArea");
  }
  collect(win, 0, false);
  return emit({ items: items, complete: seen < MAX_NODES });
}
