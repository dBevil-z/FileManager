#!/bin/sh
set -eu
install -d -m 0700 /var/lib/fileos/samba
python3 /usr/local/bin/accounts.py
password=$(cat /run/secrets/password)
test -n "$password"
printf '%s\n%s\n' "$password" "$password" | smbpasswd -a -s fileos
unset password
exec smbd --foreground --no-process-group --debug-stdout
