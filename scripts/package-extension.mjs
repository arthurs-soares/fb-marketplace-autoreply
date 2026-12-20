import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = process.cwd();
const distDir = resolve(rootDir, 'dist');
const zipPath = resolve(rootDir, 'dist.zip');
const manifestPath = resolve(distDir, 'manifest.json');

if (!existsSync(manifestPath)) {
  console.error('Erro: dist/manifest.json não encontrado. Execute "npm run build" primeiro.');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.manifest_version !== 3) {
  console.error(`Erro: manifest_version esperado 3, encontrado ${manifest.manifest_version}`);
  process.exit(1);
}

const requiredFiles = new Set([
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.side_panel?.default_path,
  manifest.options_page,
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  ...(manifest.content_scripts ?? []).flatMap((cs) => [...(cs.js ?? []), ...(cs.css ?? [])]),
]);

const missing = [];
for (const rel of requiredFiles) {
  if (!rel || typeof rel !== 'string') continue;
  if (!existsSync(resolve(distDir, rel))) {
    missing.push(rel);
  }
}

if (missing.length > 0) {
  console.error(`Erro: arquivos declarados no manifest ausentes em dist/: ${missing.join(', ')}`);
  process.exit(1);
}

if (existsSync(zipPath)) {
  rmSync(zipPath, { force: true });
}

if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path '${distDir}\\*' -DestinationPath '${zipPath}' -Force`,
    ],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: distDir, stdio: 'inherit' });
}

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log(
  `Pacote gerado com sucesso: dist.zip (${sizeKb} KB) · v${manifest.version} · ${requiredFiles.size} arquivos validados.`
);
