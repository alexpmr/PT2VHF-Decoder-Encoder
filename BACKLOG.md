# Backlog — PT2VHF CW (Morse Decode & Sender)

## Pendentes

### Atualização automática (OTA) no padrão do PT2VHF SAT Tool (pedido em 27/12/2026)

- **Pedido:** o app Windows deve se atualizar como o SAT Tool v1.10.2: consulta 12 s depois de abrir e a cada
  15 min, botão de versão no topo, atualização automática ligada por padrão, download conferido por tamanho e
  SHA-256, atualizador externo (`apply-update.ps1`) que espera o app fechar, instala em silêncio e reabre o programa.
- **Critérios de aceite:**
  - manifesto aceito só com `schema` 1, `product` `cw`, `source` `https://www.pt2vhf.com`, `status` `available`,
    versão maior que a instalada e arquivo com o nome exato da edição, URL do site, tamanho e SHA-256;
  - sem redirecionamento, resposta de até 2 MB, tempo limite de 20 s, `User-Agent: PT2VHF-CW-updater`;
  - operação em andamento adia a instalação; falha não repete em laço (nova tentativa só depois de 6 h);
  - um atualizador por vez (mutex `PT2VHF_CW_Updater`), instância única do app, resultado mostrado na abertura seguinte;
  - testes unitários e três passos de OTA no CI Windows (simulado, com o programa real instalado, e com outra
    cópia aberta e dois atualizadores juntos).
- **Fora do escopo:** edição portátil (não existe neste app) e publicação de versão nova (só quando o mantenedor pedir).

### Assinatura dos binários pela SignPath Foundation (pedido em 25/12/2026)

- CI preparado no PR #14; falta a aprovação da Foundation, a configuração em app.signpath.io e os segredos.

### PT2VHF Support: tela "Apoie o projeto" (issue #13)

- Implementação parcial guardada no branch local `feat/pt2vhf-support`; faltam documentação, teste de interface e revisão.

## Concluídos

- 0.1.0-beta.6 (04/12/2026): ruído não vira mais texto (só caractere de tom coerente).
- 0.1.0-beta.5 (01/12/2026): sintonia automática ignora zumbido; flutter e QSB.
- 0.1.0-beta.4 (29/11/2026): OTA usando a API real do site.
