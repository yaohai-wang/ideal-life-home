#!/bin/sh
set -eu

# Initialise the mounted volume after mounting, then run the application unprivileged.
if [ "$(id -u)" = '0' ]; then
  for store in "$LIFE_ACCOUNT_DIR" "$LIFE_OPERATION_DIR"; do
    case "$store" in /var/data/*) ;; *) echo 'Container storage must be under /var/data.' >&2; exit 1 ;; esac
    install -d -m 700 -o node -g node "$store"
    chown -R node:node "$store"
  done
  exec gosu node "$@"
fi
exec "$@"
