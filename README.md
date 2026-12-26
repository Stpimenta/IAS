# IAS — IBPV Alarm System (v2)

Sistema de controle e monitoramento do alarme da IBPV em tempo real, projetado para rodar em **container único Docker** em Raspberry Pi (`linux/arm64` e `linux/amd64`).

## Visão Geral

- **Backend:** Node.js 22, TypeScript, Hono (`@hono/node-server`) e Zod (Clean Architecture + Pure DI).
- **Frontend:** React + Vite servido pelo próprio backend em produção, com tokens visuais centralizados e CSS Modules isolados.
- **Persistência:** SQLite (`better-sqlite3` em modo WAL) com migrações SQL versionadas em `migrations/`.
- **Mensageria interna & tempo real:** cliente MQTT (`mqtt.js`) acoplado a uma fila FIFO em memória e sincronização em tempo real via Server-Sent Events (SSE).

---

## Protocolo de Comunicação

O navegador **nunca** se conecta diretamente ao broker MQTT. Toda comunicação com o controlador físico (ESP-01) fica isolada no servidor backend.

### 1. Broker MQTT e Tópicos do ESP-01 (contrato congelado)
- **Broker:** TCP na porta `1883` (`MQTT_BROKER_URL`), QoS `0` e `retain: false`.
- **Tópico de publicação (`<ESP_ID>/reciver`):** comandos enviados pelo backend ao ESP-01 (o typo `reciver` faz parte do firmware congelado do ESP-01):
  - `PULSE/<ms>`: aciona o pulso físico de arme/desarme (padrão `1000` ms).
  - `STATE`: consulta o estado atual do alarme.
- **Tópico de escuta (`<ESP_ID>/sender`):** eventos e confirmações publicados pelo ESP-01:
  - `TRUE` / `FALSE`: resposta de estado ligado/desligado.
  - `ALARM_ON` / `ALARM_OFF`: mudança de estado detectada/confirmada pelo ESP.
  - `<ms> MS PULSE`: confirmação imediata recebida antes do pulso físico.

### 2. Fila FIFO e Concorrência
- Comandos de **armar** e **desarmar** entram em uma fila FIFO *single-consumer* em memória (**concorrência `1`**), evitando comandos simultâneos e corrida entre dispositivos.
- Antes de pulsar o relé, o coordenador executa **check-before-pulse** (só envia `PULSE/<ms>` se o estado atual divergir do estado desejado).
- Comandos antigos expiram por **TTL** (`COMMAND_TTL_MS`), aguardam confirmação do ESP dentro do **timeout** (`COMMAND_TIMEOUT_MS`) e aplicam **cooldown** (`COMMAND_COOLDOWN_MS`) em caso de timeout.
- Mudanças no ESP sem comando pendente são registradas no histórico com origem física (**Chave física**).

### 3. Sincronização em Tempo Real (SSE) e Saúde do ESP
- Clientes autenticados mantêm um canal **SSE** aberto em `GET /api/events`, recebendo instantaneamente alterações de estado, progresso da fila e status de conexão.
- O backend envia `STATE` periodicamente (`ESP_POLL_INTERVAL_MS`, padrão `30s`). Se o ESP ficar sem responder além de `ESP_OFFLINE_THRESHOLD_MS` (padrão `90s`), o painel sinaliza **ESP Offline**.

---

## Autenticação

O IAS mantém a **`ibpvApi`** como autenticador central e protege o navegador com **sessão opaca no SQLite**:

1. **Validação na `ibpvApi`:** no login (`POST /api/auth/login`), o backend envia credenciais para `POST {IBPV_API_ENDPOINT}/Login`, valida a permissão `alarmAuth === 'True'` e a expiração no payload do JWT e consulta `GET {IBPV_API_ENDPOINT}/Usuario/{id}` para sincronizar o usuário local (`users`) no SQLite.
2. **Sessão Opaca (`HttpOnly`):** o JWT externo **não** é exposto ao navegador. O servidor gera um token aleatório de 256 bits, grava apenas seu hash HMAC-SHA-256 (`SESSION_SECRET`) na tabela `sessions` e devolve o cookie `ias_session` (`HttpOnly`, `SameSite=Lax` e `Secure` quando `COOKIE_SECURE=true`).
3. **Expiração e Revogação:** a sessão possui janela deslizante por inatividade (`SESSION_INACTIVITY_HOURS`, padrão `12h`) e é revogada imediatamente no banco ao clicar em **Sair** (`POST /api/auth/logout`).
4. **Rotas protegidas:** todas as rotas operacionais (`/api/alarm/*`, `/api/events`, `/api/history`, `/api/debug/*`) exigem sessão válida via middleware e retornam `401` quando não autenticadas.

---

## Execução Local e Deploy

### Desenvolvimento local
1. Copie `.env.example` para `.env` e ajuste `MQTT_BROKER_URL`, `IBPV_API_ENDPOINT` e `SESSION_SECRET`.
2. Instale as dependências e inicie o servidor + frontend em modo desenvolvimento:
   ```bash
   npm install
   npm run dev
   ```
3. Antes de qualquer merge/deploy, valide o portão obrigatório:
   ```bash
   npm run typecheck && npm test && npm run build
   ```

### Deploy via Docker / Portainer
- O workflow `.github/workflows/docker-publish.yml` valida `typecheck`, testes e `build` no push para `main` e publica a imagem multi-arquitetura `ghcr.io/stpimenta/ias:latest` (`linux/amd64` e `linux/arm64`).
- Para subir no Raspberry Pi via Portainer, utilize [docker-compose.portainer.yml](./docker-compose.portainer.yml) como referência de variáveis de ambiente e volume persistente (`/data/ias.db`).

---

## Documentação Técnica

- [Instruções e regras para agentes](./AGENTS.md)
- [Contexto do projeto e integrações](./doc/PROJECT.md)
- [Arquitetura e camadas](./doc/ARCHITECTURE.md)
- [Decisões de stack](./doc/STACK.md)
- [Sistema de design](./doc/DESIGN.md)
- [Roadmap e etapas (TODO)](./doc/TODO.md)
