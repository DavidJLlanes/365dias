#!/bin/bash
# Pasa la web de root a un usuario propio y a un Node con parches, sin tocar el Node del sistema
# ni las demás webs del servidor. El comando de despliegue no cambia.
#
#   bash scripts/usuario-propio.sh            solo mira y dice si se puede hacer
#   bash scripts/usuario-propio.sh --aplicar  hace el cambio; si la web no responde, vuelve atrás sola
#                                             (repetido más adelante, solo pone al día su Node)
#   bash scripts/usuario-propio.sh --volver   deja la web como estaba
set -euo pipefail
umask 022

APP=${APP:-365fotos}
RUN_USER=${RUN_USER:-fotos365}
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
NODE_LINE=latest-v24.x # con parches hasta abril de 2028
NODE_HOME=/opt/365fotos-node
STATE=/root/365fotos-cambio-usuario
PM2_DIR=${PM2_HOME:-/root/.pm2}
VARS=(HOST PORT ADMIN_PASSWORD NODE_ENV SITE_URL TZ_SITE BACKUP_DIR)

say() { printf '%s\n' "$*"; }
die() { say "ALTO: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "ejecútalo como root."
command -v pm2 >/dev/null || die "no encuentro pm2."

# Un dato del proceso según pm2. Nunca imprime la lista completa: lleva la contraseña.
info() {
  pm2 jlist 2>/dev/null | node -e '
    const out = require("fs").readFileSync(0, "utf8");
    const all = JSON.parse(out.slice(out.search(/\[(\{|\])/)));
    const found = all.filter((p) => p.name === process.argv[1]);
    if (found.length !== 1) process.exit(3);
    const [p] = found, e = p.pm2_env;
    const data = { pid: p.pid, script: e.pm_exec_path, cwd: e.pm_cwd, mode: e.exec_mode, node: e.exec_interpreter,
      status: e.status, args: [].concat(e.args || [], e.node_args || []).join(" "), watch: String(Boolean(e.watch)) };
    process.stdout.write(String(data[process.argv[2]] ?? ""));
  ' "$APP" "$1"
}

env_of() { # variable, archivo environ
  tr '\0' '\n' < "$2" | sed -n "s/^$1=//p" | head -n 1
}

# Arranca la web solo con sus variables, leídas de un archivo que solo puede abrir root
start_app() { # intérprete [opciones de pm2]
  local node=$1 v value vars=()
  shift
  for v in "${VARS[@]}"; do
    if grep -qz "^$v=" "$STATE/entorno"; then
      value=$(env_of "$v" "$STATE/entorno")
      vars+=("$v=$value")
    fi
  done
  (
    while IFS= read -r v; do unset "$v" 2>/dev/null || true; done < <(compgen -e | grep -vxE 'PATH|HOME|LANG|PM2_HOME')
    for v in "${vars[@]}"; do export "${v?}"; done
    pm2 start "$ROOT/server.mjs" --name "$APP" --cwd "$ROOT" --interpreter "$node" "$@" >/dev/null
  )
}

healthy() { # usuario esperado
  local pid port try good=0
  port=$(env_of PORT "$STATE/entorno")
  for try in $(seq 1 40); do
    sleep 1
    pid=$(info pid) || return 1
    # Cinco segundos seguidos bien: un proceso que se cae y rearranca no cuenta
    if [ "${pid:-0}" -gt 0 ] && [ "$(ps -o user:32= -p "$pid" | tr -d ' ')" = "$1" ] &&
      curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${port:-8080}/" 2>/dev/null; then
      if [ "$pid" = "${last:-}" ]; then good=$((good + 1)); else good=0; fi
      last=$pid
      [ "$good" -ge 5 ] && return 0
    else
      good=0
    fi
  done
  return 1
}

go_back() {
  [ -s "$STATE/entorno" ] && [ -s "$STATE/node" ] || die "no hay ningún cambio que deshacer."
  pm2 delete "$APP" >/dev/null 2>&1 || true
  start_app "$(cat "$STATE/node")"
  healthy root || die "la web no responde. Mira: pm2 logs $APP --lines 50"
  pm2 save >/dev/null
  say "La web vuelve a funcionar como antes (root y $("$(cat "$STATE/node")" -v))."
}

if [ "${1:-}" = --volver ]; then
  go_back
  exit
fi
case "${1:-}" in '' | --aplicar) ;; *) die "opción desconocida: $1" ;; esac

# ---------- Comprobación previa: no cambia nada ----------
pid=$(info pid) || die "pm2 no tiene exactamente un proceso llamado $APP."
[ "${pid:-0}" -gt 0 ] || die "$APP no está en marcha."
script=$(info script)
[ "$script" = "$ROOT/server.mjs" ] || die "pm2 arranca otro archivo: $script"
mode=$(info mode)
[ "$mode" = fork_mode ] || die "pm2 usa el modo $mode y esperaba fork_mode."
[ -z "$(info args)" ] || die "el proceso lleva opciones propias: $(info args)"
[ "$(info watch)" = false ] || die "el proceso usa la vigilancia de archivos de pm2."
[ "$(info cwd)" = "$ROOT" ] || die "pm2 lo arranca desde otra carpeta: $(info cwd)"

