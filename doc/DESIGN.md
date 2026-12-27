---
version: 1.0.0
name: IAS — IBPV Alarm System
description: Painel escuro de controle e monitoramento em tempo real do alarme da IBPV.
colors:
  brand: "#3B9EFF"
  background: "#1E232A"
  surface: "#262C35"
  chrome: "#14171C"
  text: "#F3F5F8"
  armed: "#2FB36D"
  disarmed: "#D94F4F"
  offline: "#D99B26"
typography:
  sans:
    fontFamily: "Manrope, system-ui, sans-serif"
rounded:
  control: "0.5rem"
  panel: "0.75rem"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  base: "1rem"
  lg: "1.5rem"
  xl: "2rem"
  section: "3rem"
omitted:
  - section: components
    reason: Tokens globais vivem exclusivamente em src/web/styles/globals.css; estilos privados ficam no *.module.css do componente.
---

# Identidade Visual, Layout e Responsividade — IAS

Contrato rígido de design do **IAS – IBPV Alarm System**. Qualquer ajuste visual deve respeitar os tokens e limites abaixo.

## Direção visual

- **Essência preservada e modernizada**: mantém a identidade escura do IAS anterior — barra superior e rodapé em carvão escuro (`--color-chrome`), área principal em grafite escuro (`--color-background`), marca azul IAS (`--color-primary`) e foco central no emblema do escudo com cadeado, controle principal de acionamento e acesso rápido ao histórico.
- **Menos é mais**: sem gradientes chamativos ou excesso de cards estatísticos. Conteúdo real, leitura imediata e estados inequívocos; o menu do usuário (popover `--popover-width` com **Logs** e **Sair**) e o painel de depuração **Logs** seguem layout direto e minimalista.
- **Tipografia local**: `@fontsource/manrope` nos pesos `400`, `500` e `600`, garantindo consistência offline/local no Raspberry Pi.

## Regra rígida de tokens e isolamento CSS

1. **Fonte única de verdade (`src/web/styles/globals.css`)**:
   - Todas as variáveis de cores semânticas, família/escala tipográfica, escala de espaçamento (`--space-1` a `--space-12`), dimensões de controles e áreas (`--control-height`, `--header-height`, `--modal-width`, etc.), bordas/raios/elevação/foco, camadas `z-index` (`--z-base`, `--z-header`, `--z-popover`, `--z-modal`, `--z-toast`), estados (`--opacity-disabled`) e movimento (`--duration-fast`, `--duration-normal`, `--duration-brand`) residem exclusivamente em `:root` dentro de `src/web/styles/globals.css`.
2. **CSS isolado por componente (`*.module.css`)**:
   - Cada componente e tela possui seu próprio arquivo `*.module.css` consumindo apenas as CSS Custom Properties de `globals.css`.
   - **Proibido**: `style={{ ... }}` (inline styles), bibliotecas utilitárias paralelas (ex.: Tailwind), cores hexadecimais, `z-index` literais ou medidas mágicas fora de `globals.css`.
3. **Separação de responsabilidades**:
   - O componente controla sua aparência e estados internos.
   - O container/pai controla posicionamento, alinhamento e espaçamento entre filhos.

## Convenção semântica de estados do alarme

- **Armado (`armed`)**: `--color-armed` (verde) — sistema protegido, escudo fechado.
- **Desarmado (`disarmed`)**: `--color-disarmed` (vermelho-coral, preservando a leitura direta do legado) — alarme desligado, escudo aberto/desprotegido.
- **ESP Offline / Sincronizando (`offline` / `unknown`)**: `--color-warning` (âmbar) e `--color-text-muted` — ações de armar/desarmar bloqueadas para evitar inversão cega do relé.
- **Em processamento (`executing` / `enqueued`)**: feedback imediato da fila em tempo real para todos os dispositivos conectados via SSE, impedindo duplo acionamento.

## Breakpoints, alvos de toque e acessibilidade

