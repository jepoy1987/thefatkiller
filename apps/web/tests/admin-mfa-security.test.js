import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source=path=>readFile(new URL(path,import.meta.url),'utf8');
test('support content fails closed on database MFA readiness and administrator role',async()=>{
 const page=await source('../app/admin/support/page.tsx');
 assert.match(page,/if\(role!=='admin'\) notFound/);
 assert.match(page,/rpc\('admin_mfa_ready'\)/);
 assert.match(page,/error\?<p role="alert".*ready===true\?<SupportForm\/>:<AdminMfaForm\/>/);
});
test('MFA uses the authenticated browser session and reloads trusted authorization',async()=>{
 const form=await source('../app/admin/support/mfa-form.tsx');
 assert.match(form,/auth\.mfa\.listFactors/);
 assert.match(form,/auth\.mfa\.enroll\(\{factorType:'totp'\}\)/);
 assert.match(form,/auth\.mfa\.challengeAndVerify\(\{factorId,code\}\)/);
 assert.match(form,/setEnrollment\(null\);setCode\(''\)/);
 assert.match(form,/router\.refresh\(\)/);
 assert.doesNotMatch(form,/localStorage|sessionStorage|console\.|dangerouslySetInnerHTML|service_role|\.unenroll\(/);
});
test('the support action still reaches the protected RPC rather than trusting client step-up state',async()=>{
 const action=await source('../server/actions/admin-support.ts');
 assert.match(action,/rpc\('admin_support_lookup',\{p_target_user_id:memberId,p_case_id:caseId\}\)/);
 assert.doesNotMatch(action,/form\.get\('aal|form\.get\('mfa|service_role/);
});
