# Custódia

Gerenciador de senhas para Android feito em React Native. As senhas ficam num banco cifrado no próprio celular
(SQLCipher) e a chave é protegida pelo Android Keystore. O cofre só é decifrado no celular: o servidor de sincronização recebe apenas dados cifrados e a extensão de navegador pede ao celular uma senha por vez, por canal cifrado.

Projeto da disciplina de Dispositivos Móveis. Esta é a versão final, da Sprint 3 (0.3.0, pacote `com.custodia.sprint3`).

## O que o app faz

**Cofre (Sprint 1)**

- Senha mestra com medidor de força e bloqueio depois de várias tentativas erradas
- Desbloqueio por digital/rosto, com a senha mestra como alternativa
- Cadastro de senhas com categorias, pastas, favoritos, campos extras e ícone de cada site
- Histórico de alterações de cada senha, com opção de voltar uma versão
- Gerador de senhas configurável e busca com operadores (`gmail OR banco`, `-antigo`, `usuario:lucas`)
- Tela de saúde das senhas (fracas, curtas e repetidas)
- Área de transferência limpa sozinha 30 s depois de copiar
- Bloqueio automático por inatividade, ao sair do app, no bolso e com a tela virada para baixo
- Teclado próprio com teclas embaralhadas, recuperação por código, frase ou perguntas, e verificação de integridade

**Novidades da Sprint 2**

- Preenchimento automático de logins, cartões e endereços em outros apps e navegadores, com verificação do site
  contra phishing antes de preencher, e sites e apps associados a cada credencial
- Arrastar a senha para outro app em tela dividida
- Extensão de navegador (Chrome, Edge e Firefox) que pede as senhas ao celular
- Notas seguras com anexos e formulários (cartões, endereços com busca de CEP, identidades)
- Importação de CSV/JSON (Custódia, Bitwarden, Chrome, Edge, LastPass, 1Password, Firefox e KeePass), importação por
  foto (OCR) e por captura de tela, exportação cifrada e inventário sem senhas
- Backup cifrado automático a cada 7 dias, local e no Google Drive, com restauração
- Sincronização entre aparelhos por um servidor próprio (`backend/`), cifrada de ponta a ponta
- Central de segurança: vazamentos (Have I Been Pwned), senhas de dicionário, duplicadas, risco, estatísticas,
  senhas antigas e vencidas, alertas e histórico de acessos
- Validade da credencial, contador de uso e as últimas 10 senhas de cada registro
- Verificação em duas etapas (TOTP com QR Code) para abrir o cofre
- Recuperação que troca a chave do cofre
- Regras de segurança por pasta e perfis pessoal e profissional, cada um com o seu cofre
- Exclusão segura (os dados apagados são sobrescritos)

**Novidades da Sprint 3**

- Desbloqueio pelo rosto: rosto de classe forte como a digital (Modo A) e, nos aparelhos que só têm rosto de classe
  fraca, uma sessão curta aberta pelo rosto depois da senha mestra (Modo B, desligado por padrão)
- Autenticador: código TOTP em cada credencial, lido por QR Code pela câmera ou da galeria
- Chave física FIDO U2F (NFC ou USB) como segundo fator para abrir o cofre
- Compartilhar uma credencial por link temporário (até 24 h, cifrado para a chave pública de quem recebe), por
  proximidade via Bluetooth ou pelo Signal
- Acesso de emergência: um contato de confiança pede acesso e recebe o pacote depois de 24 h se você não negar
- Chaves SSH (Ed25519 e RSA), geradas ou importadas, com impressão digital
- Alias de e-mail (SimpleLogin, addy.io) e sugestão de nome de usuário
- Rotação assistida de senhas e alerta quando a política de senha de um site muda
- Registro de auditoria imutável e assinado, com exportação em PDF
- Relatórios semanais e mensais e PDF protegido por senha de uma pasta
- Bloqueio por local (Wi-Fi ou área), dicas de segurança e notícias por RSS
- Ícone do app e cores das pastas personalizáveis
- Restaurar o backup num aparelho novo, copiar uma credencial para outro perfil, proteção contra capturas de tela,
  verificação de vazamento por e-mail e lembretes com o app fechado

