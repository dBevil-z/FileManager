FROM ubuntu:24.04
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends samba snapraid \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 2001 --no-create-home --shell /usr/sbin/nologin fileos \
 && install -d -m 0711 /var/lib/fileos \
 && install -d -m 0700 -o fileos -g fileos /srv/fileos /srv/parity /var/lib/fileos/raid
COPY smb.conf /etc/samba/smb.conf
COPY snapraid.conf /etc/snapraid.conf
COPY accounts.py start.sh /usr/local/bin/
COPY --chmod=0755 fileos-admin.py /usr/local/bin/fileos-admin
ENTRYPOINT ["sh", "/usr/local/bin/start.sh"]
