#!/usr/bin/env bash
set -euo pipefail
umask 077
base="$HOME/.local/share/sankrav"
root="$base/society"
ca="$base/identity"
test -r "$ca/ca-key.pem"
test -r "$ca/ca.pem"
if [[ -e "$root" || -L "$root" ]]; then
    echo "Preserving existing Society credentials in $root" >&2
    exit 1
fi
stage=$(mktemp -d "$base/.society.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cd "$stage"
mkdir api web receiver db
cp "$ca/ca.pem" api/ca.pem
openssl rand -hex 32 > db/admin
openssl rand -hex 32 > db/runtime
printf 'postgres:5432:society:society_runtime:%s\n' "$(cat db/runtime)" > api/pgpass

issue() {
    local directory=$1 name=$2 usage=$3
    local file="$directory/$name"
    openssl req -new -newkey rsa:3072 -nodes -subj "/CN=$name" -keyout "$file.key" -out leaf.csr 2>/dev/null
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=%s\nsubjectAltName=DNS:%s\n' \
        "$usage" "${4:-$name}" > leaf.ext
    openssl x509 -req -in leaf.csr -CA "$ca/ca.pem" -CAkey "$ca/ca-key.pem" -set_serial "0x$(openssl rand -hex 16)" \
        -days 30 -sha256 -extfile leaf.ext -out "$file.pem"
    openssl verify -CAfile api/ca.pem "$file.pem"
    rm leaf.csr leaf.ext
}
issue api society-api-local clientAuth society-api-local.sankrav.test
issue api society-api serverAuth society-api.sankrav.test
issue web society.sankrav.test serverAuth
issue receiver society-receiver.sankrav.test serverAuth
openssl req -x509 -newkey rsa:3072 -nodes -subj /CN=society-local-protection -days 3650 \
    -keyout api/protection.key -out api/protection.pem 2>/dev/null
fingerprint=$(openssl x509 -in api/society-api-local.pem -noout -fingerprint -sha256 | cut -d= -f2 | tr -d :)
cat > server.json <<JSON
{
  "workload": "society-api-local",
  "owner": "Society engineering",
  "issuer": "https://accounts.sankrav.test:8443",
  "publisher": "https://identity-publisher.sankrav.test:8443",
  "certificate": "$fingerprint",
  "publicOrigin": "https://society.sankrav.test",
  "receiverOrigin": "https://society-receiver.sankrav.test"
}
JSON
# The top-level host directory stays private. Container users read only their own mounts.
chmod 755 api db web receiver
chmod 444 api/* db/* web/* receiver/*
cd "$base"
mv -n "$stage" "$root"
test ! -d "$stage"
