# Custódia Connect (extensão de navegador)

Extensão Manifest V3 para Chrome, Edge e Firefox (128+) que preenche logins com o cofre do app Custódia que está
no celular (US-2.23). As senhas nunca ficam guardadas na extensão: cada uma é pedida ao celular na hora, viaja
cifrada e só sai do cofre depois que o usuário toca em **Permitir** no celular.

## Como conectar

1. No celular: **Ajustes › Extensão de navegador** › ligue **Permitir conexão da extensão**.
2. Escolha o caminho:
   - **Cabo USB** (padrão, o servidor do celular escuta só em `127.0.0.1`): no computador, rode
     `adb forward tcp:17865 tcp:17865` e use o endereço `127.0.0.1:17865`;
   - **Rede Wi-Fi**: ligue **Aceitar conexões da rede Wi-Fi** no app e use o IP mostrado lá (ex.: `192.168.0.10:17865`).
     A extensão pede permissão para esse endereço na hora de parear.
3. No celular, toque em **Parear nova extensão** (abre uma janela de 2 minutos).
4. Nas opções da extensão, digite o endereço e clique em **Parear**. A extensão mostra um código de 6 dígitos; o
   celular mostra o código dele. Se forem iguais, toque em **Permitir** no celular.

## Instalação (modo desenvolvedor)

- **Chrome/Edge:** `chrome://extensions` › *Modo do desenvolvedor* › *Carregar sem compactação* › esta pasta.
- **Firefox:** `about:debugging` › *Este Firefox* › *Carregar extensão temporária* › `manifest.json`.

## Protocolo (versão 1)

| Etapa | Mensagem |
|---|---|
| `POST /v1/pair/start` | `{ v, name, commit = SHA-256("custodia-bridge-v1\|commit" ‖ pkE ‖ nE) }` → `{ pairId, pk: pkP, nonce: nP }` |
| `POST /v1/pair/finish` | `{ pairId, pk: pkE, nonce: nE }` → (espera o "Permitir") → `{ sid, expiresAt, proof }` |
| `POST /v1/rpc` | `{ sid, iv, ct }`, com `ct = AES-256-GCM(chave, iv, {op, url, credentialId, ts, nonce})` |
| `GET /v1/status` | `{ app, v, pairing }` (sem dados do cofre) |

- **Código de 6 dígitos** = `SHA-256("…|sas" ‖ pkE ‖ pkP ‖ nE ‖ nP) mod 10⁶`. Ele não é um segredo digitado: é
  calculado dos dois lados e comparado pelo usuário. Como a extensão se compromete com a sua chave antes de ver a
  do celular, um intermediário na rede acerta o código com chance de 1 em 1 milhão, e cada tentativa exige um
  toque no celular dentro da janela de 2 minutos (no máximo 5 tentativas por janela).
- **Chave da sessão** = HKDF-SHA256(ECDH P-256, sal = `nE ‖ nP`, info = `custodia-bridge-v1|key`). P-256 porque é a
  curva disponível no Web Crypto de todos os navegadores e no `KeyAgreement` do Android (X25519 ainda não está em
  todos). O app prova que tem a mesma chave com `HMAC(chave, "…|paired|sid|expiresAt")`.
- **Pedidos**: dado associado `custodia-bridge-v1|req|sid` (respostas: `…|res|sid`), horário em ±60 s, nonce de uso
  único e a resposta repete o nonce do pedido (`re`). Operações: `ping`, `list` (logins do site, sem senhas),
  `get` (senha de um login, com "Permitir" no celular) e `revoke` (desconectar).
- No celular valem as mesmas regras do preenchimento automático: correspondência do site (com subdomínios e
  domínios associados), anti-phishing, credencial inativa e regra da pasta "não preencher".
- A chave AES fica no IndexedDB como `CryptoKey` **não exportável**; a sessão vence em 7 dias e pode ser revogada
  no celular (Sessões ativas) ou pela extensão (Desconectar).

O mesmo protocolo está em `src/services/BridgeProtocol.ts` (app) e em `protocol.js` (extensão); o teste
`src/__tests__/integracao-extensao.test.ts` pareia o `protocol.js` real com o serviço do app.

## Arquivos

| Arquivo | Função |
|---|---|
| `protocol.js` | Criptografia do protocolo (Web Crypto, sem dependências) |
| `bridge.js` | Cliente: endereço, sessão no IndexedDB, HTTP com timeout |
| `background.js` | Service worker: pedidos ao app, preenchimento da aba e limpeza da área de transferência |
| `popup.*` | Logins do site atual (sem senhas); Preencher/Copiar pedem a senha ao celular |
| `options.*` | Endereço do celular, pareamento, teste e desconexão |
| `offscreen.*` | Documento offscreen (Chrome) que limpa a área de transferência 30 s depois de copiar |

## Permissões

`storage` (endereço), `activeTab` + `scripting` (preencher só a aba em que o usuário clicou, sem script fixo em todas
as páginas), `clipboardWrite` (copiar senha), `alarms` + `offscreen` (limpar a senha copiada com o popup fechado),
`host_permissions` para `127.0.0.1:17865` e, opcional, o IP do celular na rede Wi-Fi.

## Limitações

- O servidor do celular é HTTP sem TLS: a proteção é a cifra de ponta a ponta do próprio protocolo.
- No modo Wi-Fi, qualquer aparelho da rede consegue *tentar* parear ou derrubar uma tentativa em andamento (negação
  de serviço); não consegue ler nem forjar mensagens.
- Pareamento por QR Code não foi feito: a extensão não tem leitor de QR sem bibliotecas externas, e a comparação de
  código cumpre o mesmo papel de autenticar a chave.
