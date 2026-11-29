# Custódia Sync (backend das US-2.06, 3.01, 3.12 e dados públicos)

Servidor Node.js (Express + SQLite) que guarda **só blocos cifrados** para a sincronização entre aparelhos.
A fusão dos dados (CRDT: LWW-Map por campo com relógio lógico híbrido e lápides) acontece nos aparelhos; o
servidor não tem a chave, não decifra nada e nunca recebe a senha mestra, a DEK nem a chave de sincronização.

Na Sprint 3 ele também guarda as chaves públicas X25519, os pacotes cifrados de compartilhamento (até 24 h) e de
acesso de emergência (carência de 24 h contada no servidor) e publica a base de domínios e as regras de senha.

## Rodar no PC

Requer Node 20 ou mais novo.

```bash
cd backend
npm install
npm run dev        # desenvolvimento (ts-node), porta 3000
npm test           # testes (supertest + servidor real em porta efêmera)
npm start          # compila (tsc) e roda dist/server.js
npm run build      # só compila para dist/
npm run typecheck  # só confere os tipos
```

Teste rápido: `curl http://localhost:3000/api/health` deve responder `{"status":"ok",...}`. No Windows, abrir o
endereço no navegador também serve.

O banco fica no arquivo `custodia-sync.sqlite`, na pasta em que o servidor foi iniciado. Para começar do zero, pare
o servidor e apague esse arquivo: na próxima sincronização o app percebe que o servidor foi recriado (o `epoch`
muda) e reenvia tudo.

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `3000` | Porta HTTP (escuta em `0.0.0.0`) |
| `CUSTODIA_DB` | `custodia-sync.sqlite` | Arquivo do banco |
| `JWT_SECRET` | aleatório a cada subida | Obrigatório em produção (`NODE_ENV=production`, 32+ caracteres). Sem ele, reiniciar o servidor derruba os tokens, e o app entra de novo sozinho |
| `TOKEN_TTL_SECONDS` | `900` | Vida do token de sessão |
| `TRUST_PROXY` | desligado | `1` atrás de proxy reverso (rate limit pelo IP real) |
| `MAX_DOCS_PER_ACCOUNT`, `MAX_BYTES_PER_ACCOUNT`, `MAX_DEVICES_PER_ACCOUNT` | 10000, 104857600 (100 MB), 20 | Cotas |
| `RATE_LOGIN_PER_15MIN`, `RATE_REGISTER_PER_HOUR`, `RATE_API_PER_MIN` | 20, 10, 600 | Rate limit por IP |

Exemplo com outra porta: `PORT=4000 npm run dev` (Linux) ou `set PORT=4000 && npm run dev` (Prompt do Windows).

## Conectar o app

No app: **Ajustes › Sincronização entre aparelhos**.

| Onde o app está | Endereço |
|---|---|
| Emulador Android | `http://10.0.2.2:3000` (já é o padrão; `10.0.2.2` é o PC visto de dentro do emulador) |
| Celular com o app debug (`rodar-no-celular`) | `http://IP-do-PC:3000` (ex.: `http://192.168.0.10:3000`), com PC e celular na mesma rede Wi-Fi. Veja o IP com `ipconfig` ou `ip addr` e libere a porta 3000 no firewall do PC |
| Celular com o APK de release (`instalar-no-celular`) | Pelo cabo: `adb reverse tcp:3000 tcp:3000` no PC e `http://localhost:3000` no app. O APK de release só deixa o Android usar HTTP para `10.0.2.2`, `localhost` e `127.0.0.1` (`network_security_config.xml`) |
| Servidor na internet | Só **HTTPS** (servidor atrás de um proxy com TLS e `TRUST_PROXY=1`) |

O app recusa HTTP para endereços públicos e mostra um aviso quando o HTTP é local.

Primeiro aparelho: **Criar conta de sincronização** → aparece o código de pareamento (56 caracteres).
Outro aparelho: digite ou cole o código em **Código de pareamento** → **Parear este aparelho**.

## Contrato da API

Todas as rotas aceitam e devolvem JSON. Requisições com cabeçalho `Origin` (navegador) são recusadas (CORS fechado).

| Rota | Autenticação | Descrição |
|---|---|---|
| `GET /api/health` | — | `{ status: "ok", app, version }` |
| `POST /api/auth/register` | — | `{ accountId (32 hex), authSecret (64 hex) }` → 201; 409 se já existe |
| `POST /api/auth/login` | — | `{ accountId, authSecret, device: { id, name } }` → `{ token, expiresIn }` |
| `DELETE /api/auth/account` | Bearer | Apaga a conta, os aparelhos e todos os blocos |
| `GET /api/devices` | Bearer | `{ devices: [{ id, name, createdAt, lastSeenAt, current }] }` |
| `DELETE /api/devices/:id` | Bearer | Revoga o aparelho (o token dele cai na hora) |
| `POST /api/sync/push` | Bearer | `{ changes: [{ collection, id, hlc, ciphertext, baseSeq }] }` → `{ accepted, conflicts, rejected }` |
| `GET /api/sync/pull?since=N&limit=M` | Bearer | `{ changes: [{ collection, id, hlc, ciphertext, seq }], cursor, hasMore, latest, epoch }` |
| `GET /api/sync/status` | Bearer | Uso da conta, `latest`, `epoch` e limites |
| `PUT /api/keys/me` | Bearer | Publica a chave pública X25519 da conta |
| `GET /api/keys/:accountId` | Bearer | Chave pública de outra conta (para cifrar o compartilhamento) |
| `POST /api/shares` | Bearer | Guarda um pacote cifrado para um destinatário, com validade de até 24 h |
| `GET /api/shares` | Bearer | Pacotes enviados e recebidos (sem o conteúdo) |
| `GET /api/shares/:id` | Bearer | Pacote, só para o destinatário e dentro da validade |
| `DELETE /api/shares/:id` | Bearer | Revoga (remetente) ou descarta (destinatário) |
| `PUT /api/emergency/grants` | Bearer | Dono cria ou atualiza o acesso de um contato com o pacote cifrado |
| `GET /api/emergency/grants` | Bearer | Acessos que o dono concedeu e os pedidos em aberto |
| `GET /api/emergency/incoming` | Bearer | Acessos que o contato recebeu |
| `POST /api/emergency/grants/:id/request` | Bearer | Contato pede acesso: começa a carência |
| `POST /api/emergency/grants/:id/deny` | Bearer | Dono nega o pedido |
| `GET /api/emergency/grants/:id/package` | Bearer | Pacote para o contato, só depois da carência e sem negação |
| `DELETE /api/emergency/grants/:id` | Bearer | Revoga o acesso |
| `POST /api/generator/password` | Bearer | Senha gerada com `crypto.randomInt` (opcional; o app gera no aparelho por padrão) |
| `GET /api/public/domains` | — | Base pública de domínios e categorias, com versão |
| `GET /api/public/password-rules` | — | Regras de senha dos sites (formato `password-rules`), com versão |

