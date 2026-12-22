#!/usr/bin/env bash
# drop-removed.sh SOURCE TARGET — after an update was copied over an installation, take away the code files that the
# new version no longer has. install.sh calls it; a copy alone only adds and replaces, and a page left over from the
# version before asks for functions that are gone: the images then do not build.
#
# Only the folders below, which hold nothing but CMD's own code. Never .env, the site files, the keys, data/ or the
# built agents in agent/dist.
set -euo pipefail
SOURCE="${1:?the folder the new code came from}"; TARGET="${2:?the installation}"
CODE=(app/src app/test app/messages app/prisma agent)
[[ -f "$SOURCE/install.sh" && -f "$TARGET/install.sh" ]] || { echo "drop-removed: both folders must be CMD trees" >&2; exit 1; }
[[ "$(cd "$SOURCE" && pwd -P)" != "$(cd "$TARGET" && pwd -P)" ]] || exit 0

for dir in "${CODE[@]}"; do
  # a folder the new code does not have at all is a broken download sooner than a decision: hands off
  [[ -d "$SOURCE/$dir" && -d "$TARGET/$dir" ]] || continue
  while IFS= read -r -d '' file; do
    rel="${file#"$TARGET"/}"
    [[ -e "$SOURCE/$rel" || -L "$SOURCE/$rel" ]] && continue
    rm -f -- "$file"
    printf '%s\n' "$rel"
  done < <(find "$TARGET/$dir" -path "$TARGET/agent/dist" -prune -o \( -type f -o -type l \) -print0)
  find "$TARGET/$dir" -mindepth 1 -path "$TARGET/agent/dist" -prune -o -type d -empty -exec rmdir {} + 
done
