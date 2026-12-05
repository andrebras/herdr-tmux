#!/bin/sh
# Installs herdr-tmux in the Herdr app and docks its panel on the right of your layout.
#
#   From a copy of this repository:  sh install.sh
#   Without one:  curl -fsSL https://raw.githubusercontent.com/andrebras/herdr-tmux/v0.2.1/install.sh | sh
#
# It changes only three things, and asks before changing anything you already have: the
# mods/herdr-tmux folder in Herdr's folder, the layout on screen (a panel named "tmux") and one
# key in keys.json, only if you want it. Running it again leaves what is already done alone.
# When an earlier run's copy of Herdr's layout is out of date, it offers a new copy and keeps
# the old one under another name.
set -eu

# The release this script installs when it is piped from GitHub. Change it with each release.
tag=v0.2.1
tarball=https://github.com/andrebras/herdr-tmux/archive/refs/tags/$tag.tar.gz

say() { printf '%s\n' "$*"; }
fail() {
  printf 'herdr-tmux: %s\n' "$*" >&2
  exit 1
}
done_list=""
note() { done_list="$done_list- $*
"; }

# ask "Question? [Y/n]" y|n: succeeds for yes. Answers come from the terminal, even when this
# script itself arrives through a pipe. Without a terminal, the default answer is used.
ask() {
  printf '%s ' "$1"
  if [ "$have_tty" = yes ] && read -r answer <&3; then
    [ -t 3 ] || say "$answer"
  else
    answer=""
    say "(no terminal to ask: $2)"
  fi
  case ${answer:-$2} in
    [Yy]*) return 0 ;;
    *) return 1 ;;
  esac
}

open_tty() {
  # HERDR_TMUX_TTY is for the tests: a file of answers, one per line.
  tty=${HERDR_TMUX_TTY:-/dev/tty}
  have_tty=no
  if (exec 3<"$tty") 2>/dev/null; then
    exec 3<"$tty"
    have_tty=yes
  fi
}

