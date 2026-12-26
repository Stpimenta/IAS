# IAS — Instruções para Agentes

Este diretório concentra os contratos e o plano de construção do novo **IAS – IBPV Alarm System (v2)**.

## Leitura obrigatória antes de começar
1. [PROJECT.md](./doc/PROJECT.md) — contexto completo, legado, restrições congeladas (ESP-01), riscos aceitos e integrações.
2. [TODO.md](./doc/TODO.md) — ordem obrigatória de execução (etapa por etapa).
3. [STACK.md](./doc/STACK.md) — decisões de stack e limites do ambiente (Raspberry Pi, container único, sem Workers).
4. [ARCHITECTURE.md](./doc/ARCHITECTURE.md) — camadas (Clean Architecture / Pure DI), fila em memória, validação com Zod, tratamento centralizado de erros e logs.
5. [DESIGN.md](./doc/DESIGN.md) — sistema de design, tokens centralizados, CSS Modules isolados e anti-padrões proibidos.

## Regras gerais
- **Siga a ordem do [TODO.md](./doc/TODO.md).** Não pule etapas e não implemente funcionalidades da etapa seguinte antes da atual estar validada.
- **Não altere o firmware em `../AlarmService/esp_01_alarm_ctrl/`.** O ESP-01 não possui OTA e seu protocolo MQTT é congelado (incluindo o typo `reciver`).
- **Não use Cloudflare Workers, D1, R2, Redis ou RabbitMQ.** O sistema roda em container Docker único em um Raspberry Pi.
- **Centralize validação, erros e logs** conforme [ARCHITECTURE.md](./doc/ARCHITECTURE.md):
  - Sem `try/catch` espalhado em rotas ou use cases.
  - Entradas externas e de usuário sempre validadas com **Zod** na camada `inputs/`.
  - Um único ponto de captura/log na fronteira HTTP (e nos pontos de entrada de fila/MQTT/Telegram/scheduler).
  - Nunca vazar stack trace, SQL, tokens, senhas ou payloads brutos para a interface ou para os logs.
- **Comunicação e UI em português.** Rotas de API, nomes de arquivos, classes, funções e variáveis em inglês.
- **Não toque em `../AlarmService/front-end/`** (legado) até o cutover final aprovado pelo responsável.
- Ao concluir cada item ou mudança estrutural, atualize o [TODO.md](./doc/TODO.md) e rode os testes automatizados correspondentes antes de avançar.
- Nunca inclua segredos, tokens reais, senhas ou chaves em arquivos versionados. Use `.env.example` como referência.

## Git, branches e deployment
- **Nunca trabalhar diretamente na `main`:** toda nova feature ou correção deve nascer em uma branch criada a partir da `main` atualizada:
  - `feat/<short-description>` para novas funcionalidades (ex.: `feat/auto-arm-schedule`);
  - `fix/<short-description>` para correções (ex.: `fix/sse-reconnect-delay`);
  - nomes de branches sempre em inglês, minúsculas e separados por hífen.
- **Commits e PRs:** usar mensagens em inglês com prefixo `feat:` ou `fix:` (escopo opcional, ex.: `feat(alarm): ...`, `fix(auth): ...`).
- **Portão obrigatório antes de merge/deploy:** antes de qualquer merge ou push na `main` ou deploy, rodar localmente e garantir que passem sem erros:
  - `npm run typecheck`
  - `npm test`
  - `npm run build`
- **Pipeline de publicação:** o push na `main` aciona `.github/workflows/docker-publish.yml`, cujo job `verify` (`typecheck`, testes e `build`) bloqueia a publicação da imagem Docker (`ghcr.io/stpimenta/ias:latest`, `linux/amd64` e `linux/arm64`) em caso de falha. Nunca remover ou burlar essa etapa.
- **Aprovação explícita:** não executar `git push`, merge na `main` ou deploy sem pedido explícito do usuário.
