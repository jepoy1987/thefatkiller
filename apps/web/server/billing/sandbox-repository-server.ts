import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { createSandboxRepository, sandboxRepositoryConfigured } from './sandbox-repository';

/** No caller uses this yet. Scope is the pre-existing dedicated sandbox
 * Preview branch only, even if flags are accidentally configured elsewhere. */
export function getSandboxRepository(env: Record<string, string | undefined> = process.env) {
  if (!sandboxRepositoryConfigured(env)) return null;
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.TFK_STRIPE_SANDBOX_DB_SERVICE_KEY!, {
    auth: {persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global: {fetch:(input,init)=>fetch(input,{...init,redirect:'error',cache:'no-store'})},
  });
  return createSandboxRepository(async (name,args) => {
    const {data,error} = await client.rpc(name,args).abortSignal(AbortSignal.timeout(8000));
    if (error) throw new Error('Sandbox storage unavailable.');
    return data;
  });
}
