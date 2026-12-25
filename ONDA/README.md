# Onda

Aplicativo desktop **local** para baixar vídeo e áudio de múltiplas fontes web usando [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) + [`ffmpeg`](https://ffmpeg.org/). Interface em português (pt-BR), tema escuro, fila com progresso em tempo real e histórico persistente — sem contas, sem nuvem e sem telemetria.

![Interface do Onda — prévia de vídeo com seleção de formato e fila lateral](docs/screenshot.png)

> **Início rápido:** `npm install` apenas instala as dependências — ele **não abre** o aplicativo. Depois dele, rode `npm run dev` (desenvolvimento) ou `npm run build && npm start` (build de produção). Se o projeto já foi compilado, `npm start` abre direto.

## Sumário

- [Visão geral](#visão-geral)
- [Arquitetura](#arquitetura)
- [Estrutura de pastas](#estrutura-de-pastas)
- [Requisitos](#requisitos)
- [Instalação e execução](#instalação-e-execução)
- [Scripts](#scripts)
- [Como usar](#como-usar)
- [Provedores e links aceitos](#provedores-e-links-aceitos)
- [Formatos e qualidade](#formatos-e-qualidade)
- [Dependências: yt-dlp e ffmpeg](#dependências-yt-dlp-e-ffmpeg)
- [Cookies de sessão](#cookies-de-sessão)
- [Dados locais e logs](#dados-locais-e-logs)
- [Tratamento de erros](#tratamento-de-erros)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Testes](#testes)
- [Empacotamento](#empacotamento)
- [Limitações e uso responsável](#limitações-e-uso-responsável)
- [Solução de problemas](#solução-de-problemas)
- [Licença](#licença)

## Visão geral

- **Validação e normalização de links** — reconhece YouTube (watch, `youtu.be`, Shorts, embed, live), Vimeo, TikTok, Instagram, X/Twitter, Facebook, SoundCloud, Twitch, Dailymotion, Reddit, links diretos de mídia e sites genéricos suportados pelo `yt-dlp`. Aceita texto de compartilhamento com o link no meio e links sem protocolo.
- **Prévia antes de baixar** — título, canal, duração, visualizações, data, miniatura (com cache local), descrição, resoluções disponíveis com tamanho estimado, faixa de áudio e legendas.
- **Vídeo** — MP4 ou MKV, qualidade “Melhor” ou por resolução (até 4K/8K quando disponível). Quando o formato precisa de mesclagem vídeo + áudio, o `ffmpeg` é usado automaticamente; quando o contêiner precisa ser ajustado, há remux.
- **Áudio** — MP3, AAC (`.m4a`), Opus, FLAC ou WAV, extraído da melhor faixa disponível (com preferência por codecs de menor perda na conversão) e convertido pelo `ffmpeg`.
- **Legendas** — manuais e automáticas, com opção de embutir no vídeo ou salvar em arquivo separado.
- **Fila de downloads** — múltiplos downloads simultâneos (1 a 4), progresso em tempo real (%, velocidade, ETA, fragmentos), estágios de pós-processamento (mesclando, convertendo, embutindo, finalizando), **pausa**, **retomada**, **cancelamento**, **tentar novamente** e **remover**.
- **Histórico local** — últimos 200 downloads (concluídos, falhos e cancelados), com busca, filtros, reabrir link e abrir a pasta do arquivo.
- **Motor autoinstalável** — o `yt-dlp` pode ser instalado/atualizado pelo próprio app (binário oficial do GitHub, com verificação **SHA-256**). O `ffmpeg` é detectado automaticamente e o app explica como instalá-lo.
- **Erros claros** — todo erro é classificado em um código com título, mensagem, dica de ação e detalhe técnico sanitizado (ver [tabela](#tratamento-de-erros)).
- **Privacidade** — nada sai do computador; cookies de sessão opcionais ficam locais e nunca são registrados em log.

## Arquitetura

O projeto é dividido em camadas com responsabilidades claras. O renderer nunca fala com Node, filesystem ou processos: tudo passa por IPC tipado.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ shared/            tipos, contrato de IPC, catálogo de provedores        │
│                    (puro TypeScript, usado pelo main e pelo renderer)    │
└───────────────▲───────────────────────────────────────▲──────────────────┘
                │                                       │
┌───────────────┴────────────────────┐   ┌──────────────┴──────────────────┐
│ main/core/  (sem Electron)         │   │ preload/                        │
│  • downloadEngine  (fila/estado)   │   │  contextBridge → window.onda    │
│  • ytDlpAdapter    (spawn + parse) │   │  (OndaApi tipada, sandbox)      │
│  • ytDlpArgs       (linha de comando)  └──────────────┬──────────────────┘
│  • formatMapper    (catálogo/plano)│                  │ IPC (ApiResult)
│  • dependencyManager (yt-dlp/ffmpeg)│   ┌──────────────▼──────────────────┐
│  • errors, logger, progressParser  │   │ renderer/  (React 19 + Vite)    │
│  • stores/ (JSON atômico)          │   │  hook useOndaApp (estado/ações) │
└───────────────▲────────────────────┘   │  componentes presentacionais    │
                │                        │  CSS modular com tokens         │
┌───────────────┴────────────────────┐   └─────────────────────────────────┘
│ main/services/                     │
│  • appCore   (orquestra tudo)      │   ┌─────────────────────────────────┐
│  • inspectService (cache TTL)      │   │ main/ipc/registerIpc            │
│  • thumbnailCache (cache em disco) │◄──┤  validação zod + ApiResult      │
└────────────────────────────────────┘   └─────────────────────────────────┘
```

**Princípios**

- **Motor puro e testável** — `DownloadEngine` depende apenas da interface `DownloadAdapter`; `YtDlpAdapter` é a implementação real (processos via `spawn` sem shell). Os testes usam um adapter falso controlável.
- **Fronteira validada** — todo `ipcMain.handle` valida a entrada com `zod` e responde `ApiResult<T>` (`{ ok: true, data }` ou `{ ok: false, error: AppError }`); exceções nunca cruzam o IPC.
- **Inspeção em duas etapas** — `inspect` executa o `yt-dlp`, gera um `inspectionId` (UUID) e guarda `MediaInfo` + catálogo de formatos normalizado em cache com TTL. O renderer envia `inspectionId` + `FormatSelection`; o main reconstrói o `DownloadPlan` e enfileira. Nenhum argumento de linha de comando vem do renderer.
- **Fluxo de download** — `yt-dlp` roda com `--newline --progress --progress-template download:ONDA_PROGRESS:%(progress)j --print after_move:ONDA_FILE:%(filepath)s`. O adapter interpreta essas linhas, emite progresso/estágios e o motor agrega múltiplos arquivos (vídeo + áudio) em um único percentual, com throttle de atualização (~110 ms).
- **Pausa, retomada e cancelamento** — pausar encerra a árvore de processos preservando os arquivos `.part`; retomar inicia um novo processo com `--continue`; cancelar/remover descarta os parciais rastreados.
- **Segurança por padrão** — `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, CSP estrita em produção, navegação e janelas novas bloqueadas, permissões do renderer negadas, protocolo customizado `onda-thumb://` restrito ao cache de miniaturas.

## Estrutura de pastas

```
YTDOWN/
├─ src/
│  ├─ shared/                  # Contratos compartilhados (sem dependência de runtime)
│  │  ├─ types.ts              # MediaInfo, DownloadJob, AppError, ErrorCode, FormatSelection…
│  │  ├─ ipc.ts                # Nomes de canais IPC (invoke e eventos)
│  │  ├─ api.ts                # Interface OndaApi exposta em window.onda
│  │  └─ providers.ts          # Catálogo de provedores + validateMediaUrl()
│  ├─ main/
│  │  ├─ index.ts              # Entrada do Electron: janela, CSP, protocolo de miniaturas, menu
│  │  ├─ core/                 # Núcleo sem Electron
│  │  │  ├─ downloadEngine.ts  # Fila, concorrência, pausa/retomada/cancelamento, eventos
│  │  │  ├─ ytDlpAdapter.ts    # Inspeção/download via yt-dlp, cookies, estágios
│  │  │  ├─ ytDlpArgs.ts       # Construção segura dos argumentos (sem shell)
│  │  │  ├─ formatMapper.ts    # Normalização de formatos, catálogo, plano de download
│  │  │  ├─ progressParser.ts  # Parser de ONDA_PROGRESS/ONDA_FILE e agregador
│  │  │  ├─ dependencyManager.ts # Resolução de binários, probe, instalação do yt-dlp
│  │  │  ├─ errors.ts          # AppError, classificação de saídas de erro, sanitização
│  │  │  ├─ logger.ts          # Log estruturado JSON Lines com redação de segredos
│  │  │  └─ stores/            # jsonFileStore, settingsStore, historyStore
│  │  ├─ services/
│  │  │  ├─ appCore.ts         # Fachada de aplicação: bootstrap, settings, fila, histórico
│  │  │  ├─ inspectService.ts  # Validação + inspeção + cache de MediaInfo/catálogo
│  │  │  └─ thumbnailCache.ts  # Cache de miniaturas em disco (validação de nome/MIME)
│  │  └─ ipc/registerIpc.ts    # Handlers tipados, validação zod e mapeamento de erros
│  ├─ preload/
│  │  ├─ index.ts              # contextBridge.exposeInMainWorld('onda', …)
│  │  └─ index.d.ts
│  └─ renderer/
│     ├─ index.html
│     └─ src/
│        ├─ main.tsx, App.tsx
│        ├─ hooks/useOndaApp.ts  # Estado central, assinaturas de eventos, ações
│        ├─ components/          # TopBar, PreviewCard, FormatPanel, ActivityPanel,
│        │                       # QueueItem, HistoryList, SettingsDialog, etc.
│        ├─ lib/                 # selection, format, color
│        └─ styles/              # tokens, base, topbar, stage, activity, overlays, responsive
├─ tests/                      # 11 suítes Vitest (195 testes)
├─ scripts/
│  ├─ setup-bin.mjs            # Baixa o yt-dlp oficial para resources/bin (SHA-256)
│  ├─ generate-icon.mjs        # Gera icon.png / icon.ico / icon.svg sem dependências
│  └─ e2e-smoke.mjs            # Smoke test E2E com Electron real + Playwright
├─ resources/                  # Ícones e binários embarcados (icon.png, icon.ico, bin/)
├─ docs/screenshot.png         # Captura usada neste README
├─ electron.vite.config.ts     # Build main/preload/renderer + plugin de CSP
├─ electron-builder.yml        # Empacotamento (NSIS, portable, dmg/zip, AppImage/deb)
├─ vitest.config.ts
└─ package.json
```

## Requisitos

- **Node.js 20+** e npm (desenvolvido e testado com Node 24.24).
- **Windows 10/11 x64**, **macOS 12+** ou **Linux x64** (o empacotamento está configurado para os três; o fluxo completo foi validado em Windows).
- **ffmpeg** disponível no `PATH` para mesclar vídeo + áudio, converter áudio e embutir legendas. Sem ele, formatos prontos (arquivo único) continuam funcionando. O Onda **detecta e orienta** a instalação, mas não baixa o ffmpeg.
- Acesso à internet para o `yt-dlp` acessar os sites e, opcionalmente, para baixar o próprio `yt-dlp`.

## Instalação e execução

```bash
# 1. Dependências
npm install

# 2. Se o binário do Electron não for baixado no postinstall:
node node_modules/electron/install.js

# 3. Baixa o yt-dlp oficial para resources/bin (com verificação SHA-256)
npm run setup:bin

# 4. Desenvolvimento com hot reload
npm run dev

# 5. Build de produção e execução
npm run build
npm start
```

O `setup:bin` baixa o asset correto para o seu sistema (`yt-dlp.exe` no Windows, `yt-dlp_macos`, `yt-dlp_linux`/`aarch64`) direto das releases oficiais em `github.com/yt-dlp/yt-dlp` e confere o SHA-256 com o arquivo `SHA2-256SUMS`. Use `npm run setup:bin -- --force` para forçar a atualização. O binário fica em `resources/bin/` (ignorado pelo git) e é incluído como recurso extra no instalador.

> **Avisos do npm 11:** mensagens como `packages have install scripts not yet covered by allowScripts` (electron-winstaller/esbuild) e `npm audit` com vulnerabilidades de dependências de desenvolvimento **não são erros de instalação** e não impedem o app de rodar. Os binários necessários já estão presentes. Para registrar a decisão e silenciar o aviso, use `npm install-scripts approve esbuild` e `npm install-scripts approve electron-winstaller` (ou `deny` para recusar explicitamente).

**Instalando o ffmpeg**

| Sistema | Comando |
| --- | --- |
| Windows (Winget) | `winget install --id Gyan.FFmpeg -e` |
| Windows (Chocolatey) | `choco install ffmpeg` |
| macOS (Homebrew) | `brew install ffmpeg` |
| Debian/Ubuntu | `sudo apt install ffmpeg` |
| Fedora | `sudo dnf install ffmpeg` |

Depois de instalar, clique em **Verificar novamente** no banner do app ou em **Configurações → Motor**. Também é possível apontar um executável específico com `ONDA_FFMPEG_PATH` (ou `FFMPEG_PATH`).

## Scripts

| Script | O que faz |
| --- | --- |
| `npm run dev` | Executa o app em modo desenvolvimento (`electron-vite dev`, HMR no renderer). |
| `npm run build` | `typecheck` + build de produção em `out/` (main, preload e renderer). |
| `npm start` | Pré-visualiza o build de produção (`electron-vite preview`). |
| `npm run typecheck` | `tsc --noEmit` para os projetos Node (main/preload/shared) e Web (renderer). |
| `npm test` | Roda a suíte Vitest uma vez (195 testes em 11 arquivos). |
| `npm run test:watch` | Vitest em modo watch. |
| `npm run e2e` | Smoke test E2E com o Electron real e `playwright-core` (requer `npm run build` antes; usa rede e ffmpeg). |
| `npm run setup:bin` | Baixa/atualiza `resources/bin/yt-dlp` com verificação SHA-256 (`-- --force` para forçar). |
| `npm run icon` | Regera `resources/icon.png`, `icon.ico` e `icon.svg` via `scripts/generate-icon.mjs`. |
| `npm run dist` | Build + empacotamento com `electron-builder` para o sistema atual (saída em `release/`). |
| `npm run dist:win` | Build + empacotamento para Windows (NSIS + portable, x64). |

## Como usar

1. **Cole o link** de um vídeo, faixa ou reel na barra superior (ou use o botão de colar). O provedor reconhecido aparece como um selo colorido. Pressione **Enter** ou clique em **Analisar**.
2. **Confira a prévia** — miniatura, título, canal, duração e metadados. Se algo falhar, o cartão de erro explica o motivo e oferece a ação adequada (tentar novamente, abrir cookies, abrir motor).
3. **Escolha o formato**:
   - **Vídeo**: qualidade (Melhor ou uma resolução), contêiner MP4/MKV e legenda opcional (manual/automática, embutida ou separada).
   - **Áudio**: MP3, AAC (`.m4a`), Opus, FLAC ou WAV.
   - O rodapé do painel resume o que será baixado, com estimativa de tamanho quando disponível.
4. **Baixe** — clique em **Baixar vídeo** / **Baixar áudio** (ou `Ctrl+Enter`). O item entra na fila à direita e começa a baixar respeitando o limite de downloads simultâneos.
5. **Acompanhe e controle** — cada cartão da fila mostra progresso (%, velocidade, ETA), estágio de pós-processamento e ações: pausar, retomar, cancelar, tentar novamente, remover e abrir pasta.
6. **Histórico** — a aba **Histórico** lista downloads concluídos, falhos e cancelados, com busca e filtros, botão para reanalisar o link ou abrir a pasta do arquivo.

**Atalhos de teclado**

| Atalho | Ação |
| --- | --- |
| `Ctrl/Cmd + K` | Focar e selecionar a barra de link. |
| `Enter` | Analisar o link (com o foco na barra de link). |
| `Ctrl/Cmd + Enter` | Adicionar o download à fila (com uma prévia aberta). |
| `Ctrl/Cmd + ,` | Abrir Configurações. |
| `Esc` | Fechar diálogos. |

**Configurações**

- **Downloads** — pasta de destino, downloads simultâneos (1–4), qualidade e contêiner padrão de vídeo, formato padrão de áudio. Os padrões são aplicados ao analisar um link; itens já na fila mantêm o destino da época em que foram adicionados.
- **Motor** — status, versão, origem e caminho do `yt-dlp` e do `ffmpeg`; instalar/atualizar o `yt-dlp`; instruções para o `ffmpeg`.
- **Cookies** — seleção do arquivo `cookies.txt` (Netscape), remoção e instruções de exportação.
- **Sobre e diagnóstico** — versão, plataforma, pasta de dados, arquivo de log e atalhos para abrir as pastas.

## Provedores e links aceitos

A validação em `src/shared/providers.ts` é **sintática** (nenhuma requisição de rede é feita nela) e normaliza o endereço para a forma canônica antes de chamar o `yt-dlp`.

| Provedor | Exemplos de links | Normalização |
| --- | --- | --- |
| YouTube | `youtube.com/watch?v=…`, `youtu.be/…`, `/shorts/…`, `/embed/…`, `/live/…`, `m.` e `youtube-nocookie.com` | `https://www.youtube.com/watch?v=<id>` |
| Vimeo | `vimeo.com/123456`, `player.vimeo.com/video/123456` | `https://vimeo.com/<id>` |
| TikTok | `tiktok.com/@user/video/…`, `/photo/…`, `vm.tiktok.com/…`, `tiktok.com/t/…` | mantém o link (resolve redirecionamentos no yt-dlp) |
| Instagram | `/reel/…`, `/p/…`, `/stories/…` | remove parâmetros de rastreamento |
| X (Twitter) | `x.com/user/status/…`, `twitter.com/user/status/…` | mantém o link |
| Facebook | `/watch?v=…`, `fb.watch/…`, `/user/videos/…` | mantém o link |
| SoundCloud | `soundcloud.com/artist/track`, `on.soundcloud.com/…` | mantém o link |
| Twitch | `twitch.tv/videos/…`, `clips.twitch.tv/…`, `twitch.tv/user/clip/…` | mantém o link |
| Dailymotion | `dailymotion.com/video/…`, `dai.ly/…` | link canônico |
| Reddit | `reddit.com/r/…/comments/…`, `v.redd.it/…` | mantém o link |
| Link direto | URLs `http(s)` terminadas em `.mp4`, `.webm`, `.mkv`, `.mov`, `.mp3`, `.m4a`, `.flac`, `.opus`, `.wav`, `.m3u8`… | mantém o link (provedor “Link direto”) |
| Web (genérico) | demais sites suportados pelo `yt-dlp` | mantém o link (provedor “Web”) |

**Links recusados com mensagem específica**

- Playlists (`/playlist`, `list=` sem vídeo, sets do SoundCloud, showcases do Vimeo, playlists do Dailymotion) → “Playlists não são suportadas”.
- Canais, perfis, buscas, páginas iniciais e contas → “Canal não suportado”.
- Protocolos diferentes de `http`/`https`, URLs com credenciais embutidas, links longos demais ou incompletos → “Link inválido”.
- Transmissões ao vivo e estreias agendadas detectadas na inspeção → “Transmissão ao vivo não suportada”.
- Conteúdo protegido por DRM → “Conteúdo protegido por DRM”.

## Formatos e qualidade

**Vídeo (MP4/MKV)**

- A qualidade “Melhor” escolhe a maior resolução disponível (arredondada para buckets padrão: 4320p, 2160p/4K, 1440p, 1080p, 720p, 480p, 360p, 240p, 144p). Também é possível fixar uma resolução.
- A seleção combina formatos: vídeo + melhor áudio disponível → `-f <videoId>+<audioId> --merge-output-format mp4|mkv` quando necessário; formatos já combinados são usados diretamente, com `--remux-video` se o contêiner diferir do pedido.
- Em MP4 há preferência por H.264 + AAC; em MKV por AV1/HEVC/VP9 + Opus/AAC, priorizando faixas SDR e formatos progressivos quando os tamanhos são equivalentes.
- Sem faixa de áudio disponível, o vídeo é baixado sem áudio (indicado no resumo).

**Áudio**

| Formato | Extensão | Observação |
| --- | --- | --- |
| MP3 | `.mp3` | Compatível com tudo; convertido em alta qualidade (VBR 0). |
| AAC | `.m4a` | Eficiente e leve. |
| Opus | `.opus` | Melhor compressão. |
| FLAC | `.flac` | Sem perdas. |
| WAV | `.wav` | Sem compressão. |

O modo áudio prefere a melhor faixa somente-áudio (maior bitrate) e recorre a um formato combinado quando não há faixa dedicada. O `ffmpeg` é obrigatório nesse modo.

**Legendas**

- Legendas manuais têm prioridade sobre automáticas do mesmo idioma; `live_chat` é ignorado.
- A ordenação prioriza `pt`, `pt-BR`, `es`, `en` e depois os demais idiomas.
- Embutir no vídeo usa `--embed-subs`; separadas são gravadas pelo `yt-dlp` ao lado do arquivo (`.srt`/`.vtt`).

**Nomes dos arquivos**

- Padrão: `%(title).100B [%(id)s].%(ext)s` (título truncado em 100 bytes + id do vídeo), com `--windows-filenames`.
- Os downloads usam `--continue --retries 10 --fragment-retries 10 --socket-timeout 20 --no-playlist --ignore-config --no-colors`.

## Dependências: yt-dlp e ffmpeg

**Ordem de resolução dos binários**

1. Variável de ambiente: `ONDA_YTDLP_PATH` ou `YTDLP_PATH`; `ONDA_FFMPEG_PATH` ou `FFMPEG_PATH` (arquivo executável ou pasta que o contenha).
2. Binário gerenciado pelo app: `<userData>/bin/yt-dlp[.exe]`.
3. Binário embarcado: `resources/bin/` (em desenvolvimento) ou `resources/bin` (no app empacotado).
4. `PATH` do sistema.

**Instalação automática do yt-dlp**

- Disponível no banner “Falta o motor de downloads (yt-dlp)” e em **Configurações → Motor** (botão Instalar/Atualizar).
- Baixa o asset oficial da release mais recente (`github.com/yt-dlp/yt-dlp/releases/latest/download/…`), consulta `SHA2-256SUMS` e **confere o SHA-256** do arquivo antes de instalá-lo. Se o arquivo de somas não estiver acessível, registra um aviso no log e prossegue pela conexão HTTPS oficial.
- Instala em `<userData>/bin/`, executa o binário com `--version` para confirmar que funciona e atualiza o status na interface. Duas instalações simultâneas são bloqueadas.
- O **ffmpeg não é baixado automaticamente**; o app mostra o comando adequado ao sistema operacional e a alternativa via variável de ambiente.

## Cookies de sessão

Use cookies quando um site exigir login para liberar um conteúdo que você já tem direito de acessar (por exemplo, vídeos com restrição de idade ou membros de um canal do qual você participa).

- **Formato aceito**: `cookies.txt` no formato **Netscape** (o mesmo usado pelo `yt-dlp`/`curl`). O arquivo é validado ao salvar: precisa existir, não pode ser vazio, ter mais de 10 MB nem ser um diretório; o conteúdo deve ter o cabeçalho `# Netscape HTTP Cookie File`/`# HTTP Cookie File` ou linhas tabuladas com domínio válido.
- **Como exportar**: no navegador em que você já está conectado, use uma extensão de sua confiança que exporte cookies no formato Netscape para o site desejado. Salve o `.txt` no computador e selecione-o em **Configurações → Cookies**.
- **Privacidade**: o arquivo permanece no seu computador e é passado ao `yt-dlp` via `--cookies <caminho>`. O conteúdo dos cookies nunca é gravado nos logs; apenas o caminho do arquivo pode aparecer no diagnóstico.
- **Transparência**: o Onda **não** contorna DRM, bloqueios regionais, anúncios, limites de acesso ou autenticação. Se o site pedir login, o erro “Acesso pede autenticação” orienta a configurar cookies ou atualizar o `yt-dlp`. Cookies inválidos geram o erro “Arquivo de cookies inválido” com a causa.

## Dados locais e logs

**Pastas de dados do aplicativo (`userData`)**

| Sistema | Caminho padrão |
| --- | --- |
| Windows | `%APPDATA%\Onda` |
| macOS | `~/Library/Application Support/Onda` |
| Linux | `~/.config/Onda` |

Conteúdo:

- `settings.json` — configurações (sanitizadas na leitura; arquivo corrompido vai para quarentena `*.corrupt-<timestamp>` e os padrões são restaurados).
- `history.json` — últimas 200 entradas de histórico (mais recentes primeiro).
- `thumbnails/` — cache de miniaturas servido por `onda-thumb://cache/<sha256>.<ext>` (com limite de tamanho e entradas antigas removidas).
- `bin/` — `yt-dlp` instalado pelo próprio app.
- `logs/onda.log` — log estruturado em **JSON Lines**, com rotação, campos `ts`, `level`, `component`, `message` e contexto; segredos e URLs de cookies são redigidos.

**Variáveis de ambiente úteis**

| Variável | Efeito |
| --- | --- |
| `ONDA_USER_DATA` | Sobrescreve a pasta de dados (útil para testes e perfis isolados). |
| `ONDA_DOWNLOAD_ROOT` | Pasta raiz para o destino padrão (`<raiz>/Onda`). |
| `ONDA_YTDLP_PATH` / `YTDLP_PATH` | Caminho do `yt-dlp`. |
| `ONDA_FFMPEG_PATH` / `FFMPEG_PATH` | Caminho do `ffmpeg`. |
| `ONDA_DEVTOOLS=1` | Habilita DevTools também no app empacotado. |
| `ONDA_LOG_CONSOLE=1` | Espelha o log estruturado no console. |

## Tratamento de erros

Todo erro exibido ao usuário é um `AppError`:

```ts
interface AppError {
  code: ErrorCode
  title: string      // curto, em pt-BR
  message: string    // explicação do que aconteceu
  hint?: string      // o que fazer a seguir
  detail?: string    // saída técnica sanitizada (opcional, expansível)
  retryable: boolean // habilita "Tentar novamente"
}
```

As saídas do `yt-dlp`/`ffmpeg` passam por `classifyToolError`, que remove códigos ANSI, seleciona linhas relevantes e limita o tamanho do diagnóstico (`sanitizeDiagnostic`).

| Código | Quando ocorre | Ação sugerida |
| --- | --- | --- |
| `INVALID_INPUT` | Entrada inválida em IPC/serviço, operação sobre job inexistente, remover job ativo. | Corrigir a ação; recarregar a prévia. |
| `INVALID_URL` | Link vazio, malformado, incompleto ou com protocolo/credenciais não aceitos. | Conferir e colar o endereço novamente. |
| `PLAYLIST_UNSUPPORTED` | Link de playlist ou extrator devolveu uma lista. | Usar o link de uma mídia individual. |
| `LIVE_UNSUPPORTED` | Transmissão ao vivo ou estreia agendada. | Aguardar o fim da transmissão e usar o vídeo gravado. |
| `YTDLP_MISSING` | `yt-dlp` não encontrado. | Instalar pelo banner/Configurações → Motor ou definir `ONDA_YTDLP_PATH`. |
| `FFMPEG_MISSING` | `ffmpeg` necessário (mesclar, converter, embutir) e ausente. | Instalar o `ffmpeg` e verificar novamente. |
| `COOKIES_INVALID` | Arquivo de cookies inexistente, vazio, inválido ou grande demais. | Selecionar um `cookies.txt` Netscape válido. |
| `DRM_PROTECTED` | Conteúdo protegido por DRM. | Não é suportado; escolher outro conteúdo. |
| `GEO_RESTRICTED` | Conteúdo indisponível na sua região. | Não é contornado pelo app. |
| `AGE_RESTRICTED` | Restrição de idade. | Configurar cookies de uma conta autorizada. |
| `PRIVATE_VIDEO` | Conteúdo privado/removido. | Usar cookies de uma conta com acesso, se for o caso. |
| `LOGIN_REQUIRED` | O site pediu login/verificação (inclusive “confirme que não é um robô”). | Configurar cookies de sessão ou atualizar o `yt-dlp`. |
| `ACCESS_BLOCKED` | Bloqueio de acesso (ex.: HTTP 403). | Atualizar o `yt-dlp`; tentar cookies; aguardar. |
| `RATE_LIMITED` | Muitas requisições (HTTP 429). | Aguardar alguns minutos e tentar novamente. |
| `UNAVAILABLE` | Vídeo/faixa removido, expirado ou formato pedido indisponível. | Conferir o link no navegador; escolher outro formato. |
| `UNSUPPORTED_URL` | URL não suportada pelo extrator ou formato pedido inexistente. | Conferir o link e a seleção. |
| `NETWORK_ERROR` | Falha de DNS/conexão/timeout de leitura. | Verificar a conexão e tentar novamente. |
| `TIMEOUT` | Inspeção ou dependência excedeu o tempo limite. | Tentar novamente. |
| `POSTPROCESSING_FAILED` | Falha no `ffmpeg` (mesclagem/conversão). | Verificar o `ffmpeg` e o espaço em disco. |
| `OUTPUT_NOT_FOUND` | O download terminou sem arquivo de saída identificável. | Tentar novamente e verificar a pasta de destino. |
| `DISK_FULL` | Sem espaço em disco. | Liberar espaço ou mudar a pasta de destino. |
| `PERMISSION_DENIED` | Sem permissão de escrita/execução (pasta, binário, arquivo em uso). | Escolher outra pasta, fechar instâncias ou verificar o antivírus. |
| `EXTRACTION_FAILED` | Falha não classificada ao extrair/estruturar a mídia. | Tentar novamente; atualizar o `yt-dlp`; ver os detalhes técnicos/logs. |
| `CANCELLED` | Operação cancelada pelo usuário. | — |
| `INTERNAL_ERROR` | Erro inesperado no aplicativo ou na instalação do `yt-dlp`. | Tentar novamente; consultar o log. |

Avisos do `yt-dlp` (como a ausência de runtime JavaScript) não são tratados como erro.

## Segurança e privacidade

- **Processo de renderer isolado**: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`; o renderer só enxerga `window.onda` (preload com `contextBridge`).
- **CSP** injetada no HTML pelo plugin `onda-csp` do Vite: em produção `default-src 'self'`, `script-src 'self'`, `connect-src 'self'`, `media-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-src 'none'`; imagens aceitam `onda-thumb:`, `https:`, `http:`, `data:` e `blob:` (miniaturas remotas).
- **Sem shell**: o `yt-dlp` é executado com `spawn` e array de argumentos; a URL e os caminhos nunca passam por interpretação de shell. Argumentos de formato vêm de um plano validado no main.
- **IPC validado**: todas as entradas são checadas com `zod`; nenhum caminho ou argumento arbitrário do renderer chega ao processo filho.
- **Navegação bloqueada**: `setWindowOpenHandler` nega novas janelas (links `http(s)` externos vão para o navegador do sistema via `shell.openExternal`), `will-navigate` é bloqueado e `will-attach-webview` é negado.
- **Permissões negadas**: todos os pedidos de permissão do renderer (câmera, microfone, geolocalização, notificações, clipboard etc.) são recusados; copiar usa um IPC dedicado (`onda:system:write-clipboard`).
- **Protocolo de miniaturas restrito**: `onda-thumb://cache/<arquivo>` só serve arquivos com nome no formato seguro (hash + extensão de imagem) dentro da pasta de cache.
- **Processos filhos vigiados**: pausa/cancelamento encerram a árvore de processos; limites de tamanho e timeout protegem inspeção e dependências.
- **Logs com redação**: cookies, tokens e cabeçalhos sensíveis não são gravados; o log fica apenas no computador do usuário.

## Testes

**Unitários (Vitest)** — `npm test`

11 arquivos, **195 testes**:

| Arquivo | Cobertura |
| --- | --- |
| `tests/providers.test.ts` | Normalização e rejeição de links em todos os provedores, texto de compartilhamento, protocolos, credenciais, playlists/canais. |
| `tests/formatMapper.test.ts` | Normalização de formatos (DRM, storyboards, codecs), catálogo, mapeamento de metadados/legendas, plano de download para vídeo/áudio/legendas e erros. |
| `tests/progressParser.test.ts` | Parser de `ONDA_PROGRESS`/`ONDA_FILE`, estágios de pós-processamento, agregador de múltiplos arquivos, ETA e limites. |
| `tests/errors.test.ts` | `appError`, `fail`, `toAppError`, sanitização de diagnóstico e classificação de ~20 tipos de erro. |
| `tests/ytDlpArgs.test.ts` | Argumentos de inspeção e download (mesclagem, remux, legendas, áudio, cookies, ffmpeg, template), sem interpolação de shell. |
| `tests/ytDlpAdapter.test.ts` | Validação de cookies Netscape, detecção de `yt-dlp`/`ffmpeg` ausentes, cancelamento e binário inexistente. |
| `tests/downloadEngine.test.ts` | Fila e concorrência, throttle de progresso, estágios, falha/retry, pausa/retomada com parciais, cancelamento, remoção, `clearFinished`, `dispose`. |
| `tests/stores.test.ts` | Escrita atômica, quarentena de JSON corrompido, sanitização de configurações, histórico (ordem, limite de 200, entradas inválidas). |
| `tests/dependencyManager.test.ts` | Prioridade de resolução (env → gerenciado → embarcado → PATH), parsing de versões, `probeBinary`, lock de instalação. |
| `tests/inspectService.test.ts` | Validação, dependências, cookies, cache de miniaturas, TTL, limite de registros, erros e live/playlist. |
| `tests/appCore.test.ts` | Bootstrap e log JSON Lines, persistência de configurações, validação de patches (pasta, cookies, limites), operações inválidas, histórico. |

**E2E (Electron real + Playwright)** — `npm run e2e`

O script `scripts/e2e-smoke.mjs` sobe o build de produção em pastas temporárias isoladas (`ONDA_USER_DATA`/`ONDA_DOWNLOAD_ROOT` próprios) e cobre, com verificação de 63 critérios:

- Tela inicial, detecção de `yt-dlp` e `ffmpeg`, pasta de destino padrão.
- Inspeção real de um vídeo do YouTube, prévia, qualidades, chip de provedor.
- Alternância Vídeo/Áudio, seleção de MP3 e de vídeo MP4, enfileiramento pela interface.
- Conclusão dos downloads, arquivos `.mp4`/`.mp3` no disco, ausência de temporários, histórico atualizado.
- Pausa e retomada de download, inclusive com link direto MP4 de ~21 MB: preservação do `.part`, retomada com `--continue`, progresso real com %, velocidade e ETA.
- Cancelamento com descarte de parciais e registro no histórico; remoção da fila.
- Erros claros: playlist, vídeo indisponível e link inválido.
- Configurações: downloads (salvar e persistir), motor (versões/origens), cookies inválidos rejeitados com `COOKIES_INVALID`, sobre/diagnóstico.
- Histórico: busca, cancelamento do diálogo de limpeza, persistência após fechar e reabrir o app.
- Cenário sem `yt-dlp` embarcado: banner de dependência ausente, instalação automática pelo botão, conferência independente do SHA-256 com `SHA2-256SUMS` oficial e inspeção funcionando em seguida.

As capturas de cada passo são salvas em `<tmp>/onda-e2e-<timestamp>/shots` (ou em `ONDA_E2E_OUT`). Variáveis: `ONDA_E2E_OUT`, `ONDA_E2E_VIDEO` (outro vídeo de teste), `ONDA_E2E_SKIP_INSTALL=1` (pula o cenário de instalação).

**Validação local**

```text
npm run typecheck   → sem erros
npm test            → 11 arquivos, 195 testes aprovados
npm run build       → out/main, out/preload e out/renderer gerados
npm run e2e         → smoke E2E aprovado (rede + ffmpeg + Electron real)
```

## Empacotamento

A configuração fica em `electron-builder.yml`:

- **Saída**: `release/`.
- **Windows**: instalador NSIS (x64, permite escolher a pasta, atalhos na área de trabalho e menu Iniciar, não remove dados do usuário ao desinstalar) e versão portable (`Onda-1.0.0-portable.exe`). Ícone `resources/icon.ico`.
- **macOS**: `dmg` e `zip` (ícone `resources/icon.png`, categoria utilitários).
- **Linux**: `AppImage` e `deb` (categoria AudioVideo).
- **Recursos extras**: `resources/icon.png` → `icon.png` e `resources/bin` → `bin` (o `yt-dlp` embarcado é encontrado em `process.resourcesPath/bin`).
- **Código**: `out/**` + `package.json` dentro do `asar`; sem source maps.

```bash
npm run dist       # empacota para o sistema atual
npm run dist:win   # gera NSIS + portable no Windows
```

Os artefatos gerados não são assinados digitalmente. Para distribuição pública, configure a assinatura de código do Windows/macOS (e notarização no macOS) no `electron-builder.yml` ou via variáveis de ambiente do `electron-builder`.

## Limitações e uso responsável

- **Somente mídia individual**: playlists, canais, perfis, buscas, transmissões ao vivo e estreias agendadas não são suportados.
- **Sem DRM**: o Onda não remove, contorna ou quebra proteções DRM, bloqueios regionais, anúncios ou restrições de autenticação.
- **Disponibilidade depende de terceiros**: os sites mudam com frequência; mantenha o `yt-dlp` atualizado (Configurações → Motor → Atualizar). Alguns conteúdos podem exigir cookies de sessão válidos.
- **ffmpeg é responsabilidade do usuário**: sem ele, não há mesclagem de vídeo + áudio, conversão de áudio nem incorporação de legendas.
- **Idioma e região**: a interface e as mensagens estão em português do Brasil; a disponibilidade de formatos e metadados varia por site, região e conta.
- **Uso responsável**: baixe apenas conteúdo que você tem direito de acessar. Respeite os termos de uso, os direitos autorais e a privacidade de cada site e criador. O arquivo `cookies.txt` equivale à sua sessão: nunca o compartilhe.

## Solução de problemas

| Sintoma | O que fazer |
| --- | --- |
| Banner “Falta o motor de downloads (yt-dlp)” | Clique em **Instalar yt-dlp** ou rode `npm run setup:bin` em desenvolvimento; alternativa: defina `ONDA_YTDLP_PATH`. |
| Banner “ffmpeg não encontrado” | Instale o ffmpeg (tabela em [Instalação](#instalação-e-execução)), clique em **Verificar novamente** ou defina `ONDA_FFMPEG_PATH`. |
| “Conteúdo indisponível” / “Acesso pede autenticação” | Confira o link no navegador; atualize o `yt-dlp`; para conteúdo da sua conta ou com restrição de idade, configure cookies em **Configurações → Cookies**. |
| “Falha na verificação do yt-dlp” | A soma SHA-256 do arquivo baixado não confere com a oficial: verifique proxy, antivírus ou firewall e tente novamente. |
| “Não foi possível usar esta pasta” / “Sem permissão” | Escolha uma pasta gravável na sua pasta de usuário e verifique se o arquivo não está aberto em outro programa. |
| Download pausado não retoma | Verifique se o arquivo `.part` continua na pasta de destino e se há espaço em disco; cancele e baixe de novo se necessário. |
| Download lento ou travado em “Iniciando…” | Verifique a conexão; cancele e tente novamente (o `yt-dlp` tenta reconectar automaticamente até 10 vezes). |
| `npm install` termina com avisos de `install-scripts` ou `npm audit` | São avisos do npm 11, não falhas. Prossiga com `npm run dev` ou `npm start`; se quiser, aprove os scripts com `npm install-scripts approve esbuild` / `npm install-scripts approve electron-winstaller`. |
| App não abre (Windows) | Execute `node node_modules/electron/install.js` após `npm install`; em builds empacotados sem assinatura, o SmartScreen pode pedir confirmação. |
| Precisa de diagnóstico | **Configurações → Sobre e diagnóstico → Abrir pasta de logs** e inspecione `logs/onda.log` (JSON Lines). Ao relatar um problema, remova dados pessoais do log. |

## Licença

MIT — consulte `package.json`. O Onda é um projeto local que utiliza ferramentas de código aberto de terceiros (`yt-dlp`, `ffmpeg`, Electron, React e outras listadas em `package.json`), cada uma sujeita às suas próprias licenças.


npm run dist:win



















