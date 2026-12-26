# IAS — Instruções para Agentes

Este diretório concentra os contratos e o plano de construção do novo **IAS – IBPV Alarm System (v2)**.

## Leitura obrigatória antes de começar
1. [PROJECT.md](./PROJECT.md) — contexto completo, legado, restrições congeladas (ESP-01), riscos aceitos e integrações.
2. [TODO.md](./TODO.md) — ordem obrigatória de execução (etapa por etapa).
3. [STACK.md](./STACK.md) — decisões de stack e limites do ambiente (Raspberry Pi, container único, sem Workers).
4. [ARCHITECTURE.md](./ARCHITECTURE.md) — camadas (Clean Architecture / Pure DI), fila em memória, validação com Zod, tratamento centralizado de erros e logs.

## Regras gerais
- **Siga a ordem do [TODO.md](./TODO.md).** Não pule etapas e não implemente funcionalidades da etapa seguinte antes da atual estar validada.
- **Não altere o firmware em `../AlarmService/esp_01_alarm_ctrl/`.** O ESP-01 não possui OTA e seu protocolo MQTT é congelado (incluindo o typo `reciver`).
- **Não use Cloudflare Workers, D1, R2, Redis ou RabbitMQ.** O sistema roda em container Docker único em um Raspberry Pi.
- **Centralize validação, erros e logs** conforme [ARCHITECTURE.md](./ARCHITECTURE.md):
  - Sem `try/catch` espalhado em rotas ou use cases.
  - Entradas externas e de usuário sempre validadas com **Zod** na camada `inputs/`.
  - Um único ponto de captura/log na fronteira HTTP (e nos pontos de entrada de fila/MQTT/Telegram/scheduler).
  - Nunca vazar stack trace, SQL, tokens, senhas ou payloads brutos para a interface ou para os logs.
- **Comunicação e UI em português.** Rotas de API, nomes de arquivos, classes, funções e variáveis em inglês.
- **Não toque em `../AlarmService/front-end/`** (legado) até o cutover final aprovado pelo responsável.
- Ao concluir cada item ou mudança estrutural, atualize o [TODO.md](./TODO.md) e rode os testes automatizados correspondentes antes de avançar.
- Nunca inclua segredos, tokens reais, senhas ou chaves em arquivos versionados. Use `.env.example` como referência.
