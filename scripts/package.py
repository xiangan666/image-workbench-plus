"""Package, then check a deterministic ToolPkg (never bundle credentials or dependencies)."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
import argparse
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / 'manifest.json').read_text())
FILES = ['.gitignore', 'manifest.json', 'package.json', 'package-lock.json', 'tsconfig.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'dist/main.js', 'dist/tools.js', 'dist/ui/workbench.ui.js']
for directory in ('src', 'types/v201', 'resources', 'scripts', 'test', 'docs'):
    FILES.extend(p.relative_to(ROOT).as_posix() for p in (ROOT / directory).rglob('*') if p.is_file() and '__pycache__' not in p.parts)
FILES = sorted(FILES)
TARGET = ROOT / 'artifacts' / f"image-workbench-plus-{MANIFEST['version']}.toolpkg"
SUM = TARGET.with_suffix('.toolpkg.sha256')

def check():
    project = json.loads((ROOT / 'package.json').read_text())
    lock = json.loads((ROOT / 'package-lock.json').read_text())
    if not MANIFEST['version'] == project['version'] == lock['version'] == lock['packages']['']['version']:
        raise ValueError('Version mismatch')
    if MANIFEST['api_version'] != '2.0.1' or MANIFEST['schema_version'] != 1:
        raise ValueError('Unexpected manifest contract')
    with zipfile.ZipFile(TARGET) as package:
        if package.namelist() != FILES or package.testzip():
            raise ValueError('Archive entries are incomplete or corrupt')
        for name in FILES:
            path = PurePosixPath(name)
            if path.is_absolute() or '..' in path.parts or name.endswith('.toolpkg'):
                raise ValueError(f'Invalid archive path: {name}')
            if package.read(name) != (ROOT / name).read_bytes():
                raise ValueError(f'Stale archive entry: {name}')
        for expected in [MANIFEST['main'], *(sub['entry'] for sub in MANIFEST['subpackages']), *(item['path'] for item in MANIFEST['resources'])]:
            if expected not in FILES:
                raise ValueError(f'Missing manifest entry: {expected}')
        tool_head = package.read('dist/tools.js').decode().split('*/', 1)[0].removeprefix('/* METADATA').strip()
        spec = json.loads(tool_head)
        if spec != json.loads(package.read('src/tools.meta.json')) or spec['name'] != MANIFEST['subpackages'][0]['id']:
            raise ValueError('Tool metadata mismatch')
    digest = sha256(TARGET.read_bytes()).hexdigest()
    if SUM.read_text().strip() != f'{digest}  {TARGET.name}':
        raise ValueError('SHA-256 mismatch')
    print(f'{TARGET.relative_to(ROOT)}: {len(FILES)} files; SHA-256 {digest}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    if not args.verify:
        TARGET.parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(TARGET, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as package:
            for name in FILES:
                entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                package.writestr(entry, (ROOT / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        SUM.write_text(f'{sha256(TARGET.read_bytes()).hexdigest()}  {TARGET.name}\n', encoding='utf-8')
    check()
