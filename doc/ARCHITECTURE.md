# IAS — Arquitetura, Camadas, Erros e Logs

Arquitetura **Clean Architecture por funcionalidade + Pure DI**, inspirada diretamente nos padrões do **`cantina_contabil`** — porém adaptada para **Node.js 22 + Hono + SQLite em container Docker único** (**sem Cloudflare Workers**).

O pilar mais importante desta arquitetura é: **validar na entrada, centralizar o tratamento de erros na fronteira e gerar logs técnicos claros sem vazar dados sensíveis**.

---

## 1. Estrutura de pastas e camadas

Organização por funcionalidade (`src/server/<area>/`), sem pastas globais `controllers/`, `services/` ou `models/` misturando domínios:

```text
src/
├── shared/                     # Contratos Zod compartilhados (API <-> UI)
├── server/
│   ├── index.ts                # Bootstrap: env, migrations, Hono, MQTT, fila, scheduler, bots
│   ├── shared/
│   │   ├── config.ts           # Leitura e validação de env com Zod
│   │   ├── db.ts               # Conexão better-sqlite3 (WAL) + runner de migrations SQL
│   │   ├── crypto.ts           # Token opaco 256-bit e hash SHA-256
│   │   ├── validation/
│   │   │   └── input.ts        # parseInput centralizado (Zod -> BusinessError)
│   │   ├── errors/
│   │   │   ├── business-error.ts       # BusinessError + categorias + códigos tipados
│   │   │   ├── infrastructure-error.ts # InfrastructureError (falhas reconhecidas de provedor)
│   │   │   └── execute-operation.ts    # Executor central da fronteira + mapHttpError
│   │   └── logging/
│   │       └── logger.ts       # Logger JSON estruturado com redação de segredos
│   ├── alarm/                  # Controle do alarme, MQTT, fila FIFO, SSE e histórico
│   │   ├── inputs/             # Schemas Zod e validadores puros
│   │   ├── models/             # Tipos/regras do domínio (independentes de SQLite/HTTP/MQTT)
│   │   ├── repositories/       # Contratos (interfaces)
│   │   ├── use-cases/          # Uma operação por arquivo
│   │   ├── infrastructure/     # Adaptadores SQLite, MQTT, fila em memória, SSE
│   │   ├── composition.ts      # Pure DI manual da área
│   │   └── alarm.routes.ts     # Rotas Hono finas (sem lógica de negócio)
│   ├── auth/                   # Mesma estrutura (ibpvApi + sessões opacas no SQLite)
│   ├── scheduler/              # Mesma estrutura (janelas permitidas, auto-arm, agendamentos)
│   └── notifications/          # Mesma estrutura (Telegram long polling + adaptador WhatsApp)
└── web/                        # React + Vite (build estático servido pelo Hono)
```

### Responsabilidade de cada camada
- **`inputs/`**: schemas **Zod** e funções de validação puras. `z.input` / `z.output` derivam tipos sem duplicar contratos.
- **`models/`**: conceitos e regras puras do domínio. Não importam Hono, SQLite, MQTT ou HTTP.
- **`repositories/`**: interfaces/contratos. Use cases dependem apenas dessas abstrações.
- **`use-cases/`**: **uma operação por arquivo**. Verifica acesso/sessão, valida entrada via `parseInput`, aplica regras e retorna o valor diretamente (não retorna `Result` nem conhece status HTTP). Erros conhecidos lançam `BusinessError`.
- **`infrastructure/`**: adaptadores concretos (SQLite, MQTT, `ibpvApi`, Telegram, WhatsApp, crypto, fila em memória). Traduz apenas falhas reconhecidas em `InfrastructureError` (ou retorno técnico específico); erros inesperados sobem preservando `stack` e `cause`.
- **`composition.ts`**: montagem manual das dependências (**Pure DI**). Instancia adaptadores e injeta nos use cases. Sem container mágico de DI.
- **`*.routes.ts`**: camada HTTP fina. Extrai dados da requisição/sessão, delega ao executor central (`executeOperation`) chamando o use case e devolve resposta HTTP.

