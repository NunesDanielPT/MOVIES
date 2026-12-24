<p align="center">
  <img src="docs/images/banner.jpg" alt="MOVIESFLIX" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white&style=for-the-badge" />
  <img src="https://img.shields.io/badge/Node.js-20-339933?logo=node.js&logoColor=white&style=for-the-badge" />
  <img src="https://img.shields.io/badge/MySQL-8-4479A1?logo=mysql&logoColor=white&style=for-the-badge" />
  <img src="https://img.shields.io/badge/Docker-Portainer-2496ED?logo=docker&logoColor=white&style=for-the-badge" />
  <img src="https://img.shields.io/badge/uTorrent-WebUI-76B83F?style=for-the-badge" />
  <img src="https://img.shields.io/badge/ffmpeg-MP4-007808?logo=ffmpeg&logoColor=white&style=for-the-badge" />
</p>

<p align="center">
  <b>Streaming self-hosted de filmes e séries, ao estilo Netflix</b> — com um painel de administração para controlar <b>tudo</b>:<br/>
  pesquisa no IMDb, torrents (YTS.mx, Jackett/Prowlarr, uTorrent), biblioteca, legendas, discos, pedidos, utilizadores, migração, logs e auditoria.
</p>

<p align="center">
  <a href="#-instalação-passo-a-passo-portainer"><b>🚀 Instalar</b></a> ·
  <a href="#-capturas-de-ecrã"><b>🖼️ Capturas</b></a> ·
  <a href="#-funcionalidades"><b>✨ Funcionalidades</b></a> ·
  <a href="portainer/"><b>🐳 Stack para o Portainer</b></a>
</p>

---

## 🖼️ Capturas de ecrã

### O site

<p align="center"><img src="docs/images/site-home.jpg" alt="Página inicial" width="100%" /></p>

<table>
  <tr>
    <td width="66%"><img src="docs/images/site-detail.jpg" alt="Detalhe de uma série com episódios" /></td>
    <td width="34%" rowspan="2" align="center"><img src="docs/images/site-mobile.jpg" alt="No telemóvel" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/site-login.jpg" alt="Login" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Detalhe com temporadas e episódios · Login com <i>Lembrar sessão</i></sub></td>
    <td align="center"><sub>No telemóvel, com barra de navegação em baixo</sub></td>
  </tr>
</table>

### O painel de administração

<p align="center"><img src="docs/images/admin-dashboard.jpg" alt="Painel" width="100%" /></p>

<table>
  <tr>
    <td width="50%"><img src="docs/images/admin-search.jpg" alt="Procurar" /><br/><sub><b>Procurar</b> — IMDb + torrents agrupados por repositório (YTS.mx primeiro)</sub></td>
    <td width="50%"><img src="docs/images/admin-torrents.jpg" alt="Torrents" /><br/><sub><b>Torrents</b> — uTorrent ao vivo, ações em lote, guardar na biblioteca</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/admin-library.jpg" alt="Biblioteca" /><br/><sub><b>Biblioteca</b> — posters ou tabela, edição, apagar em lote</sub></td>
    <td><img src="docs/images/admin-requests.jpg" alt="Pedidos" /><br/><sub><b>Pedidos</b> — dados do IMDb e torrents verificados sozinhos</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/admin-disks.jpg" alt="Discos" /><br/><sub><b>Discos</b> — espaço, leitura/escrita em tempo real, pasta dos torrents</sub></td>
    <td><img src="docs/images/admin-migration.jpg" alt="Migração" /><br/><sub><b>Migração</b> — de MongoDB/MySQL/PostgreSQL/SQL Server/SQLite, campo a campo com arrastar e largar</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/admin-mesh.jpg" alt="APIMesh" /><br/><sub><b>APIMesh</b> — partilhar o catálogo com outros servidores MOVIESFLIX</sub></td>
    <td><img src="docs/images/admin-ffmpeg.jpg" alt="Conversão" /><br/><sub><b>Conversão para MP4</b> — ffmpeg em listas, com NVIDIA ou Intel</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/admin-upload.jpg" alt="Enviar vídeo" /><br/><sub><b>Enviar vídeo</b> — fica {imdbid}.mp4, convertido se for preciso</sub></td>
    <td><img src="docs/images/intro.jpg" alt="Introdução" /><br/><sub><b>Introdução</b> antes dos filmes (liga/desliga no painel)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/admin-logs.jpg" alt="Logs" /><br/><sub><b>Logs</b> — cada pedido recebido e enviado, com headers e payloads</sub></td>
    <td><img src="docs/images/admin-audit.jpg" alt="Auditoria" /><br/><sub><b>Auditoria</b> — quem fez o quê, quando, e o que mudou</sub></td>
  </tr>
</table>

---

## 🧩 Como está montado

```mermaid
flowchart LR
  U((Utilizadores)) -->|https| W[Site<br/>React · /]
  A((Admin)) -->|https| P[Painel<br/>React · /admin]
  W --> API
  P --> API
  subgraph Servidor [Servidor · Docker]
    API[API<br/>Node.js + Express<br/>:4000]
    API --> DB[(MySQL<br/>base movies)]
    API --> FS[[Discos<br/>movies/ · series/]]
    API --> FF[ffmpeg<br/>conversão para MP4]
  end
  API --> UT[uTorrent WebUI]
  API --> IMDB[IMDb]
  API --> YTS[YTS.mx]
  API --> JK[Jackett / Prowlarr]
  API --> OS[OpenSubtitles]
```

| Componente | Tecnologia | Onde |
|---|---|---|
| **Site** (catálogo + player) | React + Vite | `web/` → servido em `/` |
| **Admin** (painel) | React + Vite | `admin/` → servido em `/admin` |
| **API** | Node.js + Express + MySQL | `api/` → servida em `/api` |

---

## ✨ Funcionalidades

### 🍿 Site
- Login com **Lembrar sessão**, contas por utilizador (cada um com a sua cor/avatar)
- Destaque rotativo, filas *Continuar a ver*, *A minha lista*, *Adicionados recentemente*, *Mais vistos* (top 10), *Filmes*, *Séries*, *Melhor avaliados* e filas por género
- Página de detalhe com sinopse, rating IMDb, géneros; nas séries: temporadas, episódios e progresso de cada um
- **Introdução MOVIESFLIX** antes de cada filme/episódio (animação com o logotipo e som sintetizado; liga/desliga e frequência no painel)
- Títulos de outros servidores do **APIMesh** misturados com os teus, sem indicação de origem (sem duplicados: se já tiveres o título, fica o teu)
- Player com **escolha de legendas** durante a reprodução: a legenda guardada na biblioteca ou qualquer uma do **OpenSubtitles** nas línguas configuradas (a última língua escolhida fica memorizada); retomar onde ficaste, contagem para o **próximo episódio**
- Pesquisa instantânea, páginas Filmes/Séries com filtros e ordenação
- No telemóvel: barra de navegação em baixo (Início, Séries, Filmes, Lista, Pedidos)
- **Pedidos**: o utilizador procura no IMDb e pede um título; vê o estado do pedido

