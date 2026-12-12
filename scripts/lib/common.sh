# shellcheck shell=bash
# Shared helpers for scripts/setup, scripts/build and scripts/test.
# Sourced, not run.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Prints the packages a script should act on: the one named in $1, or both.
packages_from_arg() {
  case "${1:-all}" in
    all) echo "backend web" ;;
    backend | web) echo "$1" ;;
    *)
      echo "Usage: $(basename "$0") [backend|web]" >&2
      exit 2
      ;;
  esac
}

# Runs one step in a package folder, as a collapsible group in GitHub Actions.
step() {
  local pkg="$1" label="$2"
  shift 2
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::group::$pkg: $label"; else echo "==> $pkg: $label"; fi
  local status=0
  (cd "$REPO_ROOT/$pkg" && "$@") || status=$?
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::endgroup::"; fi
  if [[ $status -ne 0 ]]; then
    echo "$pkg: $label failed (exit $status)" >&2
    exit "$status"
  fi
}

# Warns when the Bun on PATH isn't the version pinned in .bun-version.
check_bun_version() {
  local want have
  want="$(tr -d '[:space:]' <"$REPO_ROOT/.bun-version")"
  have="$(bun --version 2>/dev/null || true)"
  if [[ -z "$have" ]]; then
    echo "Bun isn't on PATH. Install Bun $want: https://bun.sh" >&2
    exit 1
  fi
  if [[ "$have" != "$want" ]]; then
    echo "warning: Bun $have is on PATH, but .bun-version pins $want. Install it: curl -fsSL https://bun.sh/install | bash -s bun-v$want" >&2
  fi
}

# Warns when the Node on PATH isn't the version pinned in .node-version.
# Prisma, Vite, electron-builder and the native-module rebuild run on it.
check_node_version() {
  local want have
  want="$(tr -d '[:space:]' <"$REPO_ROOT/.node-version")"
  have="$(node --version 2>/dev/null || true)"
  have="${have#v}"
  if [[ -z "$have" ]]; then
    echo "Node isn't on PATH. Install Node $want: https://nodejs.org" >&2
    exit 1
  fi
  if [[ "$have" != "$want" ]]; then
    echo "warning: Node $have is on PATH, but .node-version pins $want." >&2
  fi
}