---

## 2. Validação, erros e logs centralizados (prioridade máxima)

### Validação com Zod (`shared/validation/input.ts`)
- Todo dado não confiável (body HTTP, query string, variáveis de ambiente, payloads de `ibpvApi`, comandos do Telegram e mensagens MQTT) passa por `safeParse`.
- `parseInput(schema, data)` converte falhas do Zod em `BusinessError` com `category: "validation"` e `issues` estruturadas por campo (código técnico, **sem devolver nem logar `ZodError` bruto ou payload recebido**).
- A interface traduz os códigos técnicos em mensagens amigáveis em português.

### Hierarquia mínima de erros
- **`BusinessError`**: erro de negócio esperado, com:
  - `code` tipado (ex.: `INVALID_INPUT`, `UNAUTHORIZED`, `SESSION_EXPIRED`, `ALARM_AUTH_DENIED`, `ESP_OFFLINE`, `COMMAND_TIMEOUT`, `SCHEDULE_CONFLICT`, `NOT_FOUND`).
  - `category`: `"validation" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "business"`.
  - `issues?`: lista técnica de erros por campo (para validação).
  - **Não** contém mensagens de UI, status HTTP nem detalhes internos.
- **`InfrastructureError`**: falha **reconhecida** de infraestrutura/integração externa (ex.: HTTP não-2xx da `ibpvApi`, resposta fora do schema Zod, broker MQTT desconectado, timeout de rede, erro de constraint identificada). Preserva `cause` e metadados seguros (serviço, endpoint sem query/credencial, status HTTP).
- **Erros nativos inesperados**: propagam diretamente sem wrapper genérico.

### Regra de ouro: sem `try/catch` espalhado
- **Use cases e rotas NÃO têm `try/catch`.**
- Na **`infrastructure/`**, `try/catch` só existe quando há tratamento específico (traduzir constraint SQLite, timeout/status HTTP conhecido, falha de formato esperada). Erros não reconhecidos são relançados com a causa original.
- Toda operação de entrada passa por **`executeOperation`**, que:
  1. Executa o use case.
  2. Gera uma **referência curta** (`ref`) em caso de falha.
  3. Decide o log técnico (um único log por falha capturada):
     - `BusinessError` com `category: "validation"`: **não** gera log de erro interno.
     - Outros `BusinessError`: log nível `warn` com `code`, `ref`, operação e contexto seguro.
     - `InfrastructureError`: log nível `error` com `SERVICE_UNAVAILABLE`, `ref` e metadados técnicos.
     - Erro inesperado: log nível `error` com `UNEXPECTED_ERROR`, `ref` e cadeia de causas.
  4. Converte para HTTP via **`mapHttpError`**:
     - `validation` → `400`
     - `unauthorized` → `401`
     - `forbidden` → `403`
     - `not_found` → `404`
     - `conflict` → `409`
     - `business` → `422`
     - `InfrastructureError` → `503`
     - inesperado → `500`
  5. Retorna JSON padronizado e seguro (nunca `stack`, SQL, causa bruta ou segredos).

> Fluxos em background (**fila FIFO**, **MQTT**, **scheduler**, **Telegram**, **WhatsApp**) usam o **mesmo logger central** e uma fronteira única de captura por tick/evento para garantir que nenhuma exceção não tratada derrube o processo.

### Logger estruturado (`shared/logging/logger.ts`)
- Saída **JSON** em `stdout`/`stderr` (coletada nativamente pelo Docker logs).
- Campos: `timestamp` (ISO UTC), `level` (`info` | `warn` | `error`), `env`, `operation`, `source` (arquivo/módulo), `route`, `method`, `code`, `ref`, `context` seguro (`userId`, `origin`, `commandId`, etc.).
- Cadeia de `cause` limitada a **5 níveis** (evita loops e logs gigantes).
- **Redação obrigatória**: nunca logar senhas, corpo de login, headers `Authorization`, cookies, tokens, chaves, payloads brutos ou parâmetros SQL. URLs externas perdem query string, fragmento e credenciais.

