import { rollup } from '@rollup/wasm-node';
import ts from 'typescript';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = path.join(root, 'src');
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');
const run = (exe, args) => execFileSync(exe, args, { cwd: root, stdio: 'inherit' });
if (process.argv.includes('--test')) {
  run(process.execPath, [tsc, '--pretty', 'false']);
} else {
  for (const entry of ['main', 'tools', 'ui/workbench.ui']) {
    const metadata = entry === 'tools' ? JSON.parse(await readFile(path.join(src, 'tools.meta.json'), 'utf8')) : null;
    const bundle = await rollup({
      input: path.join(src, `${entry}.ts`),
      external: entry === 'main' ? ['./ui/workbench.ui.js'] : [],
      plugins: [{
        name: 'local-typescript',
        async resolveId(id, importer) {
          if (!importer || !id.startsWith('.')) return null;
          const candidate = path.resolve(path.dirname(importer), id.replace(/\.js$/, '') + '.ts');
          if (!candidate.startsWith(src + path.sep)) throw Error(`Invalid source import ${id}`);
          await access(candidate);
          return candidate;
        },
        transform(code, id) {
          if (!id.endsWith('.ts')) return null;
          return ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext }, fileName: id }).outputText;
        },
      }],
      onLog(level, log, handler) {
        if (log.code === 'UNRESOLVED_IMPORT') throw Error(log.message);
        handler(level, log);
      },
    });
    const file = path.join(root, `dist/${entry}.js`);
    try {
      await mkdir(path.dirname(file), { recursive: true });
      const { output } = await bundle.generate({ format: 'cjs', exports: 'named', interop: 'auto', esModule: true });
      await writeFile(file, (metadata ? `/* METADATA\n${JSON.stringify(metadata, null, 2)}\n*/\n` : '') + output[0].code);
    } finally { await bundle.close(); }
  }
  run('python3', ['scripts/logo.py']);
  run('python3', ['scripts/package.py']);
}
