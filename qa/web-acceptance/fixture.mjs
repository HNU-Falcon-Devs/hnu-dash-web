import { createServerClient } from '@supabase/ssr';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const dir = process.env.QA_PRIVATE;
const cfg = JSON.parse(readFileSync(dir+'/status.json','utf8'));
const url=process.env.NEXT_PUBLIC_SUPABASE_URL, anon=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const service=cfg.SERVICE_ROLE_KEY||cfg.SECRET_KEY;
if (!service || service===anon) throw Error('local key separation missing');
const org=randomUUID();
async function actor(label) {
  const email='cloudqa-'+label+'-'+randomBytes(5).toString('hex')+'@hnu.edu.ph';
  const password=randomBytes(24).toString('hex')+'Aa1!';
  const res=await fetch(url+'/auth/v1/admin/users',{method:'POST',headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},body:JSON.stringify({email,password,email_confirm:true}),signal:AbortSignal.timeout(15000)});
  if (!res.ok) throw Error('synthetic actor creation failed');
  const user=await res.json();
  if (!/^[0-9a-f-]{36}$/i.test(user.id)) throw Error('unexpected actor id');
  const jar=new Map();
  const client=createServerClient(url,anon,{cookies:{
    getAll:()=>[...jar.values()].map(({name,value})=>({name,value})),
    setAll:items=>{for(const item of items){if(item.options?.maxAge===0)jar.delete(item.name);else jar.set(item.name,item);}}
  }});
  const signed=await client.auth.signInWithPassword({email,password});
  if(signed.error || signed.data.user?.id!==user.id || !jar.size) throw Error('genuine Auth cookie session failed');
  const verified=await client.rpc('hnu_verified_user');
  if(verified.error || verified.data!==true) throw Error('verified identity failed');
  if (!signed.data.session?.access_token) throw Error('missing genuine token');
  return {id:user.id,email,accessToken:signed.data.session.access_token,cookies:[...jar.values()].map(({name,value})=>({name,value,domain:'127.0.0.1',path:'/'}))};
}
async function studentFixture(){
  if (!['http://127.0.0.1:54321','http://localhost:54321'].includes(url) ||
      process.env.RUNNER_ENVIRONMENT!=='github-hosted' ||
      process.env.GITHUB_REPOSITORY!=='HNU-Falcon-Devs/hnu-dash-web') throw Error('fixture boundary');
  const actors={};
  for(const k of ['S','E','F','U','H','T','A']) actors[k]=await actor('student-'+k.toLowerCase());
  const o=randomUUID();
  const students={S:'QA-STUDENT-S',E:'QA-STUDENT-E',F:'QA-STUDENT-F',H:'QA-STUDENT-H',T:'QA-STUDENT-T'};
  const rows=Object.entries(students).map(([k,id])=>{
    const year=k==='S'?4:k==='H'?3:2;
    const program=k==='S'?'BSIT':'OTHER';
    return "('"+id+"','Synthetic "+k+"','"+program+"',"+year+",'"+actors[k].email+"')";
  }).join(',');
  const sql=[
    "insert into public.organizations(id,slug,name) values ('"+o+"','cloud-qa-student','Synthetic Student QA')",
    "insert into public.platform_admins(user_id) values ('"+actors.A.id+"')",
    "insert into public.organization_memberships(organization_id,user_id,role,granted_by) values ('"+o+"','"+actors.H.id+"','leader','"+actors.A.id+"'),('"+o+"','"+actors.T.id+"','staff','"+actors.A.id+"')",
    "insert into public.students(student_id,full_name,program_code,year_level,institutional_email) values "+rows,
    "insert into offline_b1_private.entry_enabled_organizations values ('"+o+"')",
    "insert into offline_b1_private.a2_enabled_organizations values ('"+o+"')",
    "insert into offline_b1_private.a4_enabled_organizations values ('"+o+"')",
    "insert into offline_b1_private.a2_population(organization_id,program_code,year_level) values ('"+o+"','BSIT',4),('"+o+"','OTHER',3)"
  ].join(';\n')+';';
  execFileSync('docker',['exec','-i','supabase_db_hnu-dash-backend','psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:sql,stdio:['pipe','pipe','pipe'],timeout:15000});
  for(const [k,id] of Object.entries(students)){
    const a=actors[k],headers={apikey:anon,Authorization:'Bearer '+a.accessToken,'Content-Type':'application/json'};
    const res=await fetch(url+'/rest/v1/rpc/onboard_student_identity',{method:'POST',headers,body:'{}',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!res.ok || (await res.json()).status!=='linked') throw Error('student link failed');
    const identity=await fetch(url+'/rest/v1/rpc/my_account_identity',{method:'POST',headers,body:'{}',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!identity.ok || (await identity.json()).student?.student_id!==id) throw Error('student identity mismatch');
  }
  writeFileSync(dir+'/student-sessions.json',JSON.stringify({actors,students,org:o}),{mode:0o600,flag:'wx'});
}

async function reviewFixture(){
  if (!['http://127.0.0.1:54321','http://localhost:54321'].includes(url) ||
      process.env.RUNNER_ENVIRONMENT!=='github-hosted' ||
      process.env.GITHUB_REPOSITORY!=='HNU-Falcon-Devs/hnu-dash-web') throw Error('fixture boundary');
  const actors={},orgs={},students={};
  const query=sql=>execFileSync('docker',['exec','-i','supabase_db_hnu-dash-backend','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],
    {input:sql,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:15000}).trim();
  if(query('select count(*) from auth.users;')!=='14') throw Error('review fixture initial cardinality');
  for(const k of ['H','D','T','S','A','Q','U','X']) actors[k]=await actor('review-'+k.toLowerCase());
  for(const k of ['R','C','N','F']) orgs[k]=randomUUID();
  for(const k of ['H','D','T','S','A','Q','X']) students[k]='QA-REVIEW-'+k;
  // Distinct population pairs: the Head is the only selected officer and S
  // the only selected regular. Review-only actors are neither assigned nor rostered.
  const sql=[
    'begin',
    'insert into public.organizations(id,slug,name) values '+Object.entries(orgs).map(([k,id])=>"('"+id+"','cloud-qa-review-"+k.toLowerCase()+"','Synthetic Review "+k+"')").join(','),
    'insert into public.platform_admins(user_id) values '+['A','Q','U'].map(k=>"('"+actors[k].id+"')").join(','),
    'insert into public.organization_memberships(organization_id,user_id,role,granted_by) values '+
      [['R','H','leader'],['R','D','staff'],['R','T','staff'],['R','Q','staff'],['C','H','leader'],['C','D','staff'],['C','T','staff'],['N','H','leader'],['N','T','staff'],['F','X','leader']].map(([o,k,role])=>"('"+orgs[o]+"','"+actors[k].id+"','"+role+"','"+actors.A.id+"')").join(','),
    'insert into public.students(student_id,full_name,program_code,year_level,institutional_email) values '+Object.entries(students).map(([k,id])=>"('"+id+"','Synthetic Review "+k+"','"+(k==='S'?'QA-REV-REG':k==='H'?'QA-REV-OFF':'QA-REV-OTHER')+"',"+(k==='H'?3:4)+",'"+actors[k].email+"')").join(','),
    'insert into offline_b1_private.entry_enabled_organizations values '+['R','C','N','F'].map(k=>"('"+orgs[k]+"')").join(','),
    'insert into offline_b1_private.a2_enabled_organizations values '+['R','C','N','F'].map(k=>"('"+orgs[k]+"')").join(','),
    'insert into offline_b1_private.a4_enabled_organizations values '+['R','C'].map(k=>"('"+orgs[k]+"')").join(','),
    'insert into offline_b1_private.a2_population(organization_id,program_code,year_level) values '+['R','C','N'].flatMap(k=>["('"+orgs[k]+"','QA-REV-REG',4)","('"+orgs[k]+"','QA-REV-OFF',3)"]).join(','),
    'commit'
  ].join(';\n')+';';
  query(sql);
  for(const [k,id] of Object.entries(students)){
    const a=actors[k],headers={apikey:anon,Authorization:'Bearer '+a.accessToken,'Content-Type':'application/json'};
    const res=await fetch(url+'/rest/v1/rpc/onboard_student_identity',{method:'POST',headers,body:'{}',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!res.ok || (await res.json()).status!=='linked') throw Error('review student link failed');
    const identity=await fetch(url+'/rest/v1/rpc/my_account_identity',{method:'POST',headers,body:'{}',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!identity.ok || (await identity.json()).student?.student_id!==id) throw Error('review identity mismatch');
  }
  const u=await fetch(url+'/rest/v1/rpc/my_account_identity',{method:'POST',headers:{apikey:anon,Authorization:'Bearer '+actors.U.accessToken,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!u.ok || (await u.json()).student!==null || query('select count(*) from auth.users;')!=='22') throw Error('review fixture cardinality or unlinked identity');
  writeFileSync(dir+'/review-sessions.json',JSON.stringify({actors,students,orgs}),{mode:0o600,flag:'wx'});
}
if(process.argv.length===3 && process.argv[2]==='review'){
  try { await reviewFixture(); } catch { console.error('BLOCKED: review fixture'); process.exitCode=1; }
} else if(process.argv.length===3 && process.argv[2]==='student'){
  try { await studentFixture(); } catch { console.error('BLOCKED: student fixture'); process.exitCode=1; }
} else if(process.argv.length!==2){
  console.error('BLOCKED: unknown fixture mode'); process.exitCode=1;
} else try {
  const head=await actor('head'), ordinary=await actor('ordinary');
  const authHead=await actor('auth-head'), authOrdinary=await actor('auth-ordinary');
  execFileSync('docker',['exec','-i','supabase_db_hnu-dash-backend','psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:`insert into public.organizations(id,slug,name) values ('${org}','cloud-qa-org','Synthetic Cloud QA Organization'); insert into public.organization_memberships(organization_id,user_id,role,granted_by) values ('${org}','${head.id}','leader','${head.id}'); insert into public.organization_memberships(organization_id,user_id,role,granted_by) values ('${org}','${authHead.id}','leader','${authHead.id}'); insert into offline_b1_private.entry_enabled_organizations values ('${org}'); insert into offline_b1_private.a2_enabled_organizations values ('${org}'); insert into offline_b1_private.a2_population(organization_id,program_code,year_level) values ('${org}','BSIT',1);`,stdio:['pipe','pipe','pipe'],timeout:15000});
  writeFileSync(dir+'/sessions.json',JSON.stringify({head,ordinary,org}),{mode:0o600});
  writeFileSync(dir+'/auth-sessions.json',JSON.stringify({head:authHead,ordinary:authOrdinary}),{mode:0o600});
  // Independent lifecycle organization: the existing draft-only pair stays untouched.
  const lifeOrg=randomUUID(), foreignOrg=randomUUID();
  const lifeHead=await actor('life-head'), staff=await actor('life-staff'), foreign=await actor('foreign-head');
  const sql=`insert into public.organizations(id,slug,name) values ('${lifeOrg}','cloud-qa-lifecycle','Synthetic Lifecycle QA'),('${foreignOrg}','cloud-qa-foreign','Synthetic Foreign QA');
insert into public.organization_memberships(organization_id,user_id,role,granted_by) values ('${lifeOrg}','${lifeHead.id}','leader','${lifeHead.id}'),('${lifeOrg}','${staff.id}','staff','${lifeHead.id}'),('${foreignOrg}','${foreign.id}','leader','${foreign.id}');
insert into public.students(student_id,full_name,program_code,year_level,institutional_email) values ('QA-LIFE-HEAD','Synthetic Head','BSIT',1,'${lifeHead.email}'),('QA-LIFE-STAFF','Synthetic Staff','BSIT',1,'${staff.email}'),('QA-LIFE-REG','Synthetic Regular','BSIT',1,null);
insert into offline_b1_private.entry_enabled_organizations values ('${lifeOrg}');
insert into offline_b1_private.a2_enabled_organizations values ('${lifeOrg}');
insert into offline_b1_private.a2_population(organization_id,program_code,year_level) values ('${lifeOrg}','BSIT',1);
insert into offline_b1_private.a4_enabled_organizations values ('${lifeOrg}');`;
  execFileSync('docker',['exec','-i','supabase_db_hnu-dash-backend','psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:sql,stdio:['pipe','pipe','pipe'],timeout:15000});
  for (const a of [lifeHead,staff]) {
    const res=await fetch(url+'/rest/v1/rpc/onboard_student_identity',{method:'POST',headers:{apikey:anon,Authorization:'Bearer '+a.accessToken,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000)});
    if(!res.ok || (await res.json()).status!=='linked') throw Error('synthetic officer self-link failed');
  }
  writeFileSync(dir+'/lifecycle-sessions.json',JSON.stringify({org:lifeOrg,head:lifeHead,staff,foreign,ordinary}),{mode:0o600});
  console.log('Two independent pairs of synthetic Auth-issued SSR sessions prepared');
} catch {
  console.error('BLOCKED: synthetic fixture or genuine Auth session bootstrap failed');
  process.exitCode=1;
}
