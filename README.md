# 🎵 Cifras do Louvor

App web de cifras e repertórios para o ministério de louvor. Funciona no celular, tablet e computador, inclusive **offline** (pode ser instalado na tela inicial).

## Funcionalidades

- **Biblioteca de músicas** com busca por título, artista ou trecho da letra
- **Cole a cifra** do jeito que ela vem dos sites (acordes em cima da letra) ou em formato **ChordPro** (`[G]Santo, [D]santo`)
- **Transposição** de tom (meio em meio tom ou escolhendo o tom direto), com sustenidos/bemóis automáticos
- **Modo só letra** para os vocais (oculta os acordes)
- **Tamanho da letra** ajustável e **rolagem automática** com velocidade
- Acordes e letra **quebram linha juntos** em telas pequenas
- **Repertórios** por culto: data, ordem das músicas, tom de cada música no repertório e navegação anterior/próxima
- **Compartilhar** a lista do repertório (WhatsApp etc.)
- **Backup**: exportar/importar arquivo `.json` para passar as músicas para outros integrantes
- Tela fica **ligada** enquanto a cifra está aberta
- Tema escuro (palco) e claro

## Como rodar no computador

É um site estático, sem dependências. Qualquer servidor serve, por exemplo:

```bash
npx serve .
# ou
python -m http.server 8000
```

## Publicar no GitHub Pages

1. Envie estes arquivos para um repositório no GitHub.
2. No repositório: **Settings → Pages → Build and deployment → Deploy from a branch**, escolha `main` e a pasta `/ (root)`.
3. O app fica em `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

## Estrutura

| Arquivo | O que faz |
| --- | --- |
| `index.html` | Estrutura da página |
| `styles.css` | Visual (temas escuro/claro, celular) |
| `app.js` | Toda a lógica: cifras, transposição, repertórios, backup |
| `sw.js` | Cache para funcionar offline |
| `manifest.webmanifest`, `icon.svg` | Instalação como app |

## Próximos passos (ideias)

- Sincronizar músicas entre todos do ministério (ex.: Firebase/Supabase) com login
- Escala de integrantes por culto
- Diagramas de acordes (violão/teclado)
- Capotraste e metrônomo
- Exportar repertório em PDF
