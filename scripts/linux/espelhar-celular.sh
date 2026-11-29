#!/usr/bin/env bash
# Espelha a tela do celular no computador (scrcpy, por cabo USB). Útil para apresentar o app.
# Uso: bash scripts/linux/espelhar-celular.sh [--gravar] [--sem-som]
#   --gravar   salva um vídeo em ~/Vídeos/custodia-AAAAMMDD-HHMMSS.mp4

set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/linux/_ambiente.sh

command -v adb >/dev/null || { echo "[ERRO] adb não encontrado. Rode: bash scripts/linux/configurar-do-zero.sh"; exit 1; }
if ! command -v scrcpy >/dev/null; then
  echo "scrcpy não está instalado. Instalando (pede a senha de administrador)..."
  sudo apt-get update && sudo apt-get install -y scrcpy
fi

adb start-server >/dev/null
SERIAL="$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')"
if [ -z "${SERIAL:-}" ]; then
  echo "[ERRO] Nenhum celular autorizado no adb."
  echo "  1) Conecte o cabo USB e ligue a Depuração USB (Opções do desenvolvedor)."
  echo "  2) Aceite o aviso 'Permitir depuração USB' no celular."
  echo "  3) Confira com: adb devices   (deve aparecer 'device', e não 'unauthorized')."
  exit 1
fi

ARGS=(--serial "$SERIAL" --stay-awake --window-title "Custódia" --max-size 1280)
for a in "$@"; do
  case "$a" in
    --gravar)
      mkdir -p "$HOME/Vídeos"
      ARGS+=(--record "$HOME/Vídeos/custodia-$(date +%Y%m%d-%H%M%S).mp4")
      echo "Gravando em ~/Vídeos (pare fechando a janela do scrcpy)."
      ;;
    *) echo "Opção desconhecida: $a"; exit 2 ;;
  esac
done
echo "Espelhando $SERIAL. Feche a janela do scrcpy para parar."
exec scrcpy "${ARGS[@]}"
