# MOVIESFLIX para Android

Duas apps nativas (Kotlin + Media3/ExoPlayer) que usam a mesma API do site — não é preciso mudar nada no servidor.

| Módulo | App | Release com o APK |
|---|---|---|
| `tv/` | **MOVIESFLIX para Android TV** — navegação com o comando | `tv-latest` → `MOVIESFLIX-TV.apk` |
| `mobile/` | **MOVIESFLIX para telemóvel** — interface de streaming moderna (destaque, linhas, Top 10, pré-visualização) | `mobile-latest` → `MOVIESFLIX.apk` |
| `core/` | código partilhado (cliente da API, modelos) | — |

O GitHub Actions (*APKs Android*) compila as duas sempre que algo muda em `android/` e substitui o APK nas releases.

## App de telemóvel

- Abertura animada e ecrã de início de sessão (servidor + utilizador, ou "Continuar sem sessão")
- **Início**: cartaz em destaque com a cor do cartaz no fundo, botões Ver / A minha lista, filtros Séries · Filmes · Categorias,
  Continuar a ver (com menu ⋮ para remover), A minha lista, Top 10 com números grandes e todas as linhas do site
- Tocar numa capa abre um **painel de pré-visualização** (Ver, A minha lista, Partilhar, Detalhes)
- **Detalhe**: Ver / Continuar com barra "Faltam X min", Ver do início, sinopse, géneros, separadores Episódios (com escolha da
  temporada) e Mais títulos semelhantes
- **Novidades**: o que entrou recentemente, por data
- **O meu MOVIESFLIX**: perfil, Continuar a ver, A minha lista, mudar de servidor, terminar sessão
- **Pesquisa** com recomendações e resultados em grelha
- **Player** em ecrã inteiro: duplo toque à esquerda/direita para ±10 s, velocidade, legendas, próximo episódio, retoma onde
  ficaste e grava o progresso (continua no site e na TV)

## Instalar

- **Telemóvel**: abrir o link do APK da release `mobile-latest` no telemóvel e permitir "instalar apps desconhecidas" ao browser.
- **TV**: app *Downloader*, *Send Files to TV* ou `adb install -r MOVIESFLIX-TV.apk` (fontes desconhecidas ativas).

Na primeira abertura indica o endereço da API (o mesmo `API_URL` do `movies-web`, ex. `api.meudominio.pt` ou `192.168.1.10:4000`).

## Compilar localmente

Android Studio (abrir a pasta `android/`) ou Gradle 8.9+: `gradle :tv:assembleRelease :mobile:assembleRelease`.

## Assinatura

Os APKs são assinados com `moviesflix.keystore` (palavra-passe `moviesflix`) para que cada versão nova instale por cima da
anterior. Para usar uma chave própria, define `TV_KEYSTORE`, `TV_KEYSTORE_PASSWORD`, `TV_KEY_ALIAS` e `TV_KEY_PASSWORD`
(no Actions, como segredos).