### 🛠️ Painel de administração
- **Painel**: contagens, visualizações, downloads em curso, espaço em disco, mais vistos, atividade recente, títulos sem imagem/legenda/IMDb
- **Procurar**: pesquisa no IMDb e, para cada título encontrado, vai buscar os torrents às fontes certas — filmes à API YTS pelo IMDb ID (`?query_term=tt…`) e ao Torznab; séries ao Torznab (Jackett/Prowlarr), com temporada/episódio. Um clique envia para o uTorrent com os dados do IMDb guardados para a importação; sem torrents → **Adicionar aos pedidos**
- **Torrents**: adicionar magnet/URL (vários de uma vez) ou ficheiros `.torrent` (arrastar e largar), iniciar/pausar/parar/verificar, **Retomar** (resolve o *“Invalid download state, try resuming”*), apagar com ou sem ficheiros, ações em lote, ficheiros de cada torrent, velocidades e ETA ao vivo
- **Procurar** mostra as tuas **últimas 10 pesquisas** por cima do top 10 do IMDb
- **Biblioteca → resumo e análise de problemas** (topo da página, em Ant Design): número de filmes, séries/episódios, espaço ocupado (por tipo e, ao passar o rato, por disco) e a percentagem de títulos sem problemas. Por baixo, a **análise de problemas** conta, em filmes e em episódios: ficheiro não encontrado, disco não configurado, ficheiro ilegível, sem som no browser, vídeo incompatível, sem legenda, legenda dessincronizada, duplicados, sem poster, não é MP4, sem IMDb ID, sem sinopse e por analisar. Um clique no número filtra a lista só com esses títulos (nas séries, as séries com algum episódio assim); o filtro aparece como etiqueta na barra e tira-se no ✕. Tudo vem da base de dados, sem ir aos discos (`GET /api/admin/library/stats`, filtro `?issue=` em `/api/admin/media` e `/api/admin/series`, `api/src/lib/libstats.js`)
- **Biblioteca → língua de cada título**: bandeira (imagem SVG, que também aparece no Windows) com o código da língua original no canto do poster, coluna **Língua** na tabela (com as bandeiras das faixas de áudio do ficheiro), filtro **Língua** na barra e bandeiras com contagens no resumo do topo (um clique filtra). De onde vem a língua: **títulos novos** → o IMDb, perguntado uma vez ao adicionar (ou ao mudar o IMDb ID); **o resto da biblioteca** (e o que o IMDb não souber) → o **Whisper**, que ouve 2 min a meio do título (só as partes com voz, em 4 janelas de 30 s, e faz a média), sem transcrever; se não tiver certeza ouve também a 25% e a 75%. Corre um título de cada vez, só quando o Whisper está livre, e uma série é ouvida uma só vez. Se continuar sem certeza, o título fica sem língua, em vez de ficar com uma errada. Precisa do Whisper ligado e do contentor `movies-whisper` atualizado (`POST /detect`). No editor do filme ou da série escolhe-se à mão (**Língua original**), e essa nunca é substituída; **Automática** volta a perguntar ao IMDb. As línguas das faixas de áudio são lidas pelo ffprobe na análise que já corre (`media.lang`, `lang_src`, `lang_detect_at`, `audio_langs`; `api/src/lib/lang.js`, `admin/src/lang.jsx`; filtro `?lang=` em `/api/admin/media` e `/api/admin/series`)
- **Novidades** (menu Sistema): o que mudou no MOVIESFLIX, a partir dos pull requests do GitHub. Mostra os que estão em preparação e os integrados, agrupados por mês, com a descrição de cada um, uma pesquisa e a ligação para o GitHub. Cada alteração diz se já está **instalada** neste servidor ou se está **por instalar** (a imagem tem o commit e a data do build: `APP_VERSION`, `BUILD_DATE`). O menu mostra quantas novidades ainda não foram vistas. A API vai ao GitHub sozinha de 12 em 12 h (2× por dia; muda-se em **Definições → Novidades**), com ETag; sem chave o GitHub só aceita 60 pedidos por hora por IP público, partilhados com o que sai pela mesma ligação, por isso pode pôr-se lá uma chave do GitHub opcional (`GITHUB_TOKEN`, 5000 por hora). Quando o GitHub limita, espera pela hora que ele indica. Guarda uma cópia na tabela `changelog`, por isso a página funciona sem rede. Para um fork, usa `CHANGELOG_REPO=dono/nome` (`GET /api/admin/changelog`, `?refresh=1` para ir já ao GitHub; `api/src/lib/changelog.js`)
- **Biblioteca → aviso de compatibilidade**: a API lê os cabeçalhos de cada ficheiro (ffprobe) para saber se toca bem no browser. Se um ficheiro não estiver acessível (apagado, movido, caminho errado ou disco desligado), o título fica por analisar e a análise tenta de hora a hora; o aviso diz isso e **Ver quais** lista esses títulos com o disco, o caminho, o motivo, **Analisar agora** e o atalho para editar (`GET /api/admin/compat/pending`)
- **Biblioteca → tamanho dos ficheiros**: o tamanho de cada vídeo fica guardado na base de dados (`media.file_size`), por isso a lista não vai aos discos. Só os títulos novos, ou com o ficheiro mudado (conversão, envio, mudança de nome, disco ou caminho), são medidos; se o disco não responder em ~1,5 s aparecem como **…** e chegam sozinhos uns segundos depois. Os tamanhos guardados são confirmados em fundo ao fim de 7 dias (ficheiros em falta, ao fim de 1 hora).
- **Compressão**: a API comprime em gzip as respostas de texto (JSON, legendas) para quem o pede. Vídeo, imagens e o teste de rede vão sem compressão. Browsers e apps Android (OkHttp/Glide) descomprimem sozinhos; atrás do Cloudflare o resultado é o mesmo.
- Em **Procurar**, clicar no título (ou no poster) abre o **resumo do título**: poster grande, sinopse (em português quando o TMDB a tem), duração, classificação, géneros, realização, elenco com fotos e links para o trailer e o IMDb, com o botão **Procurar torrents**. Usa a mesma ficha das apps (`GET /api/title/:imdbid`)
- **Biblioteca → Tabela**: seleciona filmes e usa **Mover para o disco…** (no mesmo disco físico é instantâneo; entre discos copia e só depois apaga)
- **Procurar → Temporadas e episódios** (séries): lista do IMDb por temporada com o que já tens (biblioteca/rede), *Procurar a temporada completa* (só packs), torrents por episódio e *Procurar os episódios em falta* — escolhe o melhor de cada (qualidade preferida, depois seeds) e descarrega todos de uma vez. Para séries com o mesmo nome (ex.: One Piece anime vs. live action) há o filtro *Só com o ano no nome*
- **Guardar na biblioteca**: escolhe filme ou série, procura no IMDb (poster, rating, ano, géneros, sinopse; o IMDb ID é obrigatório porque dá o nome ao ficheiro), escolhe o disco e como tratar o ficheiro (hardlink / copiar / mover). O ficheiro fica com a **extensão original** (`.mkv`, `.avi`…) e os ficheiros do torrent nunca são alterados; a conversão para MP4 faz-se depois na Biblioteca. Em séries deteta `S01E02`/`1x02` e importa a temporada inteira de uma vez, associando as legendas certas
- **Biblioteca**: **enviar o vídeo** em *Adicionar manualmente* (ou substituir o de um título): fica `{imdbid}.mp4` pelo padrão configurado, e MKV/AVI/MOV… são convertidos para MP4 — envio por partes (passa por proxies, mostra o progresso e retoma a parte que falhar); vista em posters ou **tabela** com seleção múltipla e apagar em lote (confirmação com a lista de títulos e os caminhos dos ficheiros que vão ser apagados); editar tudo (nome, ano, rating, hits, data, disco, temporada/episódio…), poster por upload/URL/IMDb, legendas `.srt`/`.vtt`/`.ass` (convertidas para WebVTT em base64), pré-visualizar o vídeo, renomeia o ficheiro no disco quando mudas o nome, apagar com ou sem ficheiro. Séries editáveis em bloco
- **Discos**: pasta dos **torrents descarregados** (espaço, leitura/escrita, se dá hardlink para cada disco, e botão para aplicar a pasta no uTorrent); espaço usado/livre/total, **leitura e escrita em tempo real** (gráfico dos últimos 2 min), ocupação do disco, quantos filmes/séries há em cada um, e página para **configurar os caminhos** (com teste da pasta e lista das pastas montadas no contentor)
- **Vigia dos discos** (`api/src/lib/diskwatch.js`): de minuto a minuto vê se a pasta de cada disco responde (só lê; uma pasta vazia conta como desligada quando a biblioteca tem títulos lá). Quando um disco fica indisponível ou volta: aviso no **Painel** e nos **Discos** e alerta em **Segurança → Alertas**. Liga-se e desliga-se em **Definições → Discos**; o botão **Verificar agora** nos Discos vê logo
- **Notificações do browser** (`admin/src/components/BrowserNotify.jsx`): em **Definições → Notificações do browser** carregas em *Permitir notificações* e escolhes o que queres receber (discos indisponíveis / de volta, alertas de segurança, pedidos novos). Aparecem enquanto houver um separador do painel aberto (mesmo escondido) e só quando o painel não está à frente; ficam ligadas por browser. O browser só as permite em HTTPS (ou localhost)
- **Migração**: liga a MongoDB, MySQL/MariaDB, PostgreSQL, SQL Server ou SQLite; lista sozinho as bases de dados, tabelas/coleções e campos; arrastas cada campo de origem para a coluna de destino (qualquer tabela da BD movies, normalmente `media`), pré-visualizas e importas. Mantém o `_id` do MongoDB, converte posters/legendas (URL, BLOB, SRT) para base64 e deteta temporada/episódio
- **Logs**: tabela com todos os pedidos recebidos e feitos pela API (IMDb, API de filmes, Torznab, uTorrent, OpenSubtitles…) — sucesso/erro, host:porta, duração, utilizador; em **Detalhes**: headers, query, payload enviado e recebido, DNS usado e erro completo (stack). Erros mais frequentes, filtros e **Diagnóstico de rede** (DNS do sistema vs 1.1.1.1/8.8.8.8 + HTTP para cada serviço). Sem máscaras (passwords e tokens aparecem tal como foram enviados); retenção em `LOG_RETENTION_DAYS`
- **Auditoria**: cada ação dos administradores (CRUD de filmes/séries, mudança de disco, pesquisas, downloads, importações, pedidos, utilizadores, definições, logins) com quem/quando/IP e o que mudou (antes → depois)
- **Pedidos**: ao abrir a página verifica se já há torrents para cada pedido (com botão Descarregar, que aprova o pedido); aprovar, marcar como disponível, recusar
- **APIMesh**: rede entre servidores MOVIESFLIX — gera tokens/convites para partilhares o teu catálogo, liga-te aos servidores de outras pessoas e vê os títulos deles no teu site (ver [APIMesh](#-apimesh-partilha-entre-servidores))
- **Utilizadores**: criar, editar, promover a admin, desativar, apagar
- **Definições** (guardadas na base de dados, aplicadas na hora): nome do site, login obrigatório, registo aberto, ligação ao uTorrent (com botão *Testar*), URL de pesquisa do IMDb, URL/User-Agent/línguas do OpenSubtitles, API de filmes, indexador Torznab, trackers dos magnets, chave OMDb (opcional), modo de importação, mapeamento de caminhos, **conversão ffmpeg** (codec, velocidade, qualidade, resolução, áudio… em listas, com **aceleração NVIDIA/Intel**) e **introdução** antes dos filmes

### ⏭️ Intro e créditos automáticos (séries)

Os botões **Saltar intro** e **Próximo episódio** usam as marcas de cada episódio. Além de se marcarem à mão (Biblioteca → série → episódio → *Intro e créditos*), podem ser **detetadas automaticamente**, sem GPU e sem modelos externos, só com o `ffmpeg` (`api/src/lib/detect.js`):

- **Intro**: a intro repete-se de episódio para episódio. O som dos primeiros minutos é transformado numa impressão digital, e os episódios da temporada são comparados entre si para encontrar o maior troço em comum. Funciona mesmo que haja uma cena antes da intro.
- **Créditos**: combina vários sinais, porque a música pode mudar: a mesma música no fim de vários episódios, a imagem (fundo escuro com texto, texto a rolar, ecrã preto), os mesmos logótipos no fim e o fim do diálogo. Sem nada fiável, usa a duração típica dos créditos na temporada.
- **Cena depois dos créditos**: se houver voz ou imagem depois dos créditos, o leitor mostra *Próximo episódio* mas **não passa sozinho**, para não a cortar. Também se marca à mão no editor.
- Corre na fila de **Tarefas**, com prioridade baixa: no botão **Detetar automaticamente** (página do episódio ou da série) e sozinho nas temporadas novas com 2 ou mais episódios (Definições → *Detetar a intro e os créditos sozinho*, ou `MARKERS_AUTO=false`).
- As marcas feitas à mão **nunca são substituídas**, a não ser que escolhas *substituir as feitas à mão*. Resultados com pouca confiança não são gravados.
- Precisa de pelo menos 2 episódios para a intro (numa temporada com 1 só, compara com as outras temporadas). Séries sem intro, ou com uma intro diferente em cada episódio, ficam sem marca de intro.

### 💬 Legendas

 `http://rest.opensubtitles.org/search/imdbid-{imdbid}` por defeito — o URL, o User-Agent e as línguas mudam-se em **Definições → Legendas**. Ao importar, se o torrent não trouxer legenda, a melhor na língua preferida é guardada automaticamente; no editor de cada título podes escolher outra; há um botão para preencher todos os títulos sem legenda.

### ⏱️ Legendas acertadas automaticamente (filmes e séries)

Legendas com atraso ou adiantamento corrigem-se sozinhas (`api/src/lib/subalign.js`, sem dependências novas):

- O som do vídeo é lido inteiro e transformado num sinal de "há voz?" de 0,1 em 0,1 s. A legenda dá o mesmo sinal ("há fala?"), sem as linhas que não são diálogo (`[música]`, `♪`). Os dois são comparados por correlação cruzada, até ±10 min, com uma precisão de cerca de 0,1 s.
- Também corrige a **velocidade**: uma legenda feita para 25 fps num vídeo a 23,976 fps começa certa e vai-se atrasando. Testam-se as conversões típicas entre 23,976, 24 e 25 fps.
- O resultado tem uma **nota**. Só se grava quando a nota é segura. Se o desvio muda a meio do filme (cortes, versão estendida), a legenda fica marcada como "parece ser de outra versão" e não é alterada.
- **No editor de sincronização** (*Sincronizar legenda* ou *Testar* no OpenSubtitles), o botão **Acertar automaticamente** põe o atraso e a velocidade na timeline, para confirmares antes de guardar.
- **Na página da série**, *Acertar legendas* corrige a temporada inteira.
- **Sozinho**: cada legenda guardada é verificada uma vez, em Tarefas, um título de cada vez e com prioridade baixa (Definições → *Acertar o atraso das legendas sozinho*, ou `SUBTITLE_AUTO_SYNC=false`). As legendas acertadas à mão nunca são alteradas; uma legenda nova volta a ser verificada.

#### 🔁 Trocar as que não batem certo (hash do ficheiro)

- Ao importar, guarda-se o **hash OpenSubtitles** do ficheiro original (tamanho + primeiros/últimos 64 KB), antes de qualquer conversão. A pesquisa por hash devolve legendas feitas para *aquele* ficheiro exato, que normalmente já vêm certas.
- Quando uma legenda fica como "outra versão" ou "por confirmar", procura-se outra: primeiro as do hash, e só se nenhuma servir é que se faz a pesquisa por IMDb, preferindo o mesmo release do torrent. Cada candidata é descarregada e **comparada com a voz** antes de substituir; a que já falhou não volta a ser tentada.
- No editor: botão **Procurar uma que bata certo**. Sozinho: Definições → *Trocar as legendas que não batem certo* (`SUBTITLE_AUTO_REPLACE=false` para desligar). As carregadas à mão e as do próprio ficheiro nunca são trocadas sozinhas.
- **Limites do OpenSubtitles**: os pedidos vão numa fila única, com pelo menos 1 s entre eles e a respeitar o `Retry-After` quando o servidor responde 429/503. As pesquisas ficam em cache 1 h e as legendas descarregadas ficam em memória. Os downloads por dia contam-se (Definições → *Downloads por dia*, `OPENSUBTITLES_DAILY_LIMIT`, 100 por defeito). As tarefas automáticas só gastam metade e no máximo 3 por título, e cada título só volta a ser tentado 30 dias depois. Se o servidor disser que o limite da conta acabou, as tarefas automáticas param até ao dia seguinte (UTC); à mão ainda podes tentar.
- Títulos importados antes desta versão e já convertidos não têm o hash do original. Para esses, a procura faz-se só por IMDb/release.

#### 🎙️ Whisper (opcional, melhor com gráfica NVIDIA)

Um contentor à parte, `movies-whisper` ([`portainer/stack-whisper.yml`](portainer/stack-whisper.yml), faster-whisper), ouve o filme e devolve o que é dito, com o tempo de cada palavra. Liga-se em **Definições → Whisper**. **Desligado** (por defeito, ou num servidor sem gráfica), tudo funciona como antes, só com a deteção de voz no som.

- **Acertar legendas difíceis.** Quando a deteção pelo som fica "sem confiança" ou acha que a legenda é "de outra versão" (música alta, cenas de ação, pouco diálogo), compara-se outra vez com as palavras do Whisper, que são exatas. Com isto acerta também o atraso e a velocidade (25 fps) nesses casos, e confirma as legendas que são mesmo de outra versão. Na troca pelo OpenSubtitles, as candidatas também são comparadas com o Whisper.
- **Interruptor geral.** Em Definições → Legendas, *Usar o Whisper* liga e desliga tudo o que usa o Whisper: gerar legendas, acertá-las pela fala e detetar a língua dos títulos. Desligar pára logo o que estiver a correr (a API corta a ligação e o contentor deixa de usar o processador) e tira da fila o que estiver à espera. Num servidor sem gráfica NVIDIA, o Whisper põe o processador a 100% enquanto trabalha.
- **Gerar legendas.** No editor há o botão *Gerar com o Whisper*, na língua falada, traduzida para inglês ou **traduzida para português**. Para português, o Whisper escreve o que é dito (é o que faz melhor) e o contentor traduz para português de Portugal com modelos locais OPUS-MT da Helsinki-NLP, convertidos para CTranslate2 e já dentro da imagem (~460 MB): do inglês com o `tc-big-en-pt` (CC-BY 4.0); de outra língua, primeiro para inglês com o `tc-bible-big-mul-…` (Apache 2.0, centenas de línguas) e depois para português. Se o tradutor não conhecer a língua (ex.: coreano), usa o inglês do próprio Whisper. Corre no processador (cerca de 1 minuto por filme), sem contas nem envio de texto para fora; um filme já falado em português fica tal como é dito. Se o título não tem legenda, a gerada fica a padrão; senão, entra como outra língua. Uma legenda a sério na mesma língua nunca é substituída. Com *Gerar sozinho para os títulos sem legenda*, isto corre em Tarefas para os títulos que ficaram sem nenhuma.
- **Uma vez por ficheiro.** O que o Whisper ouviu fica em cache (`/cache/whisper`), por isso a segunda vez é instantânea. O serviço faz um pedido de cada vez e liberta a memória da gráfica 5 minutos depois, para não estorvar a conversão com NVENC.
- **Modelos**: `small` é rápido e cabe em qualquer gráfica; `medium` ou `large-v3-turbo` escrevem melhor e precisam de ~2–3 GB na gráfica (uma GTX 1650 tem 4 GB). Descarregam-se sozinhos na primeira vez.
- **Sem gráfica NVIDIA**, o serviço corre no processador (int8), mas é lento: um filme pode demorar mais do que a duração dele. Por isso a opção vem desligada.

### 🐜 Ant Design (painel)

O painel está a passar para [Ant Design](https://ant.design) 6, com o tema escuro e as cores do painel (`admin/src/antd.jsx`). Já estão feitas: **Painel** (cartões, números e grelha do Ant Design: 2 colunas no telemóvel, 5 no computador), **Utilizadores** (tabela com pesquisa, filtro por função, ordenação, paginação e formulário com validação), **Pedidos**, **Tarefas**, **Logs**, **Auditoria**, **Segurança** (ao vivo, dispositivos, alertas e definições), **Tráfego**, **Torrents** (selecção múltipla, ficheiros de cada torrent na própria linha), **Biblioteca** (vista em tabela com selecção, filtros e acções em massa) , **Discos** (cartões de cada disco, números de leitura/escrita e janelas de configuração; o gráfico dos últimos 2 min continua a ser desenhado pelo painel), **Definições**, **Procurar**, **Migração**, **APIMesh**, o **menu lateral** (`admin/src/Shell.jsx`: grupos Conteúdo, Pessoas e Sistema que abrem e fecham; botão **Encolher menu** para ficar só com ícones, com o nome ao passar o rato; no telemóvel abre em gaveta; as escolhas ficam guardadas no browser) e a edição de filmes, episódios e séries (tabelas, filtros, janelas de detalhe com separadores e confirmações antes de apagar, parar ou bloquear). Editar um título abre uma página própria (`/admin/biblioteca/editar/<id>`, `/admin/biblioteca/serie/<nome>`, `/admin/biblioteca/novo`) com o botão **Voltar** e os botões de guardar numa barra fixa em baixo. Ao voltar, a Biblioteca mantém o separador, a pesquisa, a ordenação e o filtro (guardados no browser) e a posição na lista. Também já estão em Ant Design as janelas **Guardar na biblioteca** (importar torrent), **Atualizar do IMDb** em massa, **Apagar vários**, **Descarregar onde?**, a escolha no IMDb, os grupos de torrents, as **temporadas e episódios** do Procurar e a barra de conversão para MP4. As mensagens e as confirmações de todo o painel usam agora as do Ant Design. As janelas próprias que ficam (sincronizar legendas, intro e créditos) abrem-se por cima de tudo. Os formulários de definições usam as peças de `admin/src/components/AntdForm.jsx`. As caixas de todas as páginas são cartões do Ant Design (`Card`, com título e botões no cabeçalho), e os números do topo do Painel, Discos, Tráfego, Torrents, Segurança e Logs usam o mesmo cartão (`admin/src/components/BigStat.jsx`). O ecrã de entrada também já está em Ant Design (cartão centrado em qualquer largura, mostrar/esconder a palavra-passe); o menu e as páginas carregam-se à medida (`Shell` e `antdPage` em `admin/src/App.jsx`) e partilham o mesmo pedaço do Ant Design (~270 KB comprimidos). A versão anterior de Utilizadores continua em `/admin/utilizadores-classico` para comparar.

**Tarefas** mostra tudo o que corre em segundo plano: cópias, conversões, legendas (as geradas pelo Whisper com a percentagem e a fase: a enviar o som, a ouvir, a traduzir), intro/créditos e os trabalhos automáticos — análise da biblioteca, língua dos títulos (IMDb para os novos, Whisper para o resto), **Atualizar do IMDb** em massa, leitura das Novidades no GitHub e as limpezas de segurança e do histórico. O filtro **Automáticas** mostra só estes. Os automáticos parados no botão **Parar** voltam sozinhos 6 h depois. De cada tipo de trabalho automático ficam só as últimas 5 execuções (`bgTask` em `api/src/lib/jobs.js`). Quando a deteção das línguas muda, as línguas que o Whisper já tinha detetado, e as que ficaram sem certeza, são ouvidas outra vez; as do IMDb e as escolhidas à mão ficam.

No telemóvel (ecrãs com menos de 768 px) as tabelas destas páginas mostram só as colunas principais — por exemplo, nas Tarefas a descrição e uma barra de progresso pequena; nos Logs o pedido e o estado — e as outras passam para um painel que abre e fecha em cada linha (botão **+** à esquerda). É o componente `admin/src/components/ResponsiveTable.jsx`: basta marcar as colunas com `mobile: true`.

### 🔌 Ligações

No topo de **Definições**, o quadro *Ligações* mostra se a API consegue falar com cada serviço: MySQL, Redis, uTorrent, Jackett/Torznab e Whisper. Para cada um mostra o estado (ligado, com aviso, sem ligação ou desligado), o endereço (sem palavras-passe), o motivo quando falha e o tempo de resposta. Os testes correm todos ao mesmo tempo, cada um com um limite de 7 s, e o quadro atualiza-se sozinho de 30 em 30 s enquanto a página está aberta (`GET /api/admin/connections`).

### 🎬 IMDb

 a pesquisa usa o endpoint público `https://v3.sg.media-imdb.com/suggestion/x/{search}.json?includeVideos=0` (título, ano, poster — sem chave). Com uma chave OMDb opcional também preenche rating, sinopse e géneros; nos filmes vindos da API YTS esses dados já vêm incluídos.

## 🗄️ Base de dados

Tabela `media` com os campos obrigatórios (mais `season`, `episode`, `plot`, `genre`, `file_path`, `torrent_hash`):

```json
{
  "id": "676490b473a6e1c8cc39e408",
  "name": "Miller's Girl",
  "ext": "mp4",
  "imdbid": "tt8310486",
  "image": "data:image/jpeg;base64,/9j/4AAQ…",
  "type": "movies",
  "disk": "earth",
  "hits": 0,
  "imdbrating": "5.2/10",
  "creation_date": "2024-10-20T02:29:37.000Z",
  "year": 2024,
  "subtitle": "data:text/vtt;base64,V0VCVlRU…"
}
```

- `type`: `movies` ou `series`. Nas séries cada episódio é um registo (`name` = nome da série, `season`, `episode`)
- `image` e `subtitle` em base64 (data URI)
- **Ficheiros no disco — sempre MP4 e com o nome pelo IMDb ID:**
  - filmes: `<pasta do disco>/movies/<imdbid>.mp4` → ex.: `movies/tt8310486.mp4`
  - episódios: `<pasta do disco>/series/<imdbid>_s01_e01.mp4` → ex.: `series/tt14452776_s01_e01.mp4`
  - os padrões (incluindo as subpastas `movies/` e `series/`) mudam-se em **Definições → Ficheiros da biblioteca**
  - na importação, o ficheiro fica com a extensão original (`{imdbid}.mkv`…) e as legendas de texto embutidas são aproveitadas; na **Biblioteca**, títulos e episódios que não são MP4 têm o botão **Converter para MP4** (um título, os selecionados, uma temporada ou a série inteira), e os que já são MP4 têm **Reconverter** (recodifica com as definições atuais do ffmpeg). As conversões correm uma de cada vez, em fila, e podem ser paradas em **Definições → Tarefas** (o original só é substituído no fim, se correr bem, e só se o MP4 tiver a duração certa — se ficar mais curto, volta a converter recodificando o vídeo e, se continuar curto, mantém o original). Cada conversão fica em **Admin → Logs → Conversões** (comando, duração de entrada/saída, codecs e mensagens do ffmpeg); o IMDb ID é obrigatório
- As tabelas são criadas/atualizadas automaticamente no arranque da API (referência em `api/schema.sql`)

---

## 🚀 Instalação passo a passo (Portainer)

> **Versão rápida:** pasta [`portainer/`](portainer/) — stacks prontos a copiar e colar + instruções curtas.
> - **Tudo de raiz** (MySQL + uTorrent + Jackett incluídos e já ligados): [`docker-compose.yml`](docker-compose.yml) = [`portainer/stack-completo.yml`](portainer/stack-completo.yml) — ver [Stack completo](#-stack-completo-mysql--utorrent--jackett)
> - **Já tens MySQL/uTorrent/Jackett**: [`portainer/stack.yml`](portainer/stack.yml) liga-se aos teus (e cria a base de dados `movies` no teu MySQL)

### 📦 Stack completo (MySQL + uTorrent + Jackett)

| Contentor | Imagem | No servidor | Já ligado ao MOVIESFLIX |
|---|---|---|---|
| `movies-web` | `ghcr.io/nunesdanielpt/movies-web` | `http://IP:8095` (site) · `/admin` | — |
| `movies-api` | `ghcr.io/nunesdanielpt/movies-api` | interno `:4000` | — |
| `movies-mysql` | `mysql:8.4` | interno `:3306` | base de dados `movies` + utilizador criados na 1.ª vez |
| `movies-utorrent` | `ekho/utorrent` | `http://IP:8081/gui` · porta `6881` | `UTORRENT_HOST=movies-utorrent`, mesmo utilizador/password |
| `movies-jackett` | `lscr.io/linuxserver/jackett` | `http://IP:9117` | URL Torznab já configurado; a **chave da API é lida sozinha** do Jackett |

1. Copia [`.env.example`](.env.example) para `.env` (ou cola-o em Portainer → *Environment variables*) e muda as passwords, o `JWT_SECRET`, o `DATA_PATH` e o `PUID/PGID` (comando `id` no servidor).
2. `docker compose up -d` (ou Portainer → Stacks → Add stack → cola [`portainer/stack-completo.yml`](portainer/stack-completo.yml)).
3. Abre o **Jackett** (`http://IP:9117`) → *Add indexer* → acrescenta os sites de torrents que quiseres, e define uma password de admin.
4. Abre o **admin** (`http://IP:8095/admin`) → Definições → uTorrent → **Testar ligação** (deve dar ✓). Procura um título em **Procurar** e descarrega.
5. Abre a porta `6881` (TCP e UDP) no router para os downloads irem mais depressa.

Pastas criadas em `DATA_PATH` (por omissão `/srv/moviesflix`): `media/library` (filmes e séries), `media/downloads` (uTorrent), `mysql`, `jackett`, `utorrent`. A biblioteca e os downloads ficam no mesmo disco e na mesma montagem da API, por isso a importação usa **hardlinks** (instantâneo, sem ocupar espaço a dobrar).

> O uTorrent Server para Linux já não é atualizado pela BitTorrent Inc., mas continua a funcionar e a WebUI dele é a que o MOVIESFLIX controla. A imagem é só `amd64` (x86-64).

### 0. Antes de começar

Precisas de:
- Um servidor com **Docker** e **Portainer**
- O **uTorrent** (ou µTorrent Server) com a **WebUI ligada** — anota IP, porta, utilizador e palavra-passe
- (Opcional) o URL de uma API de filmes em formato YTS e/ou um **Jackett/Prowlarr** com os teus indexadores (para a página *Procurar*)
- (Opcional) uma **chave OMDb** grátis: <https://www.omdbapi.com/apikey.aspx> — completa rating, sinopse e géneros

### 1. Preparar as pastas no servidor

Escolhe uma pasta para tudo (ex.: `/srv/media`) e cria as subpastas:

```bash
sudo mkdir -p /srv/media/library /srv/media/downloads
sudo chown -R 1000:1000 /srv/media   # ajusta ao utilizador do teu uTorrent
```

- `library/` → a biblioteca do site (filmes e séries organizados)
- `downloads/` → onde o uTorrent descarrega

> **Importante:** configura o uTorrent para descarregar para `/srv/media/downloads`. Biblioteca e downloads ficam no **mesmo disco**, por isso a importação usa *hardlinks*: o ficheiro aparece na biblioteca sem ocupar espaço a dobrar e o torrent continua a semear.

### 2. Publicar as imagens Docker (automático)

Cada `push` para `main` corre o GitHub Actions (`.github/workflows/docker.yml`) e publica:

- `ghcr.io/nunesdanielpt/movies-api:latest`
- `ghcr.io/nunesdanielpt/movies-web:latest`

1. Abre o repositório no GitHub → **Actions** → confirma que o workflow *Publicar imagens Docker* terminou a verde (a primeira vez demora ~5 min). Podes corrê-lo à mão em **Run workflow**.
2. Vai a **github.com/NunesDanielPT?tab=packages**, abre `movies-api` → **Package settings** → **Change visibility** → **Public**. Repete para `movies-web`.
   *(Se preferires manter privado: no Portainer → **Registries** → **Add registry** → *Custom registry* `ghcr.io`, com o teu utilizador GitHub e um token com `read:packages`.)*

### 3. Criar o stack no Portainer

1. Portainer → **Stacks** → **Add stack** → nome: `movies`
2. Escolhe **Web editor** e cola o conteúdo de [`portainer/stack.yml`](portainer/stack.yml) (tudo num só ficheiro; altera só as linhas marcadas com ⚠️ — passwords, uTorrent e **pastas dos discos**). Em alternativa usa [`docker-compose.yml`](docker-compose.yml) com as variáveis de ambiente abaixo
   *(ou escolhe **Repository**: URL `https://github.com/NunesDanielPT/MOVIES`, referência `refs/heads/main`, compose path `docker-compose.yml`)*
3. Se usaste o `docker-compose.yml`: em **Environment variables** → **Advanced mode**, cola e **muda os valores** (com o `portainer/stack.yml` não é preciso — os valores estão no próprio ficheiro):

```env
MEDIA_PATH=/srv/media
WEB_PORT=8095
TZ=Europe/Lisbon
DB_HOST=host.docker.internal
DB_PORT=3306
DB_USER=movies
DB_PASS=password-do-mysql
DB_NAME=movies
JWT_SECRET=string-longa-e-aleatoria-com-pelo-menos-32-caracteres
ADMIN_USER=admin
ADMIN_PASS=a-tua-password-de-admin
SITE_NAME=MOVIESFLIX
UTORRENT_HOST=host.docker.internal
UTORRENT_PORT=8080
UTORRENT_USER=admin
UTORRENT_PASS=password-da-webui
OMDB_API_KEY=
YTS_API_URL=
TORZNAB_URL=
TORZNAB_API_KEY=
```

   - `UTORRENT_HOST`: `host.docker.internal` se o uTorrent corre no próprio servidor; senão o IP da máquina onde corre (ex.: `192.168.1.50`)
   - `JWT_SECRET`: gera um com `openssl rand -hex 32`
   - `DB_*`: o teu servidor MySQL. A base de dados `DB_NAME` é criada sozinha; o utilizador precisa de `GRANT ALL ON movies.* TO 'movies'@'%'`
4. **Deploy the stack**. Espera até os contentores `movies-api` e `movies-web` ficarem *running*; no log do `movies-api` aparece `base de dados "movies" criada` na primeira vez.

### 4. Primeiro acesso

- Site: `http://IP-DO-SERVIDOR:8095`
- Admin: `http://IP-DO-SERVIDOR:8095/admin`

Entra com `ADMIN_USER` / `ADMIN_PASS`. Depois, no painel:

1. **Definições** → confirma o uTorrent e carrega em **Testar ligação**; em **Fontes de torrents** cola o URL da API de filmes e o URL/chave do Torznab
2. **Discos** → já existe `library` → `/srv/media/library`. Em **Configurar caminhos** adicionas outros discos (cada um tem de estar montado no contentor da API — ver *Mais discos*); a página mostra o espaço e a leitura/escrita de cada um
3. **Utilizadores** → cria as contas de quem vai ver
4. **Torrents** → cola um magnet → quando terminar, botão **Enviar para a biblioteca** → aparece no site

> A partir daqui as definições vivem na base de dados — as variáveis de ambiente só servem para o primeiro arranque. A password do admin muda-se em **Utilizadores**.

### 5. Atualizar

Faz `push` para `main` → espera pelo GitHub Actions → no Portainer abre o stack → **Update the stack** com **Re-pull image** ligado (ou **Pull and redeploy** no modo Repository).

---

## 🔐 Segurança e tráfego (partilhar só com amigos)

Tudo em **Admin → Segurança** e **Admin → Tráfego**. Vem **tudo desligado**: depois de atualizar, funciona como antes, só passa a haver registo dos dispositivos.

| Função | O que faz |
|---|---|
| **Dispositivos** | Cada login (site, APK telemóvel, APK TV, painel) é um dispositivo com IP, cidade aproximada e última atividade. Terminas a sessão ou bloqueias um a um, na hora. |
| **Aprovação** | `Desligado`, `Só acima do limite` ou `Sempre`. Um dispositivo novo mostra *"À espera de aprovação"* e entra sozinho quando aprovares. Administradores nunca ficam à espera. |
| **Limites** | Máx. de dispositivos e de ecrãs em simultâneo por conta (com exceções por utilizador). |
| **Links protegidos** | O link do vídeo deixa de levar a sessão: vale só para aquele título, naquele dispositivo, e expira. Os APK (antigos e novos) continuam a funcionar. |
| **Ao vivo** | Quem está a ver, o quê, de onde, a que velocidade. Botão para cortar. |
| **Alertas** | Dois IPs ao mesmo tempo, demasiados IPs por semana, logins falhados (com bloqueio temporário do IP), teto de tráfego. Ação automática: avisar, bloquear dispositivo ou bloquear conta. |
| **Tráfego** | Velocidade máx. por stream e do servidor, teto mensal de GB por conta, estatísticas por dia/hora/utilizador/dispositivo/título e exportação CSV. |

Cada utilizador muda o nome, a **cor do perfil**, a **palavra-passe** e vê/termina os seus dispositivos em **menu do avatar → A minha conta**.

> O IP real dos utilizadores só aparece se o proxy à frente da API enviar `X-Forwarded-For` (o nginx do `movies-web` já envia). Sem isso, toda a gente aparece com o IP do proxy — por isso IPs da rede local nunca são bloqueados automaticamente.

## 🌐 APIMesh (partilha entre servidores)

Cada pessoa tem a sua instalação do MOVIESFLIX; o APIMesh liga-as para partilharem filmes e séries.

```mermaid
flowchart LR
  subgraph A [O teu servidor]
    SA[Site] --> AA[API]
  end
  subgraph B [Servidor do Zé]
    AB[API] --> DB[(Discos do Zé)]
  end
  AA -- "token mfx_… do Zé<br/>catálogo · posters · vídeo" --> AB
```

1. **Quem partilha** (ex.: o Zé) vai a **Admin → APIMesh**, confirma o *Endereço da minha API* (o público, ex.: `https://api-movies.dominio-do-ze.pt`) e carrega em **Gerar token**. Aparece um **convite** `mfx1:…` (endereço + token) para copiar — o token só se vê nessa altura.
2. **Quem quer ver** (tu) vai a **Admin → APIMesh → Servidores ligados**, cola o convite, **Testar ligação** → **Ligar**.
3. No teu site os títulos dele aparecem **misturados com os teus, como se fossem teus** — nas filas da página inicial, Filmes, Séries, pesquisa, *Continuar a ver* e *A minha lista*. Os utilizadores não veem de onde vêm, e se já tiveres o mesmo título (mesmo IMDb ID) fica o teu.

- Os vídeos, posters e legendas passam pela **tua** API (proxy, com avançar/recuar): o token nunca chega ao browser dos teus utilizadores
- Cada token pode ser **só catálogo** ou **catálogo + vídeos**; vês quando e de onde foi usado, e podes **revogar** a qualquer momento
- Só se partilha o catálogo **local** de cada servidor (não há reencaminhamento entre redes)
- O catálogo de cada servidor fica em cache 10 minutos (`MESH_CACHE_MINUTES`); **Verificar** atualiza na hora
- A API de quem partilha tem de estar acessível pela internet (o subdomínio da API, com HTTPS)
- Endpoints usados entre servidores (com `Authorization: Bearer mfx_…`): `GET /api/mesh/info`, `/api/mesh/catalog`, `/api/mesh/media/:id/image|subtitle.vtt|stream`

## ⚡ Conversão para MP4 e aceleração pela gráfica

Na importação de torrents e ao enviar vídeos na Biblioteca, tudo fica em **MP4**. Em **Admin → Definições → Conversão para MP4 (ffmpeg)** escolhes (em listas): aceleração (Automático / NVIDIA / Intel-AMD / só CPU), codec (H.264 ou HEVC), copiar quando o browser já toca ou recodificar sempre, velocidade (preset), qualidade (CRF/CQ), resolução máxima, faixa de áudio pela língua, AAC (bitrate e canais), threads e aproveitamento das legendas embutidas. O painel mostra se a NVIDIA e a Intel estão disponíveis no contentor e qual está em uso. Se a gráfica falhar num ficheiro, a conversão é feita no CPU (opcional).

**Intel / AMD (VAAPI · Quick Sync)** — ex.: servidor com gráfica Intel integrada. No stack, no serviço `movies-api`:

```yaml
    devices:
      - /dev/dri:/dev/dri
```

**NVIDIA (NVENC)** — no servidor instala o driver da NVIDIA e o [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html) (`nvidia-ctk runtime configure --runtime=docker` e reinicia o Docker). No stack, no serviço `movies-api`:

```yaml
    environment:
      NVIDIA_VISIBLE_DEVICES: "all"
      NVIDIA_DRIVER_CAPABILITIES: "compute,video,utility"   # "video" é o que liga o NVENC
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu, video, compute, utility]
```

Depois: **Update the stack** → Admin → Definições → Conversão → **Detetar de novo**. Os blocos já estão (comentados) nos stacks da pasta [`portainer/`](portainer/).

> **Envio de vídeos e proxy:** o painel envia os vídeos em partes de 32 MB. Se a API estiver atrás de um reverse proxy (Nginx Proxy Manager, Traefik…) e der erro **413**, aumenta o limite do proxy da API para pelo menos `40m` (no NPM: *Advanced* → `client_max_body_size 64m;`).

## 🎬 Introdução MOVIESFLIX

Antes de um filme ou episódio, o site mostra uma animação com o logotipo (≈4 s, com som sintetizado no browser). Em **Admin → Definições → Site**: ligar/desligar, com ou sem som, e quando mostrar (sempre / uma vez por sessão / uma vez por título). Não se repete entre episódios seguidos, salta-se com o botão, Esc ou Espaço, e há um botão **Pré-visualizar no site**.

## 📱 Apps Android (telemóvel e TV)

Em [`android/`](android/) há duas apps nativas que usam a mesma API:

- **Telemóvel** — interface de streaming moderna: destaque, linhas, Top 10, pré-visualização, episódios, player com duplo toque ±10 s. APK na release **`mobile-latest`**.
- **Android TV** — navegação com o comando. APK na release **`tv-latest`**.

Ambas retomam onde ficaste (o progresso é partilhado com o site). Instruções no [README das apps](android/README.md).

## ⚙️ Configurações comuns

### Mais discos
Por cada disco extra acrescenta um volume ao serviço `movies-api`, montado no **mesmo caminho** que no servidor:

```yaml
    volumes:
      - ${MEDIA_PATH:-/srv/media}:${MEDIA_PATH:-/srv/media}
      - /mnt/disco2:/mnt/disco2
```

E em **Discos → Configurar caminhos** adiciona, por exemplo, `disco2` → `/mnt/disco2` (o botão *Testar* confirma que a pasta existe e tem escrita). A leitura/escrita vem de `/proc/diskstats` do servidor; em partilhas de rede (NFS/SMB) só aparece o espaço.

> A API só cria automaticamente a pasta de um disco se a pasta-mãe estiver num volume montado — nunca escreve vídeos dentro do próprio contentor.

### Jackett / Prowlarr para séries
Se ainda não tens, acrescenta um ao stack, por exemplo:

```yaml
  jackett:
    image: lscr.io/linuxserver/jackett:latest
    container_name: jackett
    restart: unless-stopped
    environment: [PUID=1000, PGID=1000, TZ=Europe/Lisbon]
    volumes: [jackett-config:/config]
    ports: ["9117:9117"]
    networks: [movies]
```

(e `jackett-config:` em `volumes:`). Abre `http://IP:9117`, adiciona os indexadores que quiseres, copia a **API Key** e o link **Torznab Feed** (ou usa o agregado `http://jackett:9117/api/v2.0/indexers/all/results/torznab`) para **Definições → Fontes de torrents**.

### uTorrent noutra máquina (ex.: Windows)
A API precisa de ler os ficheiros descarregados. Partilha a pasta de downloads (SMB/NFS), monta-a no servidor (ex.: `/mnt/torrents`), acrescenta o volume e em **Definições → Mapeamento de caminhos** escreve:

```
D:\Torrents=>/mnt/torrents
```

### Formatos de vídeo
O player usa o `<video>` do browser: **MP4 (H.264 + AAC)** funciona em todo o lado. Por isso a Biblioteca mostra um aviso nos títulos que não são MP4, com o botão para os converter (ver [Conversão para MP4](#-conversão-para-mp4-e-aceleração-pela-gráfica)).

### API noutro subdomínio
O endereço da API é configurável no contentor `movies-web` com `API_URL` (ex.: `https://api.dominio.pt`), sem reconstruir imagens — ver [`portainer/README.md`](portainer/README.md#3c-subdomínios-diferentes-site-admin-e-api). Na API, `CORS_ORIGINS` limita que domínios a podem usar.

### Acesso de fora de casa
Põe o `movies-web` atrás de um reverse proxy com HTTPS (Nginx Proxy Manager, Traefik, Caddy, Cloudflare Tunnel…) apontado para a porta `WEB_PORT`.

### Backups
Tudo (incluindo posters e legendas) está no MySQL. Backup:

```bash
mysqldump -h IP-DO-MYSQL -u utilizador -p movies > movies-$(date +%F).sql
```

---

## 🔌 API (resumo)

Públicas / utilizador (`Authorization: Bearer <token>`, ou `?t=<token>` em `<img>`/`<video>`):

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/config` | nome do site, login obrigatório, registo |
| POST | `/api/auth/login` · `/api/auth/register` | sessão |
| GET | `/api/home` | destaque + filas |
| GET | `/api/browse?type=movies\|series&sort=` | catálogo |
| GET | `/api/search?q=` | pesquisa |
| GET | `/api/media?lite=1&type=&q=&page=` | lista no formato da BD |
| GET | `/api/media/:id` | registo completo (com `image`/`subtitle` base64) |
| GET | `/api/media/:id/image` · `/subtitle.vtt` · `/stream` | binários (stream com Range) |
| GET | `/api/series` · `/api/series/:nome-ou-imdbid` | séries e episódios |
| GET/PUT | `/api/me/progress/:id` · `/api/me/continue` | progresso |
| GET/POST/DELETE | `/api/me/list` | a minha lista |
| GET/POST | `/api/requests/search` · `/api/requests` · `/api/me/requests` | pedidos |
| GET | `/api/mesh/info` · `/api/mesh/catalog` · `/api/mesh/media/:id/…` | APIMesh (para outros servidores, com token `mfx_…`) |

Admin (`/api/admin/...`, só administradores): `dashboard`, `discover/movies`, `discover/torznab`, `discover/download`, `disks` (+ `mounts`, `check`), `torrents` (+ `add-url`, `add-file`, `bulk`, `:hash/start|stop|pause|unpause|forcestart|recheck|resume`, `:hash/import`), `media` (+ `subtitle`, `image`, `refresh-imdb`), `series/:nome`, `imdb/search`, `users`, `requests`, `settings` (+ `test-utorrent`), `jobs`, `ffmpeg`, `uploads` (envio por partes), `mesh` (+ `tokens`, `peers`, `test`), `migration`, `logs`, `audit`.

A classe do uTorrent está em [`api/src/lib/utorrent.js`](api/src/lib/utorrent.js) (versão revista do `utorrent.class.js` original: renovação automática do token, ações em lote, `.torrent` por upload, estado real a partir da bitmask, sem pedidos N+1).

## 💻 Desenvolvimento local

```bash
# MySQL a correr localmente, depois:
cd api && cp .env.example .env && npm install && npm run dev     # :4000
cd web && npm install && npm run dev                              # :5173 (proxy /api → :4000)
cd admin && npm install && npm run dev                            # :5174/admin/
```

Construir tudo localmente em vez de usar o GHCR: `docker compose -f docker-compose.build.yml up -d --build`.
