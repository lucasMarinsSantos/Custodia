// Atualiza a base de domínios (G-02): baixa a lista Tranco (domínios mais acessados, gratuita) e acrescenta
// à base atual os domínios cuja categoria dá para inferir pelo nome. Rodar: `npm run domains:update`.
// A versão (AAAAMMDD) sobe a cada execução; o app só aceita versão maior que a que já tem.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DOMAINS } from '../src/data/domains';

const KEYWORDS: [RegExp, string][] = [
  [/bank|banco|credit|pay|finan|invest/, 'finance'],
  [/mail/, 'email'],
  [/shop|store|loja|market|mercado/, 'shopping'],
  [/news|tv|music|movie|stream|game/, 'entertainment'],
  [/gov/, 'government'],
  [/edu|univ|escola|curso/, 'education'],
  [/health|saude|clinic|hospital/, 'health'],
  [/travel|viagem|hotel|air|booking/, 'travel'],
  [/git|dev|code|cloud/, 'development'],
];

function main() {
  // Baixe https://tranco-list.eu/top-1m.csv.zip, descompacte e informe o caminho do CSV
  const csvPath = process.env.TRANCO_CSV;
  if (!csvPath) throw new Error('Rode com TRANCO_CSV=caminho/top-1m.csv (lista de https://tranco-list.eu)');
  const csv = readFileSync(csvPath, 'utf8');
  const out: Record<string, { c: string; n: string; t?: boolean }> = { ...DOMAINS };
  for (const line of csv.split('\n').slice(0, 20000)) {
    const domain = line.split(',')[1]?.trim().toLowerCase();
    if (!domain || out[domain] || !/^[a-z0-9.-]{3,80}$/.test(domain)) continue;
    const hit = KEYWORDS.find(([re]) => re.test(domain));
    if (hit) out[domain] = { c: hit[1], n: domain.split('.')[0] };
  }
  const version = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
  const body = Object.entries(out)
    .map(([d, v]) => `  ${JSON.stringify(d)}: ${JSON.stringify(v)},`)
    .join('\n');
  writeFileSync(
    join(__dirname, '../src/data/domains.ts'),
    `export interface DomainEntry {\n  c: string;\n  n: string;\n  t?: boolean;\n}\n\nexport const DOMAINS_VERSION = ${version};\n\nexport const DOMAINS: Record<string, DomainEntry> = {\n${body}\n};\n`,
  );
  console.log(`Base atualizada: ${Object.keys(out).length} domínios, versão ${version}`);
}

try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
