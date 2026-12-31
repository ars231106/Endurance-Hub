#!/usr/bin/env bash
# Restores the encrypted dump in the current directory into $RESTORE_URL, an
# empty throwaway database, and checks that the app could run on it.
# Starts from the encrypted file, because that is what a real restore has.
set -euo pipefail

file=$(ls ./*.dump.gpg)
printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --quiet --pinentry-mode loopback \
  --passphrase-fd 0 --decrypt "$file" \
  | pg_restore --exit-on-error --no-owner --no-privileges --dbname "$RESTORE_URL"

# Every table, column, index and constraint the code expects is there.
(cd "$(dirname "$0")/../../backend" && DATABASE_URL="$RESTORE_URL" alembic check)

# Yes or no only: this log is public, and how many users there are is not.
for table in users activities; do
  psql "$RESTORE_URL" -Atc "select exists (select 1 from $table)" | grep -qx t \
    || { echo "$table came back empty"; exit 1; }
done
echo "restored, and the app's schema check passes on it"
