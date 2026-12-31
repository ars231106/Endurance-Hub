#!/usr/bin/env bash
# Writes one encrypted dump of $DATABASE_URL into the current directory.
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL secret is not set; cannot back up."
  exit 1
fi
# Checked before dumping, so a missing passphrase can never lead to an
# unencrypted or trivially decryptable upload.
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE is missing or under 20 characters; refusing to back up."
  exit 1
fi

dump="endurancehub-$(date -u +%Y%m%d-%H%M).dump"
# Custom format (-Fc): compressed, and restorable selectively with
# pg_restore rather than all-or-nothing.
pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$DATABASE_URL"
# A zero-byte dump is worse than none, because it looks like success.
test -s "$dump"
# On stdin, because arguments are visible in the process list.
printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --pinentry-mode loopback \
  --passphrase-fd 0 --symmetric --cipher-algo AES256 "$dump"
rm "$dump"
ls -lh "$dump.gpg"
