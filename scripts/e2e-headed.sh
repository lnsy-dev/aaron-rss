#!/usr/bin/env bash
#
# Run the Playwright e2e suite in a real (headed) browser window.
#
# The project's e2e tests normally run headless (see playwright.config.js).
# This script forces a headed run so tests can be watched on screen.
#
# If the calling shell has no DISPLAY (TTY, SSH, agent sessions), the
# display and XAUTHORITY of the running desktop session are resolved
# from the gnome-shell process (Ubuntu's default window manager), so
# Chromium's window appears on the user's actual desktop via Xwayland.
#
# Usage: npm run test:headed -- [extra playwright args...]
#   e.g. npm run test:headed -- tests/e2e/escape-closes-dialogs.spec.js
#        npm run test:headed -- --workers=1
#        npm run test:headed -- --ui

set -euo pipefail

# Resolve the logged-in desktop session's environment, if needed.
session_env() {
  local pid env_file
  for pid in $(pgrep -u "$(id -u)" -x gnome-shell 2>/dev/null || true); do
    env_file="/proc/${pid}/environ"
    [ -r "$env_file" ] || continue
    tr '\0' '\n' < "$env_file"
    return 0
  done
  return 1
}

# Fall back to the display of the running desktop session when the
# current shell has none.
if [ -z "${DISPLAY:-}" ]; then
  DISPLAY="$(session_env | sed -n 's/^DISPLAY=//p' | head -n1)"
  export DISPLAY="${DISPLAY:-:0}"
fi

# Mutter's Xwayland requires its session-specific Xauthority file.
if [ -z "${XAUTHORITY:-}" ]; then
  XAUTHORITY="$(session_env | sed -n 's/^XAUTHORITY=//p' | head -n1)"
  if [ -z "$XAUTHORITY" ]; then
    XAUTHORITY="$(ls -1 /run/user/"$(id -u)"/.mutter-Xwaylandauth.* 2>/dev/null | head -n1 || true)"
  fi
  [ -n "$XAUTHORITY" ] && export XAUTHORITY
fi

exec "$(dirname "$0")/../node_modules/.bin/playwright" test --headed "$@"
