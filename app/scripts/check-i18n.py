# Проверка переводов: каждый t("key") из компонентов должен быть во всех messages/{ru,en,pl}.json.
# Запуск из каталога app/:  python3 scripts/check-i18n.py   (пустой вывод = всё на месте; -v — показать динамические ключи)
import json,re,sys,glob,os
msgs={l:json.load(open(f'messages/{l}.json')) for l in ('ru','en','pl')}
def has(m,path):
    for p in path.split('.'):
        if not isinstance(m,dict) or p not in m: return False
        m=m[p]
    return True
verbose='-v' in sys.argv
strict='--strict' in sys.argv   # для CI: код возврата 1, если есть пропуски
DECL=re.compile(r"const (\w+) = (?:await )?(?:useTranslations|getTranslations)\('([\w.]+)'\)")
bad=0
for f in glob.glob('src/**/*.tsx',recursive=True):
    s=open(f).read()
    # объявления переводчиков с позициями: в файле с несколькими компонентами одно имя (t) может значить разные разделы,
    # поэтому для каждого вызова берём ближайшее объявление выше по тексту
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