# The JSON edits. Stock macOS has no jq and may have no working python3, and Linux may have no
# node, so they are written in JavaScript that node runs, or on macOS the JavaScript built into
# osascript. A file is changed only by writing its new text beside it and renaming it.
write_helper() {
  cat >"$tmp/json.js" <<'EOF'
var MOD = "herdr-tmux", ID = "tmux", ACTION = "layout.toggle:tmux";
// Herdr's own docking puts the block last in a row root; a column or stack root goes in a row.
var INNER = ["type", "children", "gap", "divider", "resizable", "active", "header", "content", "pane"];

function nodes(n, out) {
  out.push(n);
  (n.children || []).concat(n.floating || []).forEach(function (c) { nodes(c, out); });
  return out;
}
function isPanel(n) { return !!n.content && n.content.mod === MOD; }
function layoutState(root) {
  var all = nodes(root, []);
  if (all.some(function (n) { return n.id === ID && !isPanel(n); })) return "taken";
  if (all.some(function (n) { return n.id === ID; })) return "ok";
  return all.some(isPanel) ? "rename" : "add";
}
// A copy made from an older version of one of Herdr's own layouts lacks a mod the layout uses now.
function mods(root) {
  return nodes(root, []).map(function (n) { return n.content && n.content.mod; }).filter(Boolean);
}
function copyState(copy, shipped) {
  var have = mods(copy);
  return mods(shipped).every(function (m) { return have.indexOf(m) >= 0; }) ? "current" : "older";
}
// Herdr keeps a layout's saved options (Settings > Look) in settings.json under its name, and
// won't copy a layout to a name that still has some. They move with the layout they belong to.
function hasOptions(settings, name) { return settings.layouts && settings.layouts[name] ? "yes" : "no"; }
function moveOptions(settings, from, to) {
  settings.layouts[to] = settings.layouts[from];
  delete settings.layouts[from];
  return settings;
}
function fixLayout(root) {
  var all = nodes(root, []), state = layoutState(root);
  // The panel takes no props; Herdr's own docking writes "props": null.
  if (state === "rename") {
    var panel = all.filter(isPanel)[0];
    panel.id = ID;
    if (panel.content.props === null) delete panel.content.props;
  }
  if (state !== "add") return root;
  var block = { id: ID, type: "block", size: { px: 280 }, content: { mod: MOD } };
  if (root.type === "row") {
    root.children = (root.children || []).concat([block]);
    return root;
  }
  var id = "root-body", ids = all.map(function (n) { return n.id; });
  for (var i = 2; ids.indexOf(id) >= 0; i++) id = "root-body-" + i;
  var inner = { id: id }, out = {};
  Object.keys(root).forEach(function (k) {
    if (INNER.indexOf(k) >= 0) inner[k] = root[k];
    else out[k] = root[k];
    if (k === "type") out.type = "row";
  });
  out.divider = { width: 1, color: "border" };
  out.children = [inner, block];
  return out;
}

// "shift-cmd-b" and "cmd-shift-b" are the same key.
function norm(k) {
  var s = String(k).toLowerCase(), key = "-";
  if (/--$/.test(s)) s = s.slice(0, -2);
  else { key = s.slice(s.lastIndexOf("-") + 1); s = s.slice(0, Math.max(s.lastIndexOf("-"), 0)); }
  return s.split("-").filter(Boolean).sort().concat([key]).join("-");
}
function bound(section, key) {
  return Object.keys(section || {}).filter(function (k) { return norm(k) === norm(key); });
}
function isToggle(v) {
  return v === ACTION || (!!v && v.command === "layout.toggle" && !!v.args && v.args.id === ID);
}
function keyState(keys, key) {
  var found = bound(keys.global, key), v = found.length ? keys.global[found[0]] : null;
  var over = Object.keys(keys).filter(function (s) { return s !== "global" && bound(keys[s], key).length; });
  var state = !found.length ? "free" : isToggle(v) ? "ok" : "taken";
  return [state, typeof v === "string" ? v : JSON.stringify(v), over.join(", ")].join("\n");
}
function fixKey(keys, key) {
  var g = keys.global || (keys.global = {}), found = bound(g, key);
  found.slice(1).forEach(function (k) { delete g[k]; });
  g[found.length ? found[0] : key] = ACTION;
  return keys;
}

function main(argv, read) {
  var data = JSON.parse(read(argv[1]));
  if (argv[0] === "status") return String(data.layout || "");
  if (argv[0] === "layout") return layoutState(data);
  if (argv[0] === "layout-fix") return JSON.stringify(fixLayout(data), null, 2);
  if (argv[0] === "copy") return copyState(data, JSON.parse(read(argv[2])));
  if (argv[0] === "options") return hasOptions(data, argv[2]);
  if (argv[0] === "options-move") return JSON.stringify(moveOptions(data, argv[2], argv[3]), null, 2);
  if (argv[0] === "key") return keyState(data, argv[2]);
  if (argv[0] === "key-fix") return JSON.stringify(fixKey(data, argv[2]), null, 2);
  throw new Error("unknown step " + argv[0]);
}
if (typeof process !== "undefined") {
  try {
    process.stdout.write(main(process.argv.slice(2), function (p) { return require("fs").readFileSync(p, "utf8"); }) + "\n");
  } catch (e) {
    process.stderr.write(e.message + "\n");
    process.exit(1);
  }
}
// osascript -l JavaScript calls run(argv) and prints what it returns.
function run(argv) {
  ObjC.import("Foundation");
  return main(argv, function (p) {
    var s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
    if (s.isNil()) throw new Error("cannot read " + p);
    return s.js;
  });
}
EOF
}

pick_engine() {
  # HERDR_TMUX_JSON (node or jxa) is for the tests.
  engine=${HERDR_TMUX_JSON:-}
  if [ -z "$engine" ]; then
    if command -v node >/dev/null 2>&1 && node -e 0 >/dev/null 2>&1; then
      engine=node
    elif [ "$os" = Darwin ]; then
      engine=jxa
    else
      fail "this script needs Node.js on Linux, to edit Herdr's layout and keys. Install Node.js, then run it again."
    fi
  fi
}

json() {
  if [ "$engine" = jxa ]; then
    osascript -l JavaScript "$tmp/json.js" "$@"
  else
    node "$tmp/json.js" "$@"
  fi
}

# json_fix <step> <file> [args…]: writes the step's new text over the file.
json_fix() {
  step=$1 target=$2
  shift 2
  json "$step" "$target" "$@" >"$target.herdr-tmux-new" || {
    rm -f "$target.herdr-tmux-new"
    fail "could not change $target."
  }
  mv "$target.herdr-tmux-new" "$target"
}

herdr_do() {
  herdr-app "do" "$1" "$2" >"$tmp/do.out" 2>&1 || fail "Herdr refused $1: $(cat "$tmp/do.out")"
}

