#!/usr/bin/env bash
# Equivalente Linux de iniciar.bat: arranca el servidor en primer plano.
# Uso manual:  ./iniciar.sh        (Ctrl+C para detener)
# En producción conviene el servicio systemd: ver deploy/instalar-servicio.sh
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

NODE_BIN=""
if [ -x "$SCRIPT_DIR/runtime/node" ]; then
  NODE_BIN="$SCRIPT_DIR/runtime/node"
elif [ -x "$SCRIPT_DIR/node" ]; then
  NODE_BIN="$SCRIPT_DIR/node"
elif command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
fi

if [ -z "$NODE_BIN" ]; then
  echo "[ERROR] No se encontró Node.js 22+ ni un binario portable en ./runtime/node"
  echo "Instalá Node.js 22+ LTS (https://nodejs.org/) o colocá el binario en ./runtime/node"
  exit 1
fi

export PORT="${PORT:-3000}"
echo "Iniciando Vagnora ERP en http://localhost:${PORT} ..."
exec "$NODE_BIN" "$SCRIPT_DIR/server.js"