### Auditoria de negócio ≠ Log técnico
- **Log técnico** (`stdout` JSON): diagnóstico de erros, saúde e operação.
- **Auditoria de negócio** (tabelas `alarm_events` e `command_logs` no SQLite): histórico permanente de quem ligou/desligou, origem, quedas/voltas do ESP e alertas enviados.

---

## 3. Fluxo de controle MQTT e fila FIFO em memória

```text
Web / Telegram / Auto-Arm / Schedule
              │
              ▼
    enqueue(action, origin, user)
              │
              ▼
  ┌───────────────────────────────┐
  │  Fila FIFO (concorrência = 1) │
  │  1. Grava 'enqueued' no DB    │
  │  2. Verifica TTL (expirado?)  │
  │  3. Checa estado real do ESP  │  ──► já está no estado? grava 'skipped' e encerra
  │  4. Registra intenção (10s)   │
  │  5. Publica PULSE/1000        │
  │  6. Aguarda confirmação       │  ──► ALARM_ON/OFF ou STATE -> 'confirmed' / 'timeout'
  │  7. Cooldown curto            │
  └───────────────────────────────┘
```

- **Correlação de origem**: quando chega `ALARM_ON`/`ALARM_OFF` (ou mudança de `STATE`), se houver intenção pendente válida, registra a origem da intenção (`web` | `telegram` | `auto_arm` | `schedule`) e o usuário; caso contrário, registra `physical` (botão físico / acionamento externo) e dispara alerta.
- **Saúde do ESP**: polling de `STATE` a cada 30s; sem resposta por ~90s marca `esp_offline` (com debounce de alerta).
- **Restart do container**: comandos antigos nunca ficam presos nem executam sozinhos após queda; `command_logs` pendentes no startup são marcados como `expired`.

---

## 4. Fluxo de autenticação

1. **Login**: `POST /api/auth/login` → rate limit → valida entrada com Zod → autentica na `ibpvApi` (`POST /Login`) → valida assinatura `ES256` via `/.well-known/jwks.json`, `iss`, `aud`, `exp`/`nbf` e `alarmAuth === 'True'` → cria/atualiza usuário no SQLite e gera sessão opaca de 256 bits (salva apenas **hash SHA-256** no banco, validade sliding de **21 dias** com teto absoluto de **60 dias**). Cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
2. **Cada requisição protegida**: lê cookie → calcula hash → verifica no SQLite se sessão existe, não foi revogada e não expirou (nem por inatividade de 21d nem pelo teto absoluto de 60d) → quando passa do throttle (6h), renova `last_seen_at`/`expires_at` e reenvia `Set-Cookie` com o novo `Max-Age`.
3. **Revalidação de acesso**: ao abrir/voltar ao app (`GET /api/auth/session` + `visibilitychange`), antes de armar/desarmar e antes de disparar Web Push (> 6h sem checagem), o IAS consulta `GET /api/internal/users/{id}/access` (`X-Service-Key`). Se o usuário estiver inativo, sem `alarmAuth` ou ausente, revoga todas as sessões, remove `push_subscriptions` e encerra streams SSE (`session_revoked`). Em indisponibilidade transitória da `ibpvApi`, preserva a sessão ativa (fail-open).
4. **Logout**: revoga a sessão imediatamente no SQLite e limpa o cookie.

---

## 5. Datas e fusos horários
- Banco, logs técnicos e API sempre em **ISO 8601 UTC**.
- Regras de agendamento, janelas permitidas e exibição na interface em **`America/Sao_Paulo`**.
