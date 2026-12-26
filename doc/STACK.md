# IAS — Decisões de Stack

Este documento registra **o que foi escolhido** e **por que foi descartado** qualquer componente extra.

## Restrições do ambiente
- Execução em **Raspberry Pi** (servidor doméstico) com **memória RAM limitada**.
- **Um único container Docker** rodando todo o sistema.
- **ESP-01 congelado** (sem OTA, protocolo MQTT inalterado, conectado em outra rede sem IP fixo).
- Poucos usuários e baixo volume de eventos (dezenas por dia).

## Stack escolhida

| Camada | Tecnologia | Motivo |
| :--- | :--- | :--- |
| **Runtime** | **Node.js 22 LTS + TypeScript** | Uma única linguagem no backend e no frontend, baixo consumo de RAM (~60–110 MB idle em runtime), ótimo suporte a I/O persistente (MQTT, SSE, long polling). |
| **Servidor HTTP / SSE** | **Hono** | Extremamente leve, rápido, tipado, roda perfeitamente em Node 22 e serve API + SSE + arquivos estáticos do frontend na mesma porta. |
| **Banco de dados** | **SQLite (`better-sqlite3`, modo WAL)** | Banco próprio em arquivo persistido via volume Docker (`/data/ias.db`). Zero container extra. Em processo único com modo WAL, lida com folga absoluta com a carga do sistema. |
| **Migrações** | **SQL puro versionado (`migrations/000N_*.sql`)** | Controle total sobre índices, `CHECK`s e integridade. Sem ORM pesado ou geração automática arriscada. |
| **Validação** | **Zod** | Compartilha schemas entre frontend, backend, env e respostas de APIs externas (`ibpvApi`). |
| **Fila de comandos** | **Fila FIFO em memória (single-consumer)** | Execução imediata com concorrência `1`, TTL, *check-before-pulse*, *cooldown* e confirmação — com ciclo de vida auditado no SQLite. |
| **MQTT** | **`mqtt` (`mqtt.js`)** | Cliente TCP persistente no backend com reconexão automática. O browser nunca fala com o broker. |
| **Tempo real (UI)** | **SSE (Server-Sent Events)** | Unidirecional (server → browser), nativo no navegador, autenticado pelo mesmo cookie `HttpOnly`, mais simples que WebSocket bidirecional. |
| **Frontend** | **React + Vite (build estático)** | UI moderna, responsiva e instalável como PWA leve. Em runtime é apenas HTML/JS/CSS estático servido pelo Hono (~0 MB extra de RAM). |
| **Autenticação** | **`ibpvApi` + Sessão opaca no SQLite** | Mantém o autenticador único da IBPV (`alarmAuth === 'True'`), com sessão opaca via cookie `HttpOnly` no SQLite e melhorias futuras de JWT documentadas no `TODO.md`. |
| **Telegram** | **HTTP nativo (`fetch`) + long polling** | Não exige webhook nem porta pública exposta para o bot. |
| **Testes** | **Vitest** | Rápido, suporte nativo a TypeScript, ótimo para testes unitários e de integração com SQLite em memória. |
| **Empacotamento** | **Docker (multi-stage build)** | Imagem final enxuta com `node:22-slim`, volume persistente para o SQLite e `restart: unless-stopped`. |

## Estimativa de RAM no Raspberry Pi
- **Runtime normal / idle**: **~60 a 110 MB**
- **Pico em runtime**: **~120 a 150 MB**
- **Atenção no build**: `vite build` / `tsc` consomem bem mais RAM (~400–800 MB). Se o Pi tiver pouca RAM, faça o build da imagem fora do Pi ou garanta swap suficiente durante o build.

## O que foi explicitamente descartado (e por quê)
- **Cloudflare Workers / D1 / R2**: o servidor MQTT e o Raspberry Pi ficam em casa; o sistema precisa de **conexão persistente** (MQTT, timer, long polling), algo mais natural e simples em um container Docker sempre ligado.
- **Redis / BullMQ / RabbitMQ**: adicionaria um segundo container, mais consumo de RAM e mais escrita em disco/SD no Raspberry Pi sem ganho real para 1 relé físico. Além disso, a lógica crítica do alarme (checar estado antes de pulsar, evitar duplo *toggle*, expirar comandos antigos) precisaria existir no worker de qualquer forma.
- **Next.js / SSR**: desnecessário para uma aplicação interna protegida por login com poucas telas.
- **ORM pesado (ex.: Prisma)**: adiciona overhead e binários extras sem benefício para um schema pequeno e enxuto.
- **WebSocket MQTT no browser**: expõe broker e tópicos no cliente e permite burlar login/auditoria.
- **Alteração imediata na `ibpvApi` ou no firmware do ESP-01**: o firmware do ESP-01 permanece congelado; melhorias de validação de token na `ibpvApi` ficam registradas como passo futuro no [TODO.md](./TODO.md).
