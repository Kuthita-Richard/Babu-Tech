import subprocess, sys, json
F=sys.argv[1]; CMD=sys.argv[2]; muts=json.load(open(sys.argv[3]))
orig=open(F).read()
for name,old,new in muts:
    if old not in orig: print('!! anchor missing:', name); continue
    open(F,'w').write(orig.replace(old,new,1))
    r=subprocess.run(CMD+" 2>&1 | sed 's/\\x1b\\[[0-9;]*m//g' | grep -E 'Tests '",shell=True,capture_output=True,text=True)
    print(f"{name:58s} {r.stdout.strip()}", flush=True)
open(F,'w').write(orig)
