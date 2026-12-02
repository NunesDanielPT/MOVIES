# Instalar no Portainer — copiar e colar

Nesta pasta:

| Ficheiro | Para quê |
|---|---|
| [`stack.yml`](stack.yml) | O stack completo. É **isto** que colas no Portainer. |

## 1. Pôr as imagens públicas (só uma vez)

O Portainer descarrega as imagens `ghcr.io/nunesdanielpt/movies-api` e `movies-web`, que o GitHub Actions constrói a cada push.

1. Abre <https://github.com/NunesDanielPT?tab=packages>
2. `movies-api` → **Package settings** → **Change visibility** → **Public**
3. Repete para `movies-web`

## 2. Preparar as pastas no servidor

As pastas dos filmes/séries (e a de downloads do uTorrent) têm de existir no servidor, por exemplo:

```bash
ls /media/earth /media/jupiter
```

## 3. Colar no Portainer

1. Abre [`stack.yml`](stack.yml) → botão **Copy raw file** (ícone de copiar, em cima à direita)
2. Portainer → **Stacks** → **+ Add stack** → nome `movies` → **Web editor** → cola
3. Altera **só** as linhas com ⚠️:
   - passwords (`MUDA-…`) — a do root aparece **duas vezes** (`MYSQL_ROOT_PASSWORD` e `healthcheck`), a da BD também (`MYSQL_PASSWORD` e `DB_PASS`)
   - dados do uTorrent
   - **pastas dos discos**: em `DISKS` **e** em `volumes` (os dois sítios com o alerta grande)
   - porta do site (por defeito `8095`)
4. **Deploy the stack** e espera ~30 s

## 4. Entrar

- Site: `http://IP-DO-SERVIDOR:8095`
- Admin: `http://IP-DO-SERVIDOR:8095/admin` (login = `ADMIN_USER` / `ADMIN_PASS`)

No admin: **Definições** → *Testar ligação* ao uTorrent; **Discos** → confirma que os discos aparecem a verde.

## Atualizar para uma versão nova

1. Push para o GitHub → espera que o **Actions** fique verde
2. Portainer → Stacks → `movies` → **Editor** → **Update the stack** com **Re-pull image and redeploy** ligado

## Problemas comuns

| Sintoma | Solução |
|---|---|
| `unauthorized` / `denied` ao fazer deploy | As imagens ainda são privadas → passo 1 |
| `movies-api` reinicia em loop | Passwords da BD diferentes entre `movies-db` e `movies-api` |
| Disco vermelho em **Discos** | A pasta está em `DISKS` mas falta a linha em `volumes` (ou o caminho está errado) |
| uTorrent desligado | `UTORRENT_HOST`: usa o IP da máquina; confirma que a WebUI está ligada |
