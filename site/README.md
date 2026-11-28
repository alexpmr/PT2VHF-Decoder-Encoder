# Página www.pt2vhf.com/cw

Arquivos da página do projeto no site PT2VHF (Hostinger). **Não são publicados automaticamente.**

| Arquivo no repositório | Destino no site |
|---|---|
| `site/cw/index.html` | `/cw/index.html` (ou a rota usada pelas outras páginas, como `/speed`) |
| `site/assets/img/cw/*.png` | `/assets/img/cw/` |
| instalador do workflow "Instalador Windows (teste)" | arquivo servido por `/download.php?product=cw&file=PT2VHF-CW-Setup-<versão>.exe` |

## Ao publicar uma nova versão
1. Baixar o artefato `PT2VHF-CW-Setup-windows-x64` do workflow e conferir o `SHA256SUMS.txt`.
2. Atualizar a versão, o tamanho e o **SHA-256** na seção `#download` da página com os valores do arquivo publicado.
3. Registrar `product=cw` em `download.php` (e, quando houver OTA, em `update.php`, conforme a issue #1).
4. Adicionar "CW Decoder" (`/cw`) ao menu "Projetos" das demais páginas.

## Pendências (issue #1)
- `cw_stats.php` para o contador de usuários. Até existir, a página mostra "—".
- `cw_activity.php` e consentimento no app (LGPD).