## Tecnologias

React Native 0.87 com TypeScript, React Navigation, op-sqlite com SQLCipher, @noble/ciphers e @noble/hashes
(AES-256-GCM, PBKDF2 e HKDF), @noble/curves (X25519, Ed25519 e P-256) e módulos nativos em Kotlin para Keystore, biometria, área de transferência, sensores,
serviço de acessibilidade, OCR (Tesseract), backup, Google Drive, QR Code (ZXing), chave FIDO (NFC/USB), Bluetooth,
PDF (pdfbox-android) e lembretes (WorkManager). O servidor de sincronização é Node.js com Express e
SQLite, e a extensão é Manifest V3. Testes com Jest.

## Pré-requisitos

- Node.js 22 ou mais novo (o servidor de sincronização aceita 20+)
- JDK 17 ou mais novo (o que vem com o Android Studio serve)
- Android SDK com Platform 37, Build-Tools 37, NDK 27.1.12297006, CMake e Platform-Tools. O mais fácil é instalar
  o Android Studio e marcar esses itens no SDK Manager.
- Celular com Android 8 ou mais novo, 64 bits

Os scripts acham o SDK e o JDK nos lugares padrão (`%LOCALAPPDATA%\Android\Sdk` no Windows, `~/Android/Sdk` no
Linux). Se estiverem em outro lugar, defina `ANDROID_HOME` e `JAVA_HOME`.

Depois de clonar, instale as dependências:

```bash
npm ci
```

Ou rode `scripts\windows\instalar.bat` / `bash scripts/linux/instalar.sh`.

## Linux Mint: do zero até rodar

Atalho: dentro da pasta do projeto, `bash scripts/linux/configurar-do-zero.sh` faz tudo desta seção sozinho (pacotes, Java, Node, Android SDK, variáveis, dependências e testes). Os passos abaixo são o mesmo processo, feito à mão.

Passo a passo testado para o Linux Mint 21 ou 22 (e outros Ubuntu/Debian). Todos os comandos são no terminal.

### 1. Pacotes do sistema

```bash
sudo apt update
sudo apt install -y git curl unzip zip build-essential python3 openjdk-17-jdk adb
```

O `build-essential` e o `python3` são necessários para o `npm ci` compilar o `better-sqlite3` do servidor de
sincronização. O `adb` vem do pacote `adb` (android-tools).

