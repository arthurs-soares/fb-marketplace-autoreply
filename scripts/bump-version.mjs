import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = process.cwd();
const pkgPath = resolve(rootDir, 'package.json');
const manifestPath = resolve(rootDir, 'public', 'manifest.json');

const levelArg = (process.argv[2] || 'patch').toLowerCase();
const validLevels = new Set(['major', 'minor', 'patch']);
if (!validLevels.has(levelArg)) {
  console.error(`Uso: node scripts/bump-version.mjs [major|minor|patch] (recebido: ${levelArg})`);
  process.exit(1);
}

function bumpSemver(version, level) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!match) {
    throw new Error(`Versão inválida: "${version}". Esperado formato X.Y.Z.`);
  }
  let major = Number(match[1]);
  let minor = Number(match[2]);
  let patch = Number(match[3]);

  if (level === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (level === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const current = manifest.version || pkg.version;
const next = bumpSemver(current, levelArg);

pkg.version = next;
manifest.version = next;

writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(`Versão atualizada (${levelArg}): ${current} -> ${next}`);