# Where the mod comes from: this repository, or the release's source archive from GitHub.
find_source() {
  case $0 in
    *install.sh)
      src=$(cd "$(dirname "$0")" && pwd)/mods/herdr-tmux
      [ -f "$src/mod.json" ] && return 0
      ;;
  esac
  # HERDR_TMUX_TARBALL is for the tests: a file:// address of a local archive.
  url=${HERDR_TMUX_TARBALL:-$tarball}
  proto='=https'
  [ -z "${HERDR_TMUX_TARBALL:-}" ] || proto='=https,file'
  say "Downloading herdr-tmux $tag…"
  curl --fail --silent --show-error --location --proto "$proto" -o "$tmp/source.tar.gz" "$url" ||
    fail "could not download $url."
  mkdir "$tmp/source"
  tar -xzf "$tmp/source.tar.gz" -C "$tmp/source" --strip-components=1
  src=$tmp/source/mods/herdr-tmux
  [ -f "$src/mod.json" ] || fail "the download has no mods/herdr-tmux folder."
}

# The first of <name>, <name>-2, <name>-3… that no layout uses.
free_layout_name() {
  name=$1
  i=1
  while [ -e "$home/layouts/$name.json" ]; do
    i=$((i + 1))
    name=$1-$i
  done
  printf '%s\n' "$name"
}

# set_aside <layout> <new name>: renames a layout, its clicks and its saved options, so nothing
# of it is lost and Herdr can copy a layout to the old name again.
set_aside() {
  mv "$home/layouts/$1.json" "$home/layouts/$2.json"
  [ ! -f "$home/layouts/.state/$1.json" ] || mv "$home/layouts/.state/$1.json" "$home/layouts/.state/$2.json"
  settings=$home/settings.json
  if [ -f "$settings" ] && [ "$(json options "$settings" "$1")" = yes ]; then
    json_fix options-move "$settings" "$1" "$2"
  fi
}

# Herdr's own layouts can't change, so the panel goes in a copy of the one on screen. A copy
# made from an older version of that layout can be made again; the old one is kept.
setup_layout() {
  case $layout in
    main | terminals | win98)
      copy=$home/layouts/herdr-tmux-layout.json
      if [ -f "$copy" ] && [ "$(json copy "$copy" "$home/layouts/$layout.json")" = older ] &&
        old=$(free_layout_name herdr-tmux-layout-old) &&
        ask "Your herdr-tmux-layout was copied from an older version of Herdr's layout. Copy \"$layout\" again as herdr-tmux-layout, and switch to it? The old copy is kept as $old. [Y/n]" y; then
        set_aside herdr-tmux-layout "$old"
        herdr-app "do" layout.clone "{\"name\":\"$layout\",\"as\":\"herdr-tmux-layout\"}" >"$tmp/do.out" 2>&1 || {
          set_aside "$old" herdr-tmux-layout
          fail "Herdr refused layout.clone, so your herdr-tmux-layout was put back as it was: $(cat "$tmp/do.out")"
        }
        note "Kept your old herdr-tmux-layout as $old."
        note "Copied Herdr's layout \"$layout\" as herdr-tmux-layout, and switched to it."
      elif [ -f "$copy" ]; then
        ask "Herdr's own layouts can't hold the panel. Switch to herdr-tmux-layout, the copy made before? [Y/n]" y ||
          { note "Left your layout as it was." && return 0; }
        herdr_do layout.switch '{"name":"herdr-tmux-layout"}'
        note "Switched to your layout herdr-tmux-layout."
      else
        ask "Herdr's own layouts can't hold the panel. Copy the layout \"$layout\" as herdr-tmux-layout, and switch to it? [Y/n]" y ||
          { note "Left your layout as it was." && return 0; }
        herdr_do layout.clone "{\"name\":\"$layout\",\"as\":\"herdr-tmux-layout\"}"
        note "Copied Herdr's layout \"$layout\" as herdr-tmux-layout, and switched to it."
      fi
      layout=herdr-tmux-layout
      fix_panel
      ;;
    *)
      case $(json layout "$home/layouts/$layout.json") in
        ok | taken) fix_panel ;;
        rename)
          if ask "Your layout \"$layout\" has the herdr-tmux panel. Name it \"tmux\", so a key can show and hide it? [Y/n]" y; then
            fix_panel
          else
            note "Left your layout as it was."
          fi
          ;;
        *)
          if ask "Add the tmux panel to the right of your layout \"$layout\"? [Y/n]" y; then
            fix_panel
          else
            note "Left your layout as it was."
          fi
          ;;
      esac
      ;;
  esac
}

