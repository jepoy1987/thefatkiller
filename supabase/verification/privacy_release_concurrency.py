"""Disposable-only PR79 concurrent privacy/owner/export verification."""
import hashlib
import admin_case_billing_concurrency as b
PNG=bytes.fromhex('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001449444154789c630cc8eb618001260624809b0300413c0152efc24fe10000000049454e44ae426082')
class PrivacyFixture:
 def __init__(self):
  self.f=b.Fixture(); self.case_ids=[]; self.object_ids=[]
  self.member=self.f.member; self.session=b.uid()
  b.sql(f"insert into auth.sessions(id,user_id,aal,created_at,updated_at) values('{self.session}','{self.member}','aal1',now(),now()); insert into private.member_review_requests(user_id,kind,state,revision) values('{self.member}','full_data_access','queued_local',1);")
 def member_prefix(self):
  return f"set local role authenticated; select set_config('request.jwt.claims',jsonb_build_object('sub','{self.member}','aal','aal1','session_id','{self.session}')::text,true);"
 def issue(self,resolve=False):
  case=b.sql(f"select private.issue_review_case('{self.f.a}','{self.member}','{self.f.approver}','full_data_access',1,clock_timestamp()+interval '1 hour')")
  self.case_ids.append(case)
  if resolve: self.member_call(self.f.actor(),self.resolve(case))
  return case
 def member_call(self,prefix,query):
  return b.sql(f"begin;{prefix}{query};commit;")
 def resolve(self,case):
  return f"select public.tfk_admin_review_case('{case}',true)"
 def media(self,case):
  source,obj=b.uid(),b.uid(); self.object_ids.append(obj)
  path=f'{self.member}/{source}.png'
  b.sql(f"insert into public.progress_photos(id,user_id,storage_path) values('{source}','{self.member}','{path}');insert into storage.objects(id,bucket_id,name,owner_id,version) values('{obj}','progress-photos','{path}','{self.member}','v1');")
  item=b.sql(f"select private.stage_reviewed_media('{case}','progress_photo','{source}','{obj}','v1',(select updated_at from storage.objects where id='{obj}'),decode('{PNG.hex()}','hex'),'{hashlib.sha256(PNG).hexdigest()}',true)")
  return item,obj
 def download(self,item):
  return f"select public.tfk_member_reviewed_media('{item}')"
 def json_count(self,case,n):
  b.safety(b.istrue(f"select downloads={n} from private.review_case_resolutions where case_id='{case}'"),'JSON delivery counter mismatch')
 def media_count(self,item,n):
  b.safety(b.istrue(f"select deliveries={n} from private.reviewed_media_delivery where id='{item}'"),'Media delivery counter mismatch')
 def cleanup(self):
  # Include any issued owner case for only this synthetic target.
  cases=b.sql(f"select coalesce(string_agg(quote_literal(id::text),','),'') from private.review_case_grants where target_id='{self.member}'")
  if cases:
   b.sql(f"delete from private.reviewed_media_delivery_audit where case_id in ({cases});delete from private.review_case_events where case_id in ({cases});")
  for obj in self.object_ids: b.sql(f"begin; set local storage.allow_delete_query='true'; delete from storage.objects where id='{obj}'; commit;")
  self.f.cleanup()
def resolution(f):
 c=f.issue()
 out=b.race(f.f.actor(),f.resolve(c),f.f.actor(),f.resolve(c))
 b.expect(out,{'42501'},'second resolution must deny')
 b.safety(b.istrue(f"select count(*)=1 from private.review_case_resolutions where case_id='{c}'"),'one resolution')
def json_quota(f):
 c=f.issue(True)
 for _ in range(2): f.member_call(f.member_prefix(),'select public.tfk_member_reviewed_export()')
 out=b.race(f.member_prefix(),'select public.tfk_member_comprehensive_export()',f.member_prefix(),'select public.tfk_member_redacted_privacy_context()')
 b.expect(out,{'42501'},'fourth JSON response denied');f.json_count(c,3)
def media_quota(f):
 c=f.issue(True);item,obj=f.media(c)
 f.member_call(f.member_prefix(),f.download(item))
 out=b.race(f.member_prefix(),f.download(item),f.member_prefix(),f.download(item))
 b.expect(out,{'42501'},'third media delivery denied');f.media_count(item,2)
def revoke(f):
 c=f.issue(True);item,obj=f.media(c)
 out=b.race(b.owner(),f"select private.revoke_review_case('{c}')",f.member_prefix(),f.download(item))
 b.expect(out,{'42501'},'revocation wins');b.safety(b.istrue(f"select not exists(select 1 from private.reviewed_media_delivery where id='{item}')"),'revocation purge')
def withdraw(f):
 c=f.issue(True);item,obj=f.media(c)
 out=b.race(f.member_prefix(),"select public.tfk_member_review_choice('full_data_access',false,1,true)",f.member_prefix(),f.download(item))
 b.expect(out,{'42501'},'withdrawal wins');b.safety(b.istrue(f"select not exists(select 1 from private.reviewed_media_delivery where id='{item}')"),'withdraw purge')
def deletion(f):
 c=f.issue(True);item,obj=f.media(c)
 out=b.race(f.member_prefix(),"select public.request_account_deletion('DELETE MY ACCOUNT')",f.member_prefix(),f.download(item))
 b.expect(out,{'42501'},'deletion wins');b.safety(b.istrue(f"select not exists(select 1 from private.reviewed_media_delivery where id='{item}')"),'deletion purge')
def source_replace(f):
 c=f.issue(True);item,obj=f.media(c)
 out=b.race(b.owner(),f"update storage.objects set version='v2',updated_at=clock_timestamp() where id='{obj}'",f.member_prefix(),f.download(item))
 b.expect(out,{'42501'},'source version changed during lock wait');f.media_count(item,0)
def owner_duplicate(f):
 b.sql(f"insert into private.privacy_review_owners(user_id,expires_at) values('{f.f.b}',now()+interval '2 hours')")
 query=f"select public.tfk_owner_issue_review('{f.f.a}','{f.member}','full_data_access',1,1,true)"
 out=b.race(f.f.actor(f.f.b),query,f.f.actor(f.f.b),query)
 b.expect(out,{'42501'},'duplicate owner issue denied')
 b.safety(b.istrue(f"select count(*)=1 from private.review_case_grants where target_id='{f.member}'"),'one grant')
def mfa_revocation(f):
 c=f.issue()
 out=b.race(b.owner(),f"select id from private.review_case_grants where id='{c}' for update",f.f.actor(),f.resolve(c),while_blocked=lambda:b.sql(f"update private.admin_mfa_approved_factors set revoked_at=clock_timestamp() where operator_id='{f.f.a}'"))
 b.expect(out,{'42501'},'revoked MFA denies after lock');b.safety(b.istrue(f"select used_at is null from private.review_case_grants where id='{c}'"),'no consumption')
scenarios=[resolution,json_quota,media_quota,revoke,withdraw,deletion,source_replace,owner_duplicate,mfa_revocation]
failed=0
for case in scenarios:
 f=PrivacyFixture()
 try:
  case(f);print('PASS:',case.__name__,flush=True)
 except Exception as e:
  failed+=1;print('FAIL:',case.__name__,str(e),flush=True)
 finally:
  f.cleanup()
print(f'Privacy concurrency: {len(scenarios)-failed}/{len(scenarios)} verified scenario groups',flush=True)
raise SystemExit(bool(failed))
