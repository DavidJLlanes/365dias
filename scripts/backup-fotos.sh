#!/usr/bin/env bash
# Copia de seguridad nocturna de las fotos de 365Fotos.es.
#
# Guarda images/ (fotos, miniaturas, textos) y data/ (visitas) en un .tar.gz con fecha
# y borra las copias con más de KEEP_DAYS días. Si defines BACKUP_REMOTE, además
# sincroniza la carpeta de copias con otro servidor por rsync (copia fuera del VPS).
#
# Uso en el VPS (crontab -e), todos los días a las 4:00:
#   0 4 * * * /var/www/365fotos.es/scripts/backup-fotos.sh >> /var/log/365fotos-backup.log 2>&1
#
# Variables opcionales:
#   BACKUP_DIR     carpeta de destino (por defecto /var/backups/365fotos)
#   KEEP_DAYS      días que se guardan las copias (por defecto 14)
#   BACKUP_REMOTE  destino rsync, p. ej. usuario@servidor:/copias/365fotos
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/365fotos}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%F)"
TARGET="$BACKUP_DIR/365fotos-$STAMP.tar.gz"

mkdir -p "$BACKUP_DIR"

PARTS=(images)
[ -d "$APP_DIR/data" ] && PARTS+=(data)

# Las copias de venta (-venta.jpg) pesan mucho y el panel las rehace a partir del original
tar -czf "$TARGET.tmp" --exclude='*-venta.jpg' -C "$APP_DIR" "${PARTS[@]}"
mv "$TARGET.tmp" "$TARGET"
echo "$(date '+%F %T') copia creada: $TARGET ($(du -h "$TARGET" | cut -f1))"

find "$BACKUP_DIR" -name '365fotos-*.tar.gz' -mtime +"$KEEP_DAYS" -delete

if [ -n "${BACKUP_REMOTE:-}" ]; then
  rsync -a --delete "$BACKUP_DIR/" "$BACKUP_REMOTE/"
  echo "$(date '+%F %T') copia sincronizada con $BACKUP_REMOTE"
fi