owner=$(ps -o user:32= -p "$pid" | tr -d ' ')
backup=$(env_of BACKUP_DIR "/proc/$pid/environ")
backup=${backup:-/var/backups/365fotos}
case "$backup" in /*/*/*) ;; *) die "carpeta de copias inesperada: $backup" ;; esac
[ -n "$(env_of ADMIN_PASSWORD "/proc/$pid/environ")" ] || die "no encuentro ADMIN_PASSWORD en el proceso."
for dir in "$ROOT/data" "$ROOT/images" "$backup"; do
  [ ! -L "$dir" ] || die "$dir es un enlace a otra carpeta."
  [ -z "$(find "$dir" -type f -links +1 -print -quit 2>/dev/null)" ] || die "hay archivos enlazados en $dir."
done
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) die "procesador no previsto: $(uname -m)" ;; esac

say "Proceso:   $APP, usuario $owner, $("/proc/$pid/exe" -v)"
say "Copias:    $backup"
say "Otros procesos en este pm2 (no se tocan):"
pm2 jlist 2>/dev/null | node -e '
  const out = require("fs").readFileSync(0, "utf8");
  const all = JSON.parse(out.slice(out.search(/\[(\{|\])/))).filter((p) => p.name !== process.argv[1]);
  console.log(all.map((p) => `           ${p.name} (${p.pm2_env.status})`).join("\n") || "           ninguno");
' "$APP"
[ "$owner" = root ] || [ "$owner" = "$RUN_USER" ] || die "la web funciona con otro usuario: $owner."

if [ "${1:-}" != --aplicar ]; then
  say "Todo listo. No se ha cambiado nada. Para hacerlo: bash scripts/usuario-propio.sh --aplicar"
  exit
fi

# ---------- Preparación: la web sigue en marcha ----------
mkdir -p "$STATE" "$NODE_HOME"
chmod 700 "$STATE"
(umask 077 && cp "/proc/$pid/environ" "$STATE/entorno")
# Al poner al día Node, la vuelta atrás sigue siendo la situación original
if [ "$owner" = root ]; then readlink -f "/proc/$pid/exe" > "$STATE/node"; fi
if [ -f "$PM2_DIR/dump.pm2" ]; then cp -p "$PM2_DIR/dump.pm2" "$STATE/dump.pm2"; fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
base=https://nodejs.org/dist/$NODE_LINE
curl -fsS "$base/SHASUMS256.txt" -o "$tmp/sums"
file=$(awk '{print $2}' "$tmp/sums" | grep -E "^node-v24\.[0-9.]+-linux-$arch\.tar\.xz$") || die "no encuentro la descarga de Node."
node=$NODE_HOME/${file%.tar.xz}/bin/node
if [ ! -x "$node" ]; then
  say "Descargando ${file%.tar.xz}…"
  curl -fsS "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet -) || die "la descarga de Node no coincide con su firma."
  tar -xJf "$tmp/$file" -C "$tmp" --no-same-owner
  mv "$tmp/${file%.tar.xz}" "$NODE_HOME/"
fi
chmod 755 "$NODE_HOME"
if [ "$owner" = "$RUN_USER" ] && [ "$(readlink -f "/proc/$pid/exe")" = "$node" ]; then
  say "Ya está al día: usuario $RUN_USER y Node $("$node" -v)."
  exit
fi

id "$RUN_USER" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$RUN_USER"
runuser -u "$RUN_USER" -- "$node" --check "$ROOT/server.mjs" || die "$RUN_USER no puede leer la web o usar Node. La web sigue como estaba."
pm2_lib=$(dirname "$(readlink -f "$(command -v pm2)")")/../lib/ProcessContainerFork.js
runuser -u "$RUN_USER" -- test -r "$pm2_lib" || die "$RUN_USER no puede leer pm2 ($pm2_lib). La web sigue como estaba."

# ---------- Cambio: unos segundos de corte ----------
say "Cambiando…"
pm2 delete "$APP" >/dev/null
mkdir -p "$ROOT/data" "$ROOT/images" "$backup"
if chown -R "$RUN_USER:$RUN_USER" "$ROOT/data" "$ROOT/images" "$backup" &&
  runuser -u "$RUN_USER" -- test -w "$backup" &&
  start_app "$node" --uid "$RUN_USER" --gid "$RUN_USER" && healthy "$RUN_USER"; then
  pm2 save >/dev/null
  say "Hecho: la web funciona con el usuario $RUN_USER y Node $("$node" -v)."
  say "El despliegue es el de siempre. Para deshacerlo: bash scripts/usuario-propio.sh --volver"
else
  say "La web no ha respondido con el cambio: vuelvo atrás." >&2
  pm2 logs "$APP" --lines 20 --nostream 2>/dev/null | tail -n 20 >&2 || true
  go_back
  exit 1
fi
