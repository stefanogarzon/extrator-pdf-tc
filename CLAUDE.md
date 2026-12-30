# extrator-pdf-tc

- Testes: `pnpm test` · Lint: `pnpm lint` · Tipos: `pnpm typecheck` · Laudos reais: `pnpm validate`
- Decisões que o código não mostra:
  - Só extrair o que está escrito. Não checar a coerência interna do laudo (área x diâmetros x perímetro).
  - Laudo real e gabarito ficam fora do repo, em `~/.local/share/extrator-pdf-tc/cases.json`. O Claude não abre os PDFs nem imprime o texto deles: usa `pnpm validate`, que mostra só código do campo e valor.
  - Valor errado apresentado como certo é a falha grave; ausente ou ambíguo é aceitável. Leitura por OCR nunca sai como "Encontrado".
  - Lados, mínimo/máximo e siglas curtas não passam por fuzzy.
  - TypeScript 6 porque o typescript-eslint ainda não aceita o 7.
