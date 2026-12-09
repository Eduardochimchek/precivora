# Contribuindo com o Precivora

Obrigado pelo interesse em contribuir. O Precivora é local-first: nada de conta nem servidor, e os dados ficam no aparelho. Mudanças devem manter isso.

## Preparar o ambiente

Requer Node.js 20 LTS ou superior.

```bash
npm install
npm run dev
```

## Antes de abrir um pull request

```bash
npm run typecheck
npm test
npm run build
```

## Combinados

- Um assunto por pull request, com título e descrição curtos.
- Textos da interface em português do Brasil.
- Nada de dado pessoal real em capturas de tela ou testes: use dados fictícios.
- Mudança que mexe no formato do backup precisa de migração e de teste.

Dúvida ou ideia? Abra uma issue.