fix_panel() {
  file=$home/layouts/$layout.json
  # Read again right before writing: Herdr may have docked the mod by itself meanwhile.
  case $(json layout "$file") in
    ok) note "Your layout \"$layout\" has the tmux panel." ;;
    taken) note "Your layout \"$layout\" already uses the name \"tmux\" for something else, so it was left as it was." && return 0 ;;
    rename) json_fix layout-fix "$file" && note "Named the herdr-tmux panel in \"$layout\" \"tmux\"." ;;
    *) json_fix layout-fix "$file" && note "Added the tmux panel to the right of \"$layout\"." ;;
  esac
  panel=yes
}

install_mod() {
  dest=$home/mods/herdr-tmux
  if [ "$mod_action" = keep ]; then
    note "Kept the herdr-tmux you had."
    return 0
  fi
  mkdir -p "$home/mods"
  rm -rf "$dest"
  cp -R "$src" "$dest"
  herdr-app check "$dest" >"$tmp/check.out" 2>&1 || fail "Herdr could not load the mod: $(cat "$tmp/check.out")"
  if [ "$mod_action" = replace ]; then note "Replaced herdr-tmux in $dest."; else note "Installed herdr-tmux in $dest."; fi
}

# The key is optional: the palette and the panel's collapse button hide and show it too. Any
# edit makes keys.json the person's own, and Herdr then stops adding its new default keys to it.
setup_key() {
  file=$home/keys.json
  by_hand="To add it by hand, put \"$key\": \"layout.toggle:tmux\" in the \"global\" part of $file."
  if [ ! -f "$file" ]; then
    note "Found no keys.json, so no key was added. $by_hand"
    return 0
  fi
  json key "$file" "$key" >"$tmp/key"
  state=$(sed -n 1p "$tmp/key")
  current=$(sed -n 2p "$tmp/key")
  over=$(sed -n 3p "$tmp/key")
  cost="This edits your keys.json, and Herdr stops adding its new default shortcuts to an edited keys.json."
  if [ "$state" = ok ]; then
    key_ok=yes
  elif [ "$state" = free ] && ask "Add $key_name to hide and show the panel? $cost [y/N]" n; then
    json_fix key-fix "$file" "$key" && key_ok=yes && note "$key_name now hides and shows the panel."
  elif [ "$state" = taken ] && ask "$key_name already runs \"$current\". Make it hide and show the panel instead? $cost [y/N]" n; then
    json_fix key-fix "$file" "$key" && key_ok=yes && note "$key_name now hides and shows the panel, in place of \"$current\"."
  else
    note "Added no shortcut. $by_hand"
  fi
  [ -z "$over" ] || note "$key_name is also set in the $over part of keys.json, which wins there."
}

main() {
  os=$(uname -s)
  case $os in
    Darwin) key=cmd-shift-b key_name=Cmd-Shift-B ;;
    Linux) key=ctrl-alt-b key_name=Ctrl-Alt-B ;;
    *) fail "herdr-tmux works on macOS and Linux only." ;;
  esac
  command -v herdr-app >/dev/null 2>&1 ||
    fail "Herdr isn't installed: there is no herdr-app command. Install Herdr from https://herdr.dev first."
  home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  write_helper
  pick_engine
  # The layout on screen, and a running Herdr to copy and switch layouts.
  herdr-app status >"$tmp/status.json" 2>/dev/null ||
    fail "Herdr isn't running. Open Herdr, then run this again."
  layout=$(json status "$tmp/status.json")
  [ -n "$layout" ] || fail "Herdr didn't say which layout it shows. Run this again in a moment."
  open_tty
  find_source

  mod_action=new
  if [ -e "$home/mods/herdr-tmux" ]; then
    if ask "herdr-tmux is already installed. Replace it with this copy? [Y/n]" y; then
      mod_action=replace
    else
      mod_action=keep
    fi
  fi
  # The panel goes in the layout before the mod arrives, so Herdr sees it there and adds no other.
  panel=no
  key_ok=no
  setup_layout
  install_mod
  if [ "$panel" = yes ]; then
    setup_key
  else
    note "Added no key, as there is no tmux panel to hide and show."
  fi

  say ""
  say "Done:"
  printf '%s' "$done_list"
  if [ "$panel" = yes ] && [ "$key_ok" = yes ]; then
    say "$key_name hides and shows the panel; type 'tmux sessions' in the palette for the popup."
  elif [ "$panel" = yes ]; then
    say "Type 'Show or hide tmux panel' in the palette, or use the panel's collapse button; type 'tmux sessions' for the popup."
  else
    say "Type 'tmux sessions' in the palette for the popup."
  fi
}

# Called on the last line, so a download cut short runs nothing.
main "$@"
