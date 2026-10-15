# Translation check: every t("key") in components must exist in all messages/{ru,en,pl}.json.
# Run from app/:  python3 scripts/check-i18n.py   (empty output = all good; -v shows dynamic keys)
import json,re,sys,glob,os
msgs={l:json.load(open(f'messages/{l}.json')) for l in ('ru','en','pl')}
def has(m,path):
    for p in path.split('.'):
        if not isinstance(m,dict) or p not in m: return False
        m=m[p]
    return True
verbose='-v' in sys.argv
strict='--strict' in sys.argv   # for CI: exit code 1 if anything is missing
DECL=re.compile(r"const (\w+) = (?:await )?(?:useTranslations|getTranslations)\('([\w.]+)'\)")
bad=0
for f in glob.glob('src/**/*.tsx',recursive=True):
    s=open(f).read()
    # translator declarations with positions: in a file with several components one name (t) may mean different sections,
    # so every call uses the nearest declaration above it
    decls={}
    for m in DECL.finditer(s): decls.setdefault(m.group(1),[]).append((m.start(),m.group(2)))
    def ns_at(var,pos):
        before=[n for p,n in decls[var] if p<=pos]
        return before[-1] if before else decls[var][0][1]
    def check(var,pos,key,note):
        global bad
        ns=ns_at(var,pos)
        for l in msgs:
            if not has(msgs[l],ns+'.'+key):
                print(f'MISSING {l} {ns}.{key}  ({os.path.basename(f)}:{s[:pos].count(chr(10))+1}){note}'); bad+=1
    for var in decls:
        for m in re.finditer(r"(?<![\w.])"+var+r"\((['`])([^'`]+)\1([^)]*)",s):
            key=m.group(2)
            if '${' in key or m.group(1)=='`':
                if verbose: print('DYN',f,ns_at(var,m.start()),key)
                continue
            check(var,m.start(),key,'')
        # ternary keys: t(cond ? 'a' : 'b')
        for m in re.finditer(r"(?<![\w.])"+var+r"\([^'`)]*\? *'(\w+)' *: *'(\w+)'",s):
            for key in m.groups(): check(var,m.start(),key,' ternary')

if strict and bad:
    sys.exit(f'{bad} missing translation keys')
