'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';
import { buttonStyles } from '../../../components/ui/button';

type Factor={id:string;label:string};
type Enrollment={id:string;qr:string;secret:string};

export function AdminMfaForm() {
  const router=useRouter();
  const [factors,setFactors]=useState<Factor[]>([]);
  const [selected,setSelected]=useState('');
  const [enrollment,setEnrollment]=useState<Enrollment|null>(null);
  const [code,setCode]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [pending,setPending]=useState(false);
  const [notice,setNotice]=useState('');
  const lock=useRef(false);

  useEffect(()=>{
    let active=true;
    const load=async()=>{
      try {
        const {data,error}=await createClient().auth.mfa.listFactors();
        if(!active) return;
        if(error||!data){setNotice('Authenticator status could not be loaded. Reload to try again.');return;}
        const available=data.totp.map((factor,index)=>({id:factor.id,label:factor.friendly_name||`Authenticator ${index+1}`}));
        setFactors(available);setSelected(available[0]?.id??'');setLoaded(true);
      } catch {if(active)setNotice('Authenticator status could not be loaded. Reload to try again.');}
    };
    void load();
    return ()=>{active=false;};
  },[]);

  async function enroll() {
    if(lock.current||!loaded||factors.length||enrollment) return;
    lock.current=true;setPending(true);setNotice('');
    try {
      const {data,error}=await createClient().auth.mfa.enroll({factorType:'totp'});
      if(error||!data){setNotice('Authenticator enrollment could not be started. Contact the owner if it persists.');return;}
      if(!data.totp.qr_code.startsWith('data:image/svg+xml;utf-8,')){setNotice('Authenticator enrollment could not be displayed. Contact the owner.');return;}
      setEnrollment({id:data.id,qr:data.totp.qr_code,secret:data.totp.secret});
    } catch {setNotice('Authenticator enrollment could not be started.');}
    finally {lock.current=false;setPending(false);}
  }

  async function verify(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const factorId=enrollment?.id??selected;
    if(lock.current||!factorId||!/^\d{6}$/.test(code)) return;
    lock.current=true;setPending(true);setNotice('');
    try {
      const {error}=await createClient().auth.mfa.challengeAndVerify({factorId,code});
      if(error){setNotice('Verification failed. Wait for a fresh code and try again.');return;}
      if(enrollment){setFactors([{id:enrollment.id,label:'Authenticator'}]);setSelected(enrollment.id);}
      setEnrollment(null);setCode('');
      setNotice('Authenticator verified. If access remains unavailable, contact the owner to confirm factor approval.');
      // Reload server-rendered authorization from the new session; client success alone grants nothing.
      router.refresh();
    } catch {setNotice('Verification could not be completed. Try again with a fresh code.');}
    finally {lock.current=false;setPending(false);setCode('');}
  }

  return <div className="grid gap-4">
    <p className="text-sm">Administrator operations require an owner-approved authenticator and verification within the last 15 minutes.</p>
    {loaded&&!factors.length&&!enrollment?<button type="button" disabled={pending} onClick={enroll} className={buttonStyles({className:'justify-self-start'})}>Set up authenticator</button>:null}
    {enrollment?<div className="grid gap-2 rounded-md border p-4">
      <p className="text-sm">Scan this QR code using your authenticator app. Never share the code or setup key.</p>
      {/* The Auth SDK supplies an in-memory image data URL; never render it as HTML or send it through an image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={enrollment.qr} alt="Authenticator setup QR code" width={200} height={200} className="bg-white p-2"/>
      <details className="text-sm"><summary>Enter setup key manually</summary><code className="break-all">{enrollment.secret}</code></details>
      <p className="text-sm">After verification, ask the owner to independently approve this factor before using a support case.</p>
    </div>:null}
    {loaded&&(factors.length>0||enrollment)?<form onSubmit={verify} className="grid gap-3">
      {!enrollment?<label className="grid gap-1 text-sm">Authenticator<select value={selected} onChange={event=>setSelected(event.target.value)} disabled={pending} className="min-h-11 rounded-md border bg-background px-3">{factors.map(factor=><option key={factor.id} value={factor.id}>{factor.label}</option>)}</select></label>:null}
      <label className="grid gap-1 text-sm">Six-digit verification code<input value={code} onChange={event=>setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={pending} className="min-h-11 rounded-md border bg-background px-3"/></label>
      <button type="submit" disabled={pending||!/^[0-9]{6}$/.test(code)} className={buttonStyles({className:'justify-self-start'})}>{pending?'Verifying…':'Verify authenticator'}</button>
    </form>:null}
    <p role="status" aria-live="polite" className="text-sm">{notice}</p>
  </div>;
}
