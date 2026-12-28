# IAS — TODO (Ordem de Execução)

Siga rigorosamente a ordem das etapas abaixo. Não avance para a próxima etapa antes de validar os critérios de conclusão da etapa atual (incluindo testes automatizados).

---

## Etapa 1 — Ligar e desligar o alarme já com a fila de eventos

Objetivo: colocar o núcleo do sistema de pé com controle seguro via backend, fila FIFO, SQLite, logs/erros centralizados e interface básica em tempo real — **ainda sem depender de autenticação/agendamentos/mensageria**.

- [x] Inicializar estrutura do projeto (`package.json`, `tsconfig.json`, `vite.config.ts`, `Dockerfile`, `docker-compose.yml`, `.env.example`) conforme [STACK.md](./STACK.md) e [ARCHITECTURE.md](./ARCHITECTURE.md).
- [x] Criar camada `shared/`:
  - [x] Validação de variáveis de ambiente com Zod (`config.ts`).
  - [x] Validação centralizada com Zod (`parseInput`, conversão para `BusinessError`).
  - [x] Exceções tipadas (`BusinessError`, `InfrastructureError`), executor central de fronteira (`executeOperation` + `mapHttpError`).
  - [x] Logger estruturado JSON com redação de segredos/payloads brutos e cadeia limitada de causas.
- [x] Configurar SQLite (`better-sqlite3`, modo WAL) e runner de migrações SQL versionadas (`migrations/0001_init.sql`):
  - [x] Tabelas iniciais: `alarm_events` e `command_logs`.
- [x] Implementar módulo `alarm/`:
  - [x] Adaptador MQTT (`mqtt.js`) seguindo o contrato congelado do ESP-01 (`<ESP_ID>/reciver` e `<ESP_ID>/sender`, incluindo `STATE` a cada 30s e detecção de `esp_offline` após ~90s).
  - [x] Parser/validador das mensagens do ESP (`TRUE`, `FALSE`, `ALARM_ON`, `ALARM_OFF`).
  - [x] **Fila FIFO em memória** (*single-consumer*, concorrência `1`): TTL/expiração de comando velho, *check-before-pulse* (só pulsa se estado atual != desejado), *cooldown* pós-pulso, espera de confirmação (`ALARM_ON`/`ALARM_OFF` ou `STATE`) e registro do ciclo de vida em `command_logs`.
  - [x] Correlação de origem (`web`, `physical` / mudança externa quando não há intenção pendente).
  - [x] Broadcast de estado em tempo real via **SSE** (`/api/events`).
  - [x] Use cases (`ArmAlarm`, `DisarmAlarm`, `GetAlarmStatus`, `ListAlarmHistory`, `GetDebugDiagnostics`, `ProbeEspState`) + `composition.ts` + rotas finas (`/api/alarm/status`, `/api/alarm/arm`, `/api/alarm/disarm`, `/api/events`, `/api/history`, `/api/health`, `/api/debug/logs`, `/api/debug/esp-probe`).
- [x] Criar UI mínima e responsiva (React + Vite) para status ao vivo (Ligado / Desligado / ESP Offline), botão Armar/Desarmar com feedback da fila, histórico enxuto no formato tradicional (`Desenvolvedor ativou` / `Desenvolvedor desativou`), menu do usuário (`Logs` e `Sair`) e painel de depuração (`Logs`) com status SSE/MQTT/ESP, teste sob demanda com o ESP e eventos de fila/sistema.
- [x] Testes unitários e de integração da Etapa 1:
  - [x] Parser MQTT e correlação de origem.
  - [x] Fila FIFO (ordem, TTL, *check-before-pulse*, *cooldown*, timeout, confirmação).
  - [x] Validação, tradução de erros e mapeamento HTTP centralizados.
  - [x] Persistência em SQLite em memória.

---

## Etapa 2 — Autenticação (`ibpvApi` + Sessão Opaca no SQLite)

Objetivo: proteger todas as rotas do alarme mantendo a **`ibpvApi`** como autenticador (mesmo contrato já usado no legado PHP), porém substituindo o JWT exposto na sessão PHP por **sessão opaca no SQLite** com cookie `HttpOnly`.

