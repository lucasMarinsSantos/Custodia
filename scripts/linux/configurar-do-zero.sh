#!/usr/bin/env bash
# Prepara um Linux Mint / Ubuntu / Debian zerado para rodar e mexer no projeto Custódia.
# Instala: pacotes do sistema, JDK 17, Node.js 22, Android SDK (ferramentas de linha de comando, plataforma 37,
# build-tools 37, NDK 27, CMake), regras USB do adb, variáveis de ambiente e as dependências do projeto
# (app e servidor de sincronização). Pode ser rodado de novo sem estragar nada.
#
# Uso (dentro da pasta do projeto):   bash scripts/linux/configurar-do-zero.sh [--emulador] [--sem-verificar]
#   --emulador       também instala o suporte a KVM e a imagem do emulador Android (pesado: ~2 GB)
#   --sem-verificar  não roda TypeScript + ESLint + testes no final
set -euo pipefail

EMULADOR=0
VERIFICAR=1
for a in "$@"; do
  case "$a" in
    --emulador) EMULADOR=1 ;;
    --sem-verificar) VERIFICAR=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $a"; exit 2 ;;
  esac
done

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$RAIZ"
[ -f package.json ] && [ -d android ] || { echo "[ERRO] Rode este script dentro da pasta do projeto (onde ficam package.json e android/)."; exit 1; }

PLATAFORMA="android-37"
BUILD_TOOLS="37.0.0"
NDK="27.1.12297006"
CMAKE="3.22.1"
CMDLINE_ZIP="commandlinetools-linux-11076708_latest.zip"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"

passo() { echo; echo "== $* =="; }
ok() { echo "[OK] $*"; }

if [ "$(id -u)" -eq 0 ]; then
  echo "[ERRO] Não rode como root (sudo). O script pede a senha de administrador só quando precisa."
  exit 1
fi
command -v sudo >/dev/null || { echo "[ERRO] O comando sudo não existe neste sistema."; exit 1; }
command -v apt-get >/dev/null || { echo "[ERRO] Este script é para Linux Mint, Ubuntu e Debian (usa apt)."; exit 1; }

passo "1/8 Pacotes do sistema"
sudo apt-get update
sudo apt-get install -y git curl unzip zip ca-certificates gnupg build-essential python3 openjdk-17-jdk adb scrcpy \
  libglu1-mesa libpulse0 libnss3
ok "Pacotes instalados"

passo "2/8 Node.js 22"
NODE_OK=0
if command -v node >/dev/null; then
  MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$MAJOR" -ge 22 ] && NODE_OK=1
fi
if [ "$NODE_OK" -eq 0 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v
npm -v
ok "Node.js pronto"

passo "3/8 Android SDK em $SDK"
mkdir -p "$SDK/cmdline-tools"
if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  TMP="$(mktemp -d)"
  curl -fL "https://dl.google.com/android/repository/$CMDLINE_ZIP" -o "$TMP/cmdline.zip"
  unzip -q "$TMP/cmdline.zip" -d "$TMP"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$TMP/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$TMP"
fi
export ANDROID_HOME="$SDK"
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}"
export PATH="$JAVA_HOME/bin:$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"
yes | sdkmanager --licenses >/dev/null 2>&1 || true
sdkmanager "platform-tools" "platforms;$PLATAFORMA" "build-tools;$BUILD_TOOLS" "ndk;$NDK" "cmake;$CMAKE"
ok "Android SDK pronto"

passo "4/8 Variáveis de ambiente (~/.bashrc)"
MARCA="# >>> custodia ambiente >>>"
if ! grep -qF "$MARCA" "$HOME/.bashrc" 2>/dev/null; then
  {
    echo "$MARCA"
    echo "export ANDROID_HOME=\"$SDK\""
    echo "export JAVA_HOME=\"$JAVA_HOME\""
    echo 'export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"'
    echo "# <<< custodia ambiente <<<"
  } >> "$HOME/.bashrc"
  ok "Variáveis gravadas no ~/.bashrc (abra um terminal novo ou rode: source ~/.bashrc)"
else
  ok "Variáveis já estavam no ~/.bashrc"
fi

passo "5/8 Celular por USB (adb) e monitoramento de arquivos"
if ! id -nG "$USER" | grep -qw plugdev; then
  sudo usermod -aG plugdev "$USER" || true
  echo "Você foi adicionado ao grupo plugdev: saia da sessão e entre de novo para valer."
fi
sudo apt-get install -y android-sdk-platform-tools-common >/dev/null 2>&1 || true
if ! grep -qs 'fs.inotify.max_user_watches' /etc/sysctl.d/99-custodia.conf 2>/dev/null; then
  echo 'fs.inotify.max_user_watches=524288' | sudo tee /etc/sysctl.d/99-custodia.conf >/dev/null
  sudo sysctl --system >/dev/null 2>&1 || true
fi
ok "adb e inotify configurados"

passo "6/8 Dependências do projeto (app)"
sed -i 's/\r$//' scripts/linux/*.sh android/gradlew 2>/dev/null || true
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
chmod +x android/gradlew scripts/linux/*.sh 2>/dev/null || true
ok "Dependências do app instaladas"

passo "7/8 Servidor de sincronização (backend)"
if [ -d backend ]; then
  (cd backend && { if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi; } && npm run build)
  ok "Backend instalado e compilado"
else
  echo "(pasta backend não encontrada, pulando)"
fi

if [ "$EMULADOR" -eq 1 ]; then
  passo "Emulador Android (opcional)"
  sudo apt-get install -y qemu-kvm libvirt-daemon-system bridge-utils >/dev/null 2>&1 || true
  sudo adduser "$USER" kvm >/dev/null 2>&1 || true
  IMG="system-images;android-36;google_apis;x86_64"
  sdkmanager "emulator" "$IMG"
  echo no | avdmanager create avd -n custodia -k "$IMG" --force >/dev/null
  ok "AVD 'custodia' criado (rode scripts/linux/rodar-no-emulador.sh). Saia e entre na sessão para o grupo kvm valer."
fi

passo "8/8 Conferência final"
echo "Java:   $(java -version 2>&1 | head -1)"
echo "Node:   $(node -v)"
echo "SDK:    $ANDROID_HOME"
echo "adb:    $(adb version 2>/dev/null | head -1)"
if [ "$VERIFICAR" -eq 1 ]; then
  bash scripts/linux/verificar.sh
fi

echo
echo "Tudo pronto. Próximos passos:"
echo "  bash scripts/linux/gerar-apk.sh           # gera o APK"
echo "  bash scripts/linux/instalar-no-celular.sh # instala no celular conectado por USB (depuração USB ligada)"
echo "  bash scripts/linux/rodar-no-celular.sh    # desenvolvimento com Metro e recarga rápida"
echo "Se o celular não aparecer no adb, saia da sessão e entre de novo (grupo plugdev) e rode: adb devices"