| Largura | Comportamento esperado |
| :--- | :--- |
| `< 600px` (`< 37.5rem`) | Layout compacto vertical; emblema e controle principal centralizados; alvos mínimos de toque de `44×44px` (`--control-height`); cabeçalho e badges adaptam sem overflow horizontal. |
| `600px – 767px` (`37.5rem – 47.999rem`) | Respiro intermediário no container principal; metadados de histórico alinhados com flex wrap limpo. |
| `768px – 1023px` (`48rem – 63.999rem`) | Layout tablet confortável com largura máxima de leitura controlada (`--content-width`). |
| `>= 1024px` (`>= 64rem`) | Desktop com modais ampliados (`--modal-width`) e espaçamento generoso (`--space-12`). |

- **Acessibilidade obrigatória**:
  - Interface 100% em português (`pt-BR`).
  - Navegação completa por teclado e anel de foco visível (`:focus-visible` com `--focus-width` e `--focus-offset`).
  - Switch de acionamento com `role="switch"`, `aria-checked`, `aria-busy` e anúncios `aria-live="polite"`.
  - Contraste alto e ícones distintos além da cor (não depender apenas de cor para estado).
  - Respeito integral a `@media (prefers-reduced-motion: reduce)`.
  - Nunca usar `alert()`, `confirm()` ou `prompt()` nativos.

## Anti-padrões proibidos (regras consolidadas)

Critérios visuais e de interação consolidados durante a construção do IAS. Novas telas ou ajustes devem obedecer integralmente sem precisar solicitar remoção posterior:

1. **Sem banners/caixas de aviso de fila ou telemetria na tela principal**: não exibir badges como `"Ao vivo"`, `"Último sinal do ESP"`, cards de `"Último registro"` nem caixas de aviso de fila (`"Armando… aguardando confirmação"`). O progresso acontece *in-place* com `<Spinner size="emblem" />` dentro do emblema (dimensão fixa, zero salto de layout) e texto direto no título de status (`"Armando…"`, `"Desarmando…"`, `"Sincronizando…"`).
2. **Sem subtítulos redundantes no login**: a tela de login exibe apenas o emblema escudo+cadeado e **`IAS`** — sem subtítulos institucionais, rodapés pesados ou textos explicativos extras.
3. **Sem validação ou tooltips nativos do HTML5**: formulários devem usar `noValidate` e evitar `required` nativo (`"Please fill out this field."`); erros de validação e da API são exibidos exclusivamente via `ErrorModal` em português.
4. **Sem borda dupla no foco nem outline no container do modal**: campos de texto usam `outline: none` + `--shadow-focus-input`; diálogos (`Modal`) nunca exibem borda azul de foco ao redor da caixa inteira (`outline: none` no container `.dialog`, focando o controle de ação quando aplicável).
5. **Sem modais listrados ou largos demais para alertas**: `Modal` usa superfície unificada `--color-surface` (sem faixas de cores distintas no cabeçalho/rodapé). Alertas usam `size="compact"` sem divisórias pesadas e botão de confirmação em largura total.
6. **Sem botões desproporcionais ou sombras pesadas**: botões primários mantêm `--control-height` alinhado aos campos, visual plano (sem `box-shadow` pesado) e feedback tátil sutil.
7. **Sem rolagem vertical no mobile nas telas principais**: tela principal e login devem caber integralmente em `100dvh` sem scroll vertical.
8. **Painéis técnicos minimalistas**: o painel `Logs` mantém layout tabular limpo com ação única **Atualizar** (sem excesso de botões concorrentes) — ao clicar em **Atualizar**, apenas anima discretamente os valores exibidos acima, sem renderizar texto de resultado abaixo do botão.
9. **Movimento fluido e contido**: entrada suave na tela de login (`--duration-enter`), loading mínimo perceptível (`250ms`) com `Spinner` no botão Entrar, transição suave pós-login e revelação animada (`--duration-reveal`, `--ease-out-fluid`) ao confirmar estado `Armado` / `Desarmado` — tudo automaticamente desativado sob `prefers-reduced-motion: reduce`.
10. **Sem excesso de texto explicativo ou verborragia em modais e controles**: títulos de modal devem ser curtos (1–3 palavras, sem quebrar em várias linhas); textos auxiliares devem ser diretos em uma única frase; proibido incluir notas de rodapé ou parágrafos explicando regras internas do sistema (ex.: lógica de escalonamento, timers ou detalhes técnicos) para o usuário final.
