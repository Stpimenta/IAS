# IAS — Contexto do Projeto

Resumo executivo para dar autonomia total a qualquer agente que trabalhe na reescrita do **IAS – IBPV Alarm System**.

## O que é o sistema
Sistema web para **controle em tempo real, histórico, agendamento e notificações** do alarme da IBPV (Igreja Batista Palavra Viva), acionado fisicamente por um módulo **ESP-01**.

## O que existe no repositório legado (`../AlarmService/`)
- `../AlarmService/front-end/`: sistema antigo em **PHP 8.2 + Apache + ReactPHP + arquivos JSON** (`logs.json`, `AllowScheduler.json`, `auto_arm.json`). **Será substituído**, mas deve ficar intacto até o cutover.
  - Problemas do legado: browser conecta direto ao MQTT via WebSocket (expõe broker e tópicos), sem fila contra duplo *toggle*, histórico limitado a 40 itens em JSON, `auto_arm` inacabado, sessão baseada diretamente no JWT da `ibpvApi`.
- `firmware/esp_01_alarm_ctrl/`: firmware C++/PlatformIO do ESP-01 (movido do repositório legado). **CONGELADO.**

## Contrato congelado do ESP-01 (não modificar)
- O ESP-01 **não possui OTA** (limitação de memória/hardware) e está em **outra rede sem IP fixo**.
- Conecta ao broker MQTT **sem usuário/senha e sem TLS** (`clientMqtt.connect(_espId.c_str())`).
- **Tópicos exatos** (mantenha o typo `reciver`!):
  - App → ESP: `<ESP_ID>/reciver` (padrão: `esp01_IBPV/reciver`)
    - `PULSE/<ms>` (ex.: `PULSE/1000`): **acionamento por pulso (toggle)** no relé (GPIO 0, ativo em LOW).
    - `STATE`: solicita estado atual.
    - `RESTART_ESP`: reinicia o ESP.
  - ESP → App: `<ESP_ID>/sender` (padrão: `esp01_IBPV/sender`)
    - `TRUE` / `FALSE`: resposta a `STATE` (`TRUE` = armado, `FALSE` = desarmado).
    - `ALARM_ON` / `ALARM_OFF`: publicado quando a chave física (GPIO 3) muda de estado.

## Riscos aceitos documentados
- **Porta TCP `1883` do broker MQTT permanece aberta externamente** porque o ESP-01 está em outra rede sem IP fixo e não suporta TLS/auth sem reflashing.
- **O que o novo IAS mitiga mesmo assim**:
  - Browser deixa de conhecer o broker e os tópicos (WebSocket MQTT pode ser desligado).
  - Backend é o único cliente de usuário e serializa todos os comandos via fila FIFO.
  - Qualquer mudança de estado sem intenção pendente registrada no backend é detectada, gravada no histórico (`physical` / externa) e notificada.
- **Solução definitiva futura** (fora do escopo atual): VPN site-to-site ou troca/atualização do dispositivo para suportar auth/TLS e fechar a porta `1883`.

## Integrações externas
1. **IBPV API (`ibpvApi` — projeto irmão `newIBPVSolution`)**
   - Autenticador oficial dos usuários do IAS (mesmo fluxo do sistema legado, porém isolado no backend).
   - Endpoints:
     - `POST {IBPV_API_ENDPOINT}/Login` com `{ gmail, senha }` → retorna `{ status: boolean, jwtToken: string }`.
     - `GET {IBPV_API_ENDPOINT}/Usuario/{id}` com `Authorization: Bearer <jwtToken>` → retorna perfil (`id`, `nome`, etc.), usando o `id` da claim `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid`.
   - Regra de acesso: claim `alarmAuth === 'True'` no payload do JWT e `exp` válido.
   - **Nota de segurança sobre a `ibpvApi`**: a API atualmente usa HS256 sem `issuer`/`audience`, expiração em horário local (`DateTime.Now`) e sem refresh/revogação. Por isso, o IAS **não** expõe esse JWT para o browser — o backend valida na entrada e cria uma **sessão opaca no SQLite** (cookie `HttpOnly`). As melhorias planejadas na `ibpvApi` estão listadas no [TODO.md](./TODO.md#melhorias-futuras-na-ibpvapi-validação-de-token-e-segurança--a-fazer-em-breve).

2. **Telegram (Bot API)**
   - Alertas de eventos, "desligado fora do horário", ESP offline/online, auto-arm e agendamentos.
   - Comandos interativos via **long polling** (sem necessidade de webhook público), restritos exclusivamente ao `TELEGRAM_CHAT_ID` autorizado.

3. **WhatsApp (Etapa 3)**
   - Canal adicional de acompanhamento/notificações para os usuários/grupo do alarme (provedor/adaptador a definir na Etapa 3, isolado em `infrastructure/`).

## Ambiente de execução
- Servidor doméstico em **Raspberry Pi** (memória RAM limitada — manter consumo enxuto, ~60–110 MB em runtime).
- **Um único container Docker** contendo servidor HTTP/SSE, cliente MQTT, fila FIFO em memória, scheduler, bots e front estático compilado.
- Banco **SQLite** em modo WAL salvo em volume persistente (`/data/ias.db`).

## Modelo de usuários (simples)
- **Sem convites e sem hierarquia de permissões (roles).**
- Todos os usuários autorizados têm as mesmas permissões (armar/desarmar, ver histórico, gerenciar agendamentos e auto-arm).
- O login valida credenciais e `alarmAuth === 'True'` na `ibpvApi`, sincroniza o perfil local (`nome`, `email`) no SQLite e cria sessão opaca (cookie `HttpOnly`, hash SHA-256 no banco, expiração por inatividade de 12h, revogação no logout).

## Documentos relacionados
- [AGENTS.md](../AGENTS.md)
- [TODO.md](./TODO.md)
- [STACK.md](./STACK.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [DESIGN.md](./DESIGN.md)
