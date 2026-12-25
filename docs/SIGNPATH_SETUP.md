# Assinatura pela SignPath Foundation: como está e como ligar

## Como o CI está preparado

`.github/workflows/windows-installer.yml` assina em duas rodadas, com a mesma configuração de artefato
(`.signpath/artifact-configuration.xml`):

1. **Programa:** `PT2VHF CW.exe`, da pasta `release/win-unpacked`.
2. O instalador NSIS é gerado a partir dessa pasta, já com o programa assinado dentro.
3. **Instalador:** `PT2VHF-CW-Setup-<versão>.exe`.

Cada rodada envia o arquivo como artefato do GitHub, espera a aprovação manual na SignPath (até 1 hora), confere
com `Get-AuthenticodeSignature` (falha se não for `Valid`) e troca o arquivo. O SHA-256 e a entrada do site são
calculados depois, sobre o instalador final.

A assinatura só roda quando **tudo** isto é verdade; senão o build sai igual, sem assinatura:

- o segredo `SIGNPATH_API_TOKEN` existe;
- o segredo `SIGNPATH_ORGANIZATION_ID` existe;
- o workflow foi disparado à mão (`workflow_dispatch`) com a opção **assinar** marcada.

Push e pull request nunca pedem assinatura: cada pedido precisa de aprovação manual.

Identificadores com valor padrão, que podem ser trocados por variáveis do repositório (aba Variables):
`SIGNPATH_PROJECT_SLUG` (`PT2VHF-CW`), `SIGNPATH_SIGNING_POLICY_SLUG` (`release-signing`) e
`SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` (`initial`).

## Passo a passo para ligar

1. Verificação em duas etapas ligada no GitHub.
2. Pedido em https://signpath.org/apply (dados em `docs/SIGNPATH_APPLICATION.md`). A resposta vem por e-mail.
3. Em https://app.signpath.io: ligar a verificação em duas etapas e anotar o **Organization ID**.
4. Instalar o SignPath GitHub App no repositório `alexpmr/PT2VHF-Decoder-Encoder` (Trusted Build Systems > GitHub.com).
5. No projeto: repositório `https://github.com/alexpmr/PT2VHF-Decoder-Encoder`, Trusted Build System GitHub.com
   ligado, configuração de artefato com o XML de `.signpath/artifact-configuration.xml` e a política
   `release-signing` com aprovação manual e origem restrita ao branch `main`.
6. Criar um usuário de CI com permissão de Submitter e copiar o API token.
7. No GitHub, Settings > Secrets and variables > Actions > Secrets: `SIGNPATH_API_TOKEN` e
   `SIGNPATH_ORGANIZATION_ID`. Se os slugs do projeto forem outros, cadastrar as variáveis acima.
8. Disparar o workflow na `main` e aprovar os dois pedidos em app.signpath.io.
9. Depois da primeira versão assinada: trocar "Current signing status" em `CODE_SIGNING_POLICY.md` e o texto de
   situação na página https://www.pt2vhf.com/cw.

## Limites conhecidos

- O desinstalador do NSIS e os binários do Electron/Chromium ficam sem assinatura do projeto.
- A origem da assinatura é o branch `main`: o código precisa estar nele (hoje está em pull requests abertos).
- O SmartScreen ainda pode avisar nas primeiras semanas, até o certificado ganhar reputação.
- A atualização automática confere SHA-256, não a assinatura do instalador.
