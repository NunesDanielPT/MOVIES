# MOVIESFLIX para Android TV

App nativa (Kotlin + Media3/ExoPlayer) para ver o catálogo do MOVIESFLIX na televisão com o comando.
Usa a mesma API do site — não é preciso mudar nada no servidor.

## Descarregar

O GitHub Actions compila o APK sempre que algo muda em `android-tv/` e publica-o na release
**`tv-latest`** (Releases → *MOVIESFLIX para Android TV*). Também fica como artefacto em cada execução
do workflow *APK Android TV*.

## Instalar na TV

1. Na TV: *Definições → Preferências do dispositivo → Segurança e restrições* → permitir **fontes desconhecidas**
   (em Google TV: *Sistema → Acerca de* → carregar 7× em "Compilação do SO" para ativar o modo de programador e depois
   permitir a app que vai instalar, ex. *Downloader*).
2. Instalar com uma destas formas:
   - app **Downloader** (AFTVnews) e colar o link do APK da release;
   - **Send Files to TV** a partir do telemóvel;
   - `adb connect IP_DA_TV:5555` e `adb install -r MOVIESFLIX-TV.apk`.
3. Abrir **MOVIESFLIX**, indicar o endereço da API (o mesmo `API_URL` do `movies-web`, ex. `api.meudominio.pt`
   ou `192.168.1.10:4000`) e entrar com o utilizador. Se o servidor não exigir sessão, dá para usar **Sem sessão**.

## O que faz

- Início com as mesmas linhas do site (Continuar a ver, A minha lista, Recentes, Mais vistos, géneros, servidores APIMesh)
- Filmes, Séries, A minha lista e Pesquisa
- Detalhe com Continuar / Ver do início / A minha lista; séries com temporadas e episódios (com barra de progresso)
- Player com legendas guardadas (VTT), avanço/recuo de 10 s com ◀ ▶, grava o progresso a cada 10 s e passa
  automaticamente ao episódio seguinte

## Compilar localmente

Precisa do Android SDK (Android Studio) e Gradle 8.9+: `cd android-tv && gradle :app:assembleRelease`
(ou abrir a pasta `android-tv` no Android Studio).

## Assinatura

O APK é assinado com `app/moviesflix-tv.keystore` (palavra-passe `moviesflix`), para que cada versão nova
instale por cima da anterior. Para usar uma chave própria, define as variáveis `TV_KEYSTORE`,
`TV_KEYSTORE_PASSWORD`, `TV_KEY_ALIAS` e `TV_KEY_PASSWORD` (no Actions, como segredos).
