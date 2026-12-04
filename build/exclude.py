"""Catalog exclusion list (data/curated/excluded.json).

Boards listed here are omitted from models.json and must not be re-added by
build_site.py, autoadd.py, or the monthly update. Typical reason: 'no photo' —
no official product photo or official-archive diagram of that exact board
could be verified.

drop_archives / drop_files / drop_manifests are removed from the published
site. GitHub Release assets are never deleted.
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, 'data/curated/excluded.json')
SITE = os.path.join(ROOT, 'site')


def _norm(s):
    return re.sub(r'[^A-Z0-9]', '', (s or '').upper())


def load_excluded():
    if not os.path.exists(PATH):
        return []
    data = json.load(open(PATH, encoding='utf-8'))
    if isinstance(data, dict):
        return data.get('boards', [])
    return data


def _index(entries=None):
    entries = entries if entries is not None else load_excluded()
    ids, models, archives = set(), set(), set()
    for b in entries:
        if b.get('id'):
            ids.add(b['id'])
        if b.get('model'):
            models.add(b['model'])
            models.add(_norm(b['model']))
        for n in b.get('drop_archives') or []:
            archives.add(n)
    return ids, models, archives


_IDS = _MODELS = _ARCH = None


def reload():
    global _IDS, _MODELS, _ARCH
    _IDS, _MODELS, _ARCH = _index()


def _ensure():
    if _IDS is None:
        reload()


def is_excluded(id=None, model=None):
    _ensure()
    if id and id in _IDS:
        return True
    if model and (model in _MODELS or _norm(model) in _MODELS):
        return True
    return False


def omit_archive(name):
    _ensure()
    return name in _ARCH


def omit_slugs(archives):
    """Archive slugs (and names) that should be dropped from the published files list / docs index."""
    slugs = set()
    for a in archives:
        if omit_archive(a.get('name')):
            if a.get('slug'):
                slugs.add(a['slug'])
            if a.get('name'):
                slugs.add(a['name'])
    return slugs


def append_excluded(entry):
    """Add an entry if its id/model is not already listed. Returns True if written."""
    if is_excluded(id=entry.get('id'), model=entry.get('model')):
        return False
    data = json.load(open(PATH, encoding='utf-8')) if os.path.exists(PATH) else {'_comment': '', 'boards': []}
    if isinstance(data, list):
        data = {'_comment': '', 'boards': data}
    data.setdefault('boards', []).append(entry)
    json.dump(data, open(PATH, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    open(PATH, 'a', encoding='utf-8').write('\n')
    reload()
    return True


def _unique_blobs(manifest_rels):
    """Blobs referenced only by the given manifests (not by any remaining manifest)."""
    man_dir = os.path.join(SITE, 'data/manifests')
    drop = {os.path.normpath(p) for p in manifest_rels}
    other = set()
    if os.path.isdir(man_dir):
        for fn in os.listdir(man_dir):
            rel = os.path.normpath(os.path.join('data/manifests', fn))
            if rel in drop or not fn.endswith('.json'):
                continue
            try:
                d = json.load(open(os.path.join(man_dir, fn), encoding='utf-8'))
            except Exception:
                continue
            for r in d.get('tree') or []:
                if isinstance(r, list) and len(r) > 2 and r[2]:
                    other.add(r[2])
    unique = set()
    for rel in drop:
        fp = os.path.join(SITE, rel)
        if not os.path.exists(fp):
            continue
        try:
            d = json.load(open(fp, encoding='utf-8'))
        except Exception:
            continue
        for r in d.get('tree') or []:
            if isinstance(r, list) and len(r) > 2 and r[2] and r[2] not in other:
                unique.add(r[2])
    return unique


def purge_dropped_files():
    """Delete published site files that belong only to excluded boards.

    Release-hosted assets are left alone (they are not listed in drop_files).
    Returns the list of relative paths removed.
    """
    deleted = []
    mans = []
    for b in load_excluded():
        for rel in b.get('drop_files') or []:
            fp = os.path.join(SITE, rel)
            if os.path.exists(fp):
                os.remove(fp)
                deleted.append(rel)
        mans += b.get('drop_manifests') or []
    for blob in _unique_blobs(mans):
        fp = os.path.join(SITE, 'docs/b', blob)
        if os.path.exists(fp):
            os.remove(fp)
            deleted.append('docs/b/' + blob)
    for rel in mans:
        fp = os.path.join(SITE, rel)
        if os.path.exists(fp):
            os.remove(fp)
            deleted.append(rel)
    if deleted:
        print('purged excluded-only files:', len(deleted))
    return deleted