- [x] Nova migração SQL (`migrations/0002_auth.sql`):
  - [x] Tabelas `users` (`id`, `external_id`, `email`, `name`, `created_at`, `updated_at`) e `sessions` (hash SHA-256 do token opaco, `expires_at`, `last_seen_at`, `revoked_at`).
- [x] Implementar módulo `auth/`:
  - [x] `ibpv.client.ts`: `POST {IBPV_API_ENDPOINT}/Login` (`{ gmail, senha }`) + `GET {IBPV_API_ENDPOINT}/Usuario/{id}` (`Authorization: Bearer <jwtToken>`) com validação Zod, timeout e `redirect: 'manual'`. Decodifica payload do JWT, valida `alarmAuth === 'True'`, `exp` e lê o ID na claim `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid`.
  - [x] Criptografia (`crypto.ts`): token opaco 256-bit e hash SHA-256 com `SESSION_SECRET`.
  - [x] Use cases:
    - [x] `Login`: autentica na `ibpvApi`, valida `alarmAuth === 'True'` e `exp`, consulta `/Usuario/{id}` para obter `nome`, cria/atualiza usuário local no SQLite e gera sessão opaca com cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
    - [x] `GetSession`: valida hash do token no SQLite, checa revogação e expiração por inatividade (12h), renova `last_seen_at` e retorna usuário autenticado.
    - [x] `Logout`: revoga a sessão imediatamente no SQLite e limpa o cookie.
  - [x] Middleware de sessão protegendo todas as rotas de alarme, SSE, histórico e diagnóstico (`/api/alarm/*`, `/api/events`, `/api/history`, `/api/debug/*`).
  - [x] Atualizar `alarm_events` e `command_logs` para gravar `user_id` e `user_name_snapshot` da sessão autenticada (substituindo `"Desenvolvedor"` no histórico).
- [x] Criar tela na UI: Login (`/login`, preservando a estética escura do IAS original), além de ativar o botão **Sair** no menu do usuário (`POST /api/auth/logout`) e exibir logs de autenticação/sessão no painel **Logs**.
- [x] Testes da Etapa 2:
  - [x] Login com `alarmAuth === 'True'` vs `'False'` e token expirado/inválido (mock `ibpvApi`).
  - [x] Erro de credencial e falha/timeout de rede na `ibpvApi` sem vazar payload ou credenciais.
  - [x] Expiração por inatividade (12h) e revogação no logout.
  - [x] Bloqueio de rotas protegidas sem sessão válida (HTTP `401`).
  - [x] Redação de tokens/senhas no logger.

### Melhorias na `ibpvApi` e Sessão Persistente PWA (concluído)
- [x] **Assinatura criptográfica do JWT**: validar assinatura `ES256` no IAS via `/.well-known/jwks.json` (`JwksJwtVerifier`).
- [x] **Expiração em UTC**: `exp`, `iat` e `nbf` emitidos em **UTC** (`DateTime.UtcNow`) na `ibpvApi`.
- [x] **Claims `iss` e `aud`**: incluídos na emissão pela `ibpvApi` e validados explicitamente no cliente `JwksJwtVerifier`.
- [x] **Revalidação/revogação de acesso**: endpoint interno `GET /api/internal/users/{id}/access` (`X-Service-Key`) consultado na abertura/retorno ao PWA, antes de armar/desarmar e antes de Web Push (> 6h); revogação limpa sessões, `push_subscriptions` e encerra streams SSE.
- [x] **Rate limiting no `/Login`**: proteção contra força bruta na `ibpvApi` e na rota `/api/auth/login` do IAS.
- [x] **Sessão persistente para PWA (21d/60d)**: sliding expiration de 21 dias com teto absoluto de 60 dias, reenvio de `Set-Cookie` com throttle de 6h e listener `visibilitychange` no front.

---

## Etapa 3 — Agendamentos, WhatsApp e Telegram

Objetivo: adicionar automações de horário/rearme e canais completos de acompanhamento e comando (Telegram + WhatsApp).

### 3.1 Agendamentos e Recorrência
- [ ] Nova migração SQL (`migrations/0003_scheduler.sql`):
  - [ ] Tabelas `allowed_windows` (recorrentes semanais + datas pontuais), `alarm_schedules` (armar/desarmar em horário fixo com `last_run_key`), `auto_arm_state` (singleton `id = 1`) e `runtime_settings` (`silenced_until`).
