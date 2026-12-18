#!/usr/bin/env bash
# Instala Vagnora ERP como servicio systemd (arranca solo al iniciar Linux).
#
# Uso:
#   ./deploy/instalar-servicio.sh              # instala, habilita y arranca
#   ./deploy/instalar-servicio.sh --sin-arrancar   # solo instala y habilita
#   ./deploy/instalar-servicio.sh --dry-run    # imprime la unidad generada y sale
#
# Variables opcionales: PORT (3000), VAGNORA_USUARIO (usuario actual).
# Requiere Node 22+ y permisos sudo para escribir la unidad (o correr como root).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PUERTO="${PORT:-3000}"
USUARIO_SRV="${VAGNORA_USUARIO:-${USER:-$(id -un)}}"
SIN_ARRANCAR=0
DRY_RUN=0

case "${1:-}" in
  --sin-arrancar) SIN_ARRANCAR=1 ;;
  --dry-run) DRY_RUN=1 ;;
  "") ;;
  *) echo "Uso: $0 [--sin-arrancar|--dry-run]"; exit 1 ;;
esac

# Se prefieren rutas estables de instalación: el `node` de la sesión actual
# puede ser un shim efímero (fnm/nvm por shell) que no existe tras reiniciar.
NODE_BIN=""
for CANDIDATO in "$REPO_DIR/runtime/node" "$REPO_DIR/node"; do
  if [ -x "$CANDIDATO" ]; then NODE_BIN="$CANDIDATO"; break; fi
done
if [ -z "$NODE_BIN" ]; then
  for CANDIDATO in "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node; do
    if [ -x "$CANDIDATO" ]; then NODE_BIN="$CANDIDATO"; fi
  done
fi
if [ -z "$NODE_BIN" ]; then
  for CANDIDATO in "$HOME"/.nvm/versions/node/*/bin/node; do
    if [ -x "$CANDIDATO" ]; then NODE_BIN="$CANDIDATO"; fi
  done
fi
if [ -z "$NODE_BIN" ]; then
  for CANDIDATO in /usr/local/bin/node /usr/bin/node; do
    if [ -x "$CANDIDATO" ]; then NODE_BIN="$CANDIDATO"; break; fi
  done
fi
if [ -z "$NODE_BIN" ] && command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
fi

if [ -z "$NODE_BIN" ]; then
  echo "[ERROR] No se encontró Node.js. Instalá Node.js 22+ LTS o colocá el binario en ./runtime/node"
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[ERROR] Node $NODE_BIN es versión $NODE_MAJOR; se requiere 22 o superior."
  exit 1
fi

HOST_LINE=""
if [ -n "${VAGNORA_HOST:-}" ]; then
  HOST_LINE="Environment=HOST=${VAGNORA_HOST}"
fi

UNIDAD="$(cat <<EOF
[Unit]
Description=Vagnora ERP (servidor web)
Documentation=file://${REPO_DIR}/docs/PRODUCCION.md
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
User=${USUARIO_SRV}
WorkingDirectory=${REPO_DIR}
ExecStart=${NODE_BIN} ${REPO_DIR}/server.js
Environment=NODE_ENV=production
Environment=PORT=${PUERTO}
${HOST_LINE}
Restart=on-failure
RestartSec=5
TimeoutStopSec=15
StandardOutput=journal
StandardError=journal
SyslogIdentifier=vagnora
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
)"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "$UNIDAD"
  exit 0
fi

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || { echo "[ERROR] Se necesita sudo para instalar el servicio (o ejecutá como root)."; exit 1; }
  SUDO="sudo"
fi

TMP_UNIT="$(mktemp)"
trap 'rm -f "$TMP_UNIT"' EXIT
printf '%s\n' "$UNIDAD" > "$TMP_UNIT"

echo "Instalando vagnora.service (usuario ${USUARIO_SRV}, puerto ${PUERTO}, Node ${NODE_BIN}) ..."
$SUDO install -m 644 "$TMP_UNIT" /etc/systemd/system/vagnora.service
$SUDO systemctl daemon-reload
$SUDO systemctl enable vagnora.service >/dev/null

if [ "$SIN_ARRANCAR" -eq 1 ]; then
  echo "Servicio instalado y habilitado; no se arrancó (--sin-arrancar)."
else
  if $SUDO systemctl is-active --quiet vagnora.service; then
    $SUDO systemctl restart vagnora.service
    echo "Servicio reiniciado."
  else
    $SUDO systemctl start vagnora.service
    echo "Servicio arrancado."
  fi
fi

echo ""
echo "Estado:    systemctl status vagnora"
echo "Logs:      journalctl -u vagnora -f"
echo "Detener:   sudo systemctl stop vagnora"
echo "En http://localhost:${PUERTO} (o la IP/dominio del servidor)"
