"""Download pinned local inference assets. All writes stay inside this project."""
import concurrent.futures
import gzip
import hashlib
import json
from pathlib import Path
import re
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = json.loads((ROOT / 'model-assets.json').read_text())


def valid(path, digest):
    return path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest


def download(url, path, digest=None):
    if path.is_file() and (not digest or valid(path, digest)):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.download')
    print('Downloading', path.name, flush=True)
    urllib.request.urlretrieve(url, temp)
    if digest and not valid(temp, digest):
        temp.unlink()
        raise RuntimeError('Checksum mismatch: ' + path.name)
    temp.replace(path)


def translation_file(file):
    spec = MANIFEST['translation']
    url = spec['source'] + '/resolve/' + spec['revision'] + '/' + file['path']
    download(url, ROOT / 'public/models/opus-mt-en-zh' / file['path'], file['sha256'])


with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    list(pool.map(translation_file, MANIFEST['translation']['files']))

speech = MANIFEST['speech']
destination = ROOT / 'public/vendor/sherpa'
if not all(valid(destination / f['path'], f['sha256']) for f in speech['files']):
    archive = ROOT / '.model-downloads/kokoro.tar.bz2'
    download(speech['source'], archive, speech['sha256'])
    destination.mkdir(parents=True, exist_ok=True)
    allowed = {f['path']: f['sha256'] for f in speech['files']}
    with tarfile.open(archive) as bundle:
        for member in bundle.getmembers():
            name = Path(member.name).name
            if member.isfile() and name in allowed:
                payload = bundle.extractfile(member).read()
                if hashlib.sha256(payload).hexdigest() != allowed[name]:
                    raise RuntimeError('Invalid speech asset: ' + name)
                (destination / name).write_bytes(payload)

dictionary = ROOT / 'public/data/cedict.json'
if not dictionary.is_file():
    print('Downloading the current CC-CEDICT dictionary', flush=True)
    source = MANIFEST['dictionary']['source']
    content = gzip.decompress(urllib.request.urlopen(source).read()).decode()
    entries = {}
    for line in content.splitlines():
        match = re.match(r'\S+ (\S+) \[(.*?)\] /(.*)/$', line)
        if match:
            text, reading, meaning = match.groups()
            entries.setdefault(text, []).append([reading, meaning])
    dictionary.parent.mkdir(parents=True, exist_ok=True)
    dictionary.write_text(json.dumps(entries, ensure_ascii=False, separators=(',', ':')))
    (dictionary.parent / 'CEDICT-LICENSE.txt').write_text(
        '\n'.join(line for line in content.splitlines() if line.startswith('#'))
        + '\nSource: ' + source + '\nChanges: simplified-headword JSON index.\n')

print('Local translation, speech and dictionary assets ready.')