### 2. Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v    # tem que mostrar v22 ou mais novo
```

### 3. Android SDK

O jeito mais simples é instalar o Android Studio (baixe o `.tar.gz` em https://developer.android.com/studio, extraia
em `/opt/android-studio` e rode `/opt/android-studio/bin/studio.sh`). No assistente de primeira execução ele baixa o SDK
em `~/Android/Sdk`. Depois, em **More Actions > SDK Manager**, marque:

- SDK Platforms: **Android 37** (e a 36)
- SDK Tools: **Android SDK Build-Tools 37**, **NDK (Side by side) 27.1.12297006**, **CMake** e **Platform-Tools**

Sem o Android Studio, dá para usar só as ferramentas de linha de comando
(https://developer.android.com/studio#command-line-tools-only):

```bash
mkdir -p ~/Android/Sdk/cmdline-tools
unzip commandlinetools-linux-*_latest.zip -d ~/Android/Sdk/cmdline-tools
mv ~/Android/Sdk/cmdline-tools/cmdline-tools ~/Android/Sdk/cmdline-tools/latest
export ANDROID_HOME=~/Android/Sdk
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
```

### 4. Variáveis de ambiente

Os scripts já procuram o SDK em `~/Android/Sdk` e o JDK do Android Studio em `/opt/android-studio/jbr`. Se você usou
outro lugar, ou instalou só o JDK do `apt`, deixe fixo no `~/.bashrc`:

```bash
echo 'export ANDROID_HOME=$HOME/Android/Sdk' >> ~/.bashrc
echo 'export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64' >> ~/.bashrc
echo 'export PATH=$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH' >> ~/.bashrc
source ~/.bashrc
java -version    # 17 ou mais novo
```

### 5. Baixar o projeto e instalar as dependências

Leve a pasta do projeto para o computador novo. Pode ser clonando o repositório (troque o endereço pelo do seu
repositório) ou copiando a pasta por pendrive ou zip, **sem** a pasta `node_modules`:

```bash
git clone ENDERECO_DO_REPOSITORIO custodia    # ou: unzip Custodia-Sprint03.zip -d custodia
cd custodia                                   # a pasta onde estão package.json, android/ e backend/
bash scripts/linux/instalar.sh      # npm ci + permissão de execução nos scripts
cd backend && npm ci && npm run build && cd ..
```

Se algum script reclamar de `bad interpreter` ou `\r`, o arquivo veio com final de linha do Windows. Corrija com
`sed -i 's/\r$//' scripts/linux/*.sh android/gradlew` e rode de novo.

### 6. Conferir que tudo está certo

```bash
bash scripts/linux/verificar.sh     # TypeScript + ESLint + Jest com cobertura
cd backend && npm test && cd ..      # testes do servidor de sincronização
```

### Espelhar a tela do celular (apresentação)

```bash
bash scripts/linux/espelhar-celular.sh           # abre a tela do celular numa janela (scrcpy, por USB)
bash scripts/linux/espelhar-celular.sh --gravar  # e grava um vídeo em ~/Vídeos
```

O `configurar-do-zero.sh` já instala o `scrcpy`. Se a janela não abrir, rode `adb devices`: o celular tem que
aparecer como `device`. No Windows use `scripts\windows\espelhar-celular.bat`. A lista do que há de novo na sprint para
mostrar está em `docs/NOVIDADES-SPRINT-03.txt`.

### 7. Gerar o APK e instalar no celular

```bash
bash scripts/linux/gerar-apk.sh             # gera dist/custodia.apk (a primeira vez leva de 10 a 20 min)
bash scripts/linux/instalar-no-celular.sh   # instala pelo cabo USB
```

Para o celular aparecer no `adb`, ative a **Depuração USB** (veja "Preparar o celular" abaixo) e deixe seu usuário no
grupo `plugdev`:

```bash
sudo usermod -aG plugdev $USER      # saia da sessão e entre de novo
adb kill-server && adb devices      # o celular tem que aparecer como "device"
```

Se aparecer `unauthorized`, olhe a tela do celular e aceite "Permitir depuração USB". Se aparecer `no permissions`,
falta a regra udev: `sudo apt install android-sdk-platform-tools-common` e troque o cabo de porta.

### 8. Modo de desenvolvimento e servidor de sincronização

```bash
bash scripts/linux/rodar-no-celular.sh      # Metro na porta 8082 + app debug no celular
cd backend && npm run dev                   # servidor de sincronização na porta 3000
```

Se o Metro avisar `ENOSPC` ou "watchers", aumente o limite de arquivos observados:

```bash
echo 'fs.inotify.max_user_watches=524288' | sudo tee -a /etc/sysctl.conf && sudo sysctl -p
```

Para o celular alcançar o servidor pelo Wi-Fi, libere a porta se o firewall estiver ligado
(`sudo ufw allow 3000/tcp`), ou use o cabo com `adb reverse tcp:3000 tcp:3000`.

### 9. Emulador (opcional)

O emulador precisa de virtualização por hardware (KVM):

```bash
sudo apt install -y qemu-kvm cpu-checker
kvm-ok                                # tem que dizer "KVM acceleration can be used"
sudo adduser $USER kvm                # saia da sessão e entre de novo
```

Crie um dispositivo no Android Studio (**Device Manager > Create Device**, imagem x86_64 com Android 14 ou mais novo) e
rode `bash scripts/linux/rodar-no-emulador.sh`.

### 10. Extensão de navegador

No Firefox ou no Chrome/Chromium, abra a página de extensões, ligue o modo desenvolvedor e carregue a pasta
`browser-extension/` sem compactar. As instruções da conexão com o app estão na seção "Extensão de navegador".

## Rodando no celular

### Preparar o celular

1. Em Configurações > Sobre o telefone, toque 7 vezes em "Número da versão" para liberar as opções do desenvolvedor.
2. Em Opções do desenvolvedor, ative a "Depuração USB" (e a "Depuração sem fio", se quiser usar sem cabo).
3. Ligue o cabo e aceite o pedido de depuração que aparece no celular.
4. Confira com `adb devices`. O celular tem que aparecer como `device`.

No Windows alguns celulares precisam do driver USB do fabricante.

### Opção 1: instalar o APK

O APK de release já leva o JavaScript dentro, então depois de instalado o app funciona sem o PC.

| Windows | Linux |
|---|---|
| `scripts\windows\gerar-apk.bat` | `bash scripts/linux/gerar-apk.sh` |
| `scripts\windows\instalar-no-celular.bat` | `bash scripts/linux/instalar-no-celular.sh` |

O APK fica em `dist/custodia.apk`. A primeira compilação demora uns 10 a 20 minutos por causa do SQLCipher.
Também dá para copiar o arquivo para o celular e abrir ele por lá (o Android vai pedir para permitir apps de fontes
desconhecidas).

### Opção 2: modo de desenvolvimento (Metro no PC, app no celular)

Nesse modo o PC roda o Metro, que manda o código JavaScript para o app. Salvou um arquivo, o app recarrega.

| Windows | Linux |
|---|---|
| `scripts\windows\rodar-no-celular.bat` | `bash scripts/linux/rodar-no-celular.sh` |

O script abre o Metro numa janela separada (porta 8082), compila a versão debug, instala no celular e liga a
porta do celular à do PC pelo cabo (`adb reverse`). A janela do Metro tem que ficar aberta.

Fazendo na mão, em dois terminais:

```bash
npm start
npx react-native run-android --port 8082
```

Pelo Wi-Fi tem dois jeitos:

- **Depuração sem fio (Android 11+):** em Opções do desenvolvedor > Depuração sem fio, pareie com código. No PC rode
  `adb pair IP:PORTA` com o código e depois `adb connect IP:PORTA` (a porta de conexão é outra). Daí é só usar o
  `rodar-no-celular` normalmente.
- **Sem adb:** com o app debug já instalado e o `npm start` rodando, chacoalhe o celular para abrir o menu de
  desenvolvimento, toque em "Change Bundle Location" e coloque `IP_DO_PC:8082`. Na primeira vez o Windows pergunta se
  o Node pode usar a rede, permita em redes privadas.

Se o Metro não estiver rodando, o app debug usa o JavaScript que já vem dentro dele.

### Primeiro uso

Ao abrir, crie o cofre com uma senha mestra de pelo menos 12 caracteres, com maiúscula, minúscula, número e
símbolo. Anote o código de recuperação que aparece em seguida, ele só é mostrado uma vez. Depois disso dá para
gerar a frase de recuperação, definir as perguntas de segurança e ativar a biometria.

Em **Ajustes** ficam as novidades da Sprint 2: Verificação em duas etapas, Perfis, Preenchimento automático, Extensão
de navegador, Sincronização entre aparelhos, Importar e exportar e Backup. As seções abaixo explicam as que precisam
de preparo no PC ou no Android.

O app da Sprint 3 é instalado como `com.custodia.sprint3` e fica ao lado do da Sprint 1 (`com.custodia.sprint1`), com
cofres separados.

## Emulador e Android Studio

Para usar o emulador, rode `rodar-no-emulador` depois de gerar o APK.

No Android Studio, abra a pasta `android` (não a raiz do projeto), espere o Gradle sincronizar e clique em Run.
O `npm ci` tem que ter sido rodado antes, senão o sync falha. O script `abrir-no-android-studio` faz isso tudo.

A variante debug está com `debuggable false` no `android/app/build.gradle` porque com o app depurável a
criptografia fica muito lenta (o desbloqueio passa de 1 s para uns 17 s). Para usar breakpoints no Kotlin, troque
para `true`.

No emulador a digital é cadastrada em Settings > Security e simulada em Extended controls > Fingerprint. Os sensores
de proximidade e acelerômetro ficam em Extended controls > Virtual sensors.

## Servidor de sincronização (backend no PC)

A sincronização entre aparelhos usa o servidor de `backend/`. Ele guarda só blocos cifrados: não tem a chave e não
consegue ler nada. Sem ele, o app funciona normalmente, só não sincroniza.

```bash
cd backend
npm install
npm run dev        # porta 3000
```

Confira com `curl http://localhost:3000/api/health` (ou abrindo o endereço no navegador do PC). Os detalhes, as
variáveis de ambiente e a API estão em [`backend/README.md`](backend/README.md).

No app: **Ajustes › Sincronização entre aparelhos**, coloque o endereço do servidor e toque em **Criar conta de
sincronização**. No segundo aparelho, cole o código de pareamento e toque em **Parear este aparelho**.

| Onde o app está | Endereço do servidor |
|---|---|
| Emulador | `http://10.0.2.2:3000` (já é o padrão; `10.0.2.2` é o PC visto de dentro do emulador) |
| Celular com o app debug (`rodar-no-celular`) | `http://IP-do-PC:3000`, com o PC e o celular na mesma rede Wi-Fi (o IP sai do `ipconfig` no Windows ou do `ip addr` no Linux) |
| Celular com o APK de release (`instalar-no-celular`) | Ligue o cabo, rode `adb reverse tcp:3000 tcp:3000` no PC e use `http://localhost:3000`. O APK de release só aceita HTTP para `10.0.2.2`, `localhost` e `127.0.0.1` |
| Servidor na internet | Só `https://`, com o servidor atrás de um proxy com TLS |

Na primeira vez, o Windows pergunta se o Node pode usar a rede: permita em redes privadas. Se o celular não alcançar
o PC pelo Wi-Fi, libere a porta 3000 no firewall.

## Preenchimento automático

O preenchimento usa um serviço de acessibilidade do Android. Ele lê a tela em foco para achar os campos de login,
cartão e endereço e mostra o balão **Preencher com Custódia**. As senhas não ficam com o serviço: ao tocar no balão,
o Custódia abre, pede o desbloqueio, confere o endereço contra phishing e só então preenche a credencial escolhida.

1. No app, abra **Ajustes › Preenchimento automático** e toque em **Abrir configurações de acessibilidade**.
2. Entre em **Apps instalados** (ou **Serviços baixados**) › **Custódia — Preenchimento**.
3. Ative a chave e confirme em **Permitir**.

**Android 13 ou mais novo:** em apps instalados fora da Play Store (como o nosso APK), o Android bloqueia o serviço e
mostra **Configuração restrita**. Para liberar:

1. Na tela de Preenchimento automático do app, toque em **Abrir informações do app** (ou vá em Configurações › Apps ›
   Custódia).
2. Toque no menu **⋮** no canto superior e em **Permitir configurações restritas**. Confirme com o PIN.
3. Volte em Acessibilidade e ative o serviço.

O menu **⋮** só aparece depois de uma primeira tentativa de ativar o serviço. Quando o serviço está ligado, a tela do
app mostra "Serviço de acessibilidade ativo".

Para arrastar a senha para outro app, abra o Custódia e o outro app em tela dividida e segure o campo da senha no
detalhe da credencial.

## Google Drive (backup)

O backup automático funciona sem configuração nenhuma: ele grava na pasta privada do app ou na pasta que você
escolher em **Ajustes › Backup › Escolher pasta de destino**.

### Sem configurar nada: pelo seletor do Android

Em **Ajustes › Backup**, toque em **Salvar uma cópia em…**. O seletor de arquivos do Android abre, e nele dá para
escolher o Google Drive (se o app do Drive estiver instalado), um cartão SD ou outra pasta. A cópia vai já cifrada.

### Envio automático pela API do Drive

A opção **Enviar também ao Google Drive** usa a API do Drive com o escopo `drive.file` (o app só enxerga os arquivos
que ele mesmo criou). O Google exige um OAuth Client ID registrado para o pacote e a chave de assinatura do app. Sem
ele, o app mostra "Google Drive não configurado" e o backup local continua normal.

1. Pegue o SHA-1 da chave que assina o app (o APK de debug e o de release usam a mesma `debug.keystore`):

   ```bash
   keytool -list -v -keystore android/app/debug.keystore -storepass android
   ```

   O `keytool` vem com o JDK (no Windows, o do Android Studio fica em `C:\Program Files\Android\Android Studio\jbr\bin`).
   Copie a linha **SHA1**.
2. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto e ative a **Google Drive API**
   (APIs e serviços › Biblioteca).
3. Configure a **Tela de consentimento OAuth** como *Externo*, adicione o escopo
   `https://www.googleapis.com/auth/drive.file` e coloque a sua conta Google em **Usuários de teste**.
4. Em **Credenciais › Criar credenciais › ID do cliente OAuth**, escolha **Android**, informe o pacote
   `com.custodia.sprint3` e o SHA-1 do passo 1.
5. No app, ligue **Enviar também ao Google Drive** em **Ajustes › Backup** e escolha a conta.

Não é preciso mudar código: o Google reconhece o app pelo pacote e pelo SHA-1. Se a assinatura mudar (outra keystore),
registre o SHA-1 novo.

## Extensão de navegador

A extensão **Custódia Connect** fica em `browser-extension/` e funciona no Chrome, no Edge e no Firefox 128+. Ela não
guarda senhas: pede cada uma ao celular, por um canal cifrado, e você confirma no celular.

**Instalar:**

- **Chrome ou Edge:** abra `chrome://extensions` (ou `edge://extensions`), ligue o *Modo do desenvolvedor*, clique em
  *Carregar sem compactação* e escolha a pasta `browser-extension`.
- **Firefox:** abra `about:debugging`, vá em *Este Firefox* › *Carregar extensão temporária* e escolha o
  `browser-extension/manifest.json`. No Firefox ela some quando o navegador fecha.

**Conectar ao celular:**

1. No app: **Ajustes › Extensão de navegador** › ligue **Permitir conexão da extensão**.
2. Escolha o caminho:
   - **Cabo USB (ou emulador):** no PC, rode `adb forward tcp:17865 tcp:17865` e use `127.0.0.1:17865` na extensão.
   - **Wi-Fi:** ligue **Aceitar conexões da rede Wi-Fi** no app e use o IP que ele mostra (ex.: `192.168.0.10:17865`).
3. No app, toque em **Parear nova extensão**. Nas opções da extensão, digite o endereço e clique em **Parear**.
4. A extensão e o celular mostram um código de 6 dígitos. Se forem iguais, toque em **Permitir** no celular.

Depois disso, o ícone da extensão lista os logins do site aberto. **Preencher** ou **Copiar** pedem a senha ao
celular, que precisa estar com o cofre aberto. Mais detalhes e o protocolo em
[`browser-extension/README.md`](browser-extension/README.md).

## Testes

```bash
npm run verify        # TypeScript + ESLint + Jest
npm run test:coverage # testes com cobertura
cd backend && npm test   # testes do servidor de sincronização
```

O ESLint usa as regras do SonarJS. Os testes do cofre rodam com um SQLite de verdade em memória no lugar do
SQLCipher (`jest/opSqliteMock.js`), e a criptografia tem cobertura mínima de 80%. A importação é testada com arquivos
reais de cada gerenciador (`src/__tests__/fixtures/import/`), e a sincronização com o servidor de verdade rodando numa
porta temporária.

O Android Lint roda com `cd android && ./gradlew :app:lintDebug`.

## Estrutura

```
src/
  crypto/       AES-256-GCM, PBKDF2, HKDF, X25519/Ed25519 e a criptografia da sincronização
  db/           banco SQLCipher (um por perfil)
  native/       ponte com os módulos em Kotlin
  services/     regras do app (cofre, credenciais, segurança, importação, backup, preenchimento...)
    sync/       CRDT, motor e cliente HTTP da sincronização
    transfer/   CSV, formatos dos gerenciadores e arquivo cifrado
  screens/      telas
  components/   componentes de interface, teclado seguro, medidor de força, QR Code, OCR
  __tests__/    testes (e fixtures/ com os arquivos de importação)
android/app/src/main/java/com/custodia/
  modules/      módulos nativos (Keystore, sistema, arquivos, rede, notificações, importação, backup, OCR,
                preenchimento, arrastar, ponte da extensão, QR, FIDO, Bluetooth, PDF e lembretes)
  autofill/     serviço de acessibilidade do preenchimento automático
backend/        servidor de sincronização, compartilhamento, emergência e dados públicos (Node.js, Express, SQLite)
browser-extension/  extensão Custódia Connect (Manifest V3)
scripts/        instalar, verificar, gerar APK e rodar no celular ou no emulador (Windows e Linux)
```

## Problemas comuns

| Problema | Solução |
|---|---|
| `SDK location not found` | Rode o `gerar-apk` (ele cria o `android/local.properties`) ou defina `ANDROID_HOME` |
| Erro de NDK ou CMake | Instale o NDK 27.1.12297006 e o CMake no SDK Manager |
| `adb devices` vazio | Cabo só de carga, falta de driver ou depuração USB desligada |
| Tela vermelha "Could not connect to development server" | O Metro não está rodando ou o celular não alcança o PC. Rode `npm start` e, no cabo, `adb reverse tcp:8082 tcp:8082` |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Já tem uma versão assinada com outra chave. `adb uninstall com.custodia.sprint3` (apaga o cofre do aparelho) e instale de novo |
| Run do Studio falha em `packageDebug` | Build > Clean Project e rode de novo |
| Caminho muito longo no Windows | Deixe o projeto num caminho curto, tipo `C:\projetos\custodia` |
| "Sem conexão com o servidor" na sincronização | Confira se o `npm run dev` do `backend/` está rodando e o endereço da tabela de sincronização. No APK de release, use `adb reverse tcp:3000 tcp:3000` e `http://localhost:3000` |
| "Use HTTPS. HTTP só é aceito para 10.0.2.2…" | O app só aceita HTTP para o emulador, o `localhost` e IPs da rede local. Fora disso, use `https://` |
| "Configuração restrita" ao ativar o preenchimento | Android 13+: Configurações › Apps › Custódia › menu ⋮ › Permitir configurações restritas |
| "Google Drive não configurado" | Falta o OAuth Client ID (seção Google Drive) ou o SHA-1 registrado não é o da keystore que assinou o APK. Enquanto isso, use "Salvar uma cópia em…" |
| A extensão não conecta | O cofre precisa estar aberto e "Permitir conexão da extensão" ligado. No cabo, rode de novo o `adb forward tcp:17865 tcp:17865` (ele se perde ao desconectar) |
| O link de compartilhamento não abre o app | Abra o link no próprio celular com o Custódia instalado e o cofre aberto. O segredo fica depois do `#`: copie o link inteiro |
| "Ative o NFC" ao usar a chave física | Ligue o NFC nas configurações rápidas ou use a chave pelo USB-C |
| O rosto não aparece como opção | O aparelho só tem rosto de classe fraca: ligue "Desbloqueio pelo rosto (sessão curta)" em Ajustes › Segurança |
| Linux: `adb devices` mostra `no permissions` ou `unauthorized` | Entre no grupo `plugdev` (`sudo usermod -aG plugdev $USER`), reconecte o cabo, rode `adb kill-server` e aceite a depuração na tela do celular |
| Linux: `bad interpreter` ou `\r` ao rodar um `.sh` | Final de linha do Windows: `sed -i 's/\r$//' scripts/linux/*.sh android/gradlew` |
| Linux: `npm ci` falha no `better-sqlite3` | Falta `build-essential` e `python3`: `sudo apt install build-essential python3` |
| Linux: Metro com `ENOSPC` | Aumente `fs.inotify.max_user_watches` (seção "Linux Mint", passo 8) |
| Linux: emulador muito lento ou não abre | Falta o KVM: confira com `kvm-ok` e se seu usuário está no grupo `kvm` |
