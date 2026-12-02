#!/usr/bin/env bash
# Instala en un runner de GitHub Actions (Ubuntu, x86-64) las herramientas de las copias:
# el cliente de PostgreSQL 17 (pg_dump, pg_restore, psql) desde el repositorio oficial PGDG
# y age 1.4.0 desde su publicación oficial, verificada con su suma SHA-256.
set -euo pipefail

sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
. /etc/os-release
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" \
  | sudo tee /etc/apt/sources.list.d/pgdg-finperz.list > /dev/null
sudo apt-get update -qq
sudo apt-get install -y -qq postgresql-client-17 > /dev/null
echo "FINPERZ_PG_BIN=/usr/lib/postgresql/17/bin" >> "${GITHUB_ENV:-/dev/null}"

version=v1.4.0
suma=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
archivo=$(mktemp)
curl -fsSL -o "$archivo" "https://github.com/FiloSottile/age/releases/download/${version}/age-${version}-linux-amd64.tar.gz"
echo "${suma}  ${archivo}" | sha256sum --check --quiet -
sudo tar -xzf "$archivo" -C /usr/local/bin --strip-components=1 age/age age/age-keygen
rm -f "$archivo"

/usr/lib/postgresql/17/bin/pg_dump --version
age --version