- [ ] Implementar módulo `scheduler/`:
  - [ ] Funções puras de regra (`rules.ts`) em timezone `America/Sao_Paulo`.
  - [ ] Tick periódico (15s) que:
    - [ ] Executa **Auto-Arm** quando `rearm_at <= now` (e cancela automaticamente se o alarme for armado antes).
    - [ ] Executa **agendamentos ativos** (`alarm_schedules`) usando `last_run_key` para impedir disparo duplo.
    - [ ] Dispara alerta de "alarme desligado fora do horário" quando desligado, fora de janela permitida e não silenciado.
  - [ ] Use cases e rotas para gerenciar janelas permitidas, agendamentos ativos e auto-arm.
- [ ] UI: controles rápidos de **Auto-Arm** no painel principal (contagem regressiva + cancelar) e página de **Agendamentos** (abas: Janelas Permitidas / Automação Ativa).

### 3.2 Notificações Web Push (PWA + VAPID) e Telegram
- [x] Migração SQL (`migrations/0003_web_push.sql`, `0004_push_preferences_and_reminders.sql` e `0006_midnight_disarm_alert.sql`) e módulo `src/server/push/` (`web-push` + VAPID):
  - [x] Cadastro/checagem/remoção de inscrição por dispositivo (`push_subscriptions`), 3 toggles de preferência (**Desarme**, **Eventos**, **Todos**) e teste de envio (`/api/push/test`).
  - [x] Disparo em mudanças de estado (`Alarme Ligado` / `Alarme Desligado`) para assinantes de **Eventos**/**Todos** e limpeza automática de inscrições expiradas (`404`/`410`).
  - [x] Lembrete escalonado ao desarmar (`5m`, `30m`, `1h`, `2h`, `3h`, `5h`, `12h`, `1d` → escalonando `30m → 3h → 6h → 12h` teto), aviso de fonte externa após 12h, alerta diário às `00:00` (`America/Sao_Paulo`) para assinantes **Todos** e cancelamento automático ao rearmar.
  - [x] PWA (`manifest.webmanifest`, ícones PNG, badge monocromático `badge-72.png`, `sw.js`) + tela própria **Notificações** no menu da conta.
- [ ] (Opcional futuro) Módulo `telegram/` (adaptador HTTP nativo + long polling em `getUpdates`, sem webhook público):
  - [ ] Notificações: armado/desarmado (usuário + origem), desligado fora do horário, ESP offline/online, queda/reconexão MQTT, auto-arm (agendado/cancelado/executado) e agendamento executado.
  - [ ] Comandos interativos restritos exclusivamente ao `TELEGRAM_CHAT_ID` do `.env`:
    - [ ] `/status`
    - [ ] `/armar` e `/desarmar` (entram na mesma fila FIFO com origem `telegram`)
    - [ ] `/rearmar <min|cancelar>`
    - [ ] `/silenciar <min>`
    - [ ] `/ajuda`
  - [ ] Registrar alertas disparados em `alarm_events` (`telegram_alert_sent`).

### 3.3 WhatsApp
- [ ] Definir provedor/integração de WhatsApp (API oficial/Evolution/outro) e isolar atrás de uma interface de repositório/notificador em `notifications/infrastructure/`.
- [ ] Reaproveitar o mesmo barramento de eventos do domínio para enviar alertas de ligar/desligar, desligado fora do horário, ESP offline/online e auto-arm (com debounce/cooldown e falha isolada para nunca quebrar o controle do alarme).

### 3.4 Testes e Validação Final
- [ ] Testes de regras de janela permitida, agendamentos (`last_run_key`), auto-arm e timezone `America/Sao_Paulo`.
- [ ] Testes do bot do Telegram (parsing de comandos e rejeição de `chat_id` não autorizado).
- [ ] Teste de build Docker e verificação de consumo de RAM no Raspberry Pi (`docker stats`).
- [ ] Validação manual ponta a ponta com o ESP-01 real antes de desligar o `../AlarmService/front-end/` legado.
