#!/usr/bin/env python3
import importlib.util,os,subprocess,json
p='/Users/blessingphilips/Documents/Agents/credentials/credential_store.py'
s=importlib.util.spec_from_file_location('store',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
d=m.read_document('cloudflare-deploy')
if not d.get('apiKey') or not d.get('email'):raise SystemExit('Cloudflare deployment credential is incomplete')
env=os.environ.copy();env.pop('CLOUDFLARE_API_TOKEN',None);env['CLOUDFLARE_API_KEY']=d['apiKey'];env['CLOUDFLARE_EMAIL']=d['email']
preflight=subprocess.run(['node','--import','tsx','scripts/deploy-preflight.ts'],cwd=str(__import__('pathlib').Path(__file__).resolve().parent.parent),env=env)
if preflight.returncode:raise SystemExit(preflight.returncode)
r=subprocess.run(['node','node_modules/wrangler/bin/wrangler.js','deploy','--config','wrangler.local.jsonc'],cwd=str(__import__('pathlib').Path(__file__).resolve().parent.parent),env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
# Wrangler output contains deployment metadata, never credential values. Redact defensively.
output=r.stdout
for value in [d['apiKey'],d['email']]:output=output.replace(value,'[redacted]')
print(output[-6500:]);raise SystemExit(r.returncode)