- `accountId` e `authSecret` saem de HKDF-SHA256 da chave de sincronização no aparelho; o servidor guarda
  `scrypt(authSecret)`. Coleções aceitas: `credentials`, `folders`, `notes`, `forms`, `sshKeys`, `prefs`.
- **Concorrência otimista**: `baseSeq` é a versão do documento que o aparelho já fundiu. Se o documento mudou no
  servidor desde então, ele volta em `conflicts`; o aparelho faz pull, funde (CRDT) e reenvia. Nenhum envio
  sobrescreve outro às cegas.
- `epoch` identifica a conta neste banco; se mudar (servidor recriado), o app reenvia tudo.
- Limites: 1 MB por bloco, 200 mudanças por push, página de pull de até 500 itens / 4 MB, corpo de 16 KB fora do push.

## Segurança

- **Zero-knowledge:** o servidor só vê `ciphertext`, o HLC e a ordem das mudanças. O teste
  `crdt.integration.test.ts` procura títulos, usuários e senhas no banco do servidor e não acha.
- **Login:** o segredo tem 256 bits (HKDF da chave de sync) e é guardado com `scrypt` e sal. Conta inexistente e
  segredo errado dão a mesma resposta, para ninguém descobrir quais contas existem.
- **Token:** JWT HS256 de 15 min, com audiência própria e ligado ao aparelho. Revogar o aparelho derruba o token
  na hora.
- **Isolamento:** cada consulta é filtrada pela conta do token; uma conta não lê, não sobrescreve e não revoga nada
  de outra.
- **Abuso:** rate limit por IP no login, no cadastro e na API; cotas de documentos, bytes e aparelhos por conta;
  limites de corpo; `helmet`; CORS fechado.

## Estrutura

| Arquivo | Conteúdo |
|---|---|
| `src/server.ts` | Sobe o servidor |
| `src/app.ts` | Express, `helmet`, CORS fechado, rate limit, limites de corpo e rotas |
| `src/config.ts` | Variáveis de ambiente (validadas na subida) e limites |
| `src/secrets.ts` | `scrypt` e comparação em tempo constante |
| `src/db.ts` | SQLite: `accounts`, `devices`, `docs` e a migração do `epoch` |
| `src/validate.ts` | Validação dos campos recebidos |
| `src/routes/auth.ts`, `devices.ts`, `sync.ts` | Cadastro e login, aparelhos, push/pull/status |
| `src/routes/keys.ts`, `shares.ts`, `emergency.ts` | Chaves públicas, compartilhamento e acesso de emergência |
| `src/routes/generator.ts`, `publicData.ts`, `src/data/` | Gerador no servidor, base de domínios e regras de senha |
| `scripts/update-domains.ts` | `npm run domains:update`: atualiza a base de domínios |

## Testes

`npm test` roda 55 testes em 7 arquivos:

| Arquivo | O que cobre |
|---|---|
| `auth.test.ts` | Configuração (`JWT_SECRET` em produção), `scrypt`, cadastro, login sem enumeração, JWT (ausente, adulterado, de outra audiência, expirado), CORS fechado, erros 400/404/413, apagar a conta, rate limit, aparelhos (limite, revogação, isolamento) |
| `sync.test.ts` | Push e pull, validação dos campos, paginação pelo cursor, cotas, isolamento, envios concorrentes do mesmo documento (um aceito, o outro em conflito), muitos envios em paralelo, migração do `epoch` |
| `crdt.integration.test.ts` | O CRDT do app contra o servidor real numa porta efêmera: três aparelhos offline em todas as ordens, dois sincronizando ao mesmo tempo, exclusão × edição, relógio atrasado 2 h, servidor sem dados legíveis e `epoch` no pull |
| `keys.test.ts` | Publicar e ler chave pública, formato inválido, isolamento |
| `shares.test.ts` | Envio, leitura só pelo destinatário, validade máxima de 24 h, expiração, revogação, servidor sem dados legíveis |
| `emergency.test.ts` | Relógio controlado: pacote negado antes de 24 h e liberado depois, negação do dono, revogação, zero-knowledge |
| `generator-public.test.ts` | Gerador no servidor (tamanho, conjuntos, limites) e as rotas públicas de domínios e regras |
