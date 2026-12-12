import {randomBytes,createHash} from 'node:crypto';
import {database,ensureUsersTable,hashPassword,json,clearSessionCookie} from '../server/auth.js';

const digest=value=>createHash('sha256').update(value).digest('hex');
const accepted=()=>json({message:'Se a conta tiver e-mail cadastrado, enviaremos um link válido por 30 minutos. Confira também o spam.'});
const unavailable=()=>json({message:'Recuperação indisponível no momento. Tente novamente mais tarde.'},503);

export async function POST(request){
  const body=await request.json().catch(()=>null);
  if(!body || typeof body!=='object')return json({message:'Dados inválidos.'},400);
  try{
    const sql=database();
    await ensureUsersTable(sql);
    await sql`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS reset_digest TEXT,
      ADD COLUMN IF NOT EXISTS reset_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0`;
    if('token' in body){
      const {token,password}=body;
      const invalid=()=>json({message:'Link inválido ou expirado. Solicite outro link.'},400);
      if(typeof token!=='string'||!/^[\w-]{43}$/.test(token))return invalid();
      if(typeof password!=='string'||password.length<8||password.length>256)return json({message:'Use de 8 a 256 caracteres.'},400);
      const key=digest(token);
      const [account]=await sql`SELECT id FROM app_users WHERE active AND reset_digest=${key}
        AND reset_sent_at > NOW()-INTERVAL '30 minutes'`;
      if(!account)return invalid();
      const [changed]=await sql`UPDATE app_users SET password_hash=${hashPassword(password)},
        reset_digest=NULL,session_version=session_version+1,updated_at=NOW()
        WHERE id=${account.id} AND active AND reset_digest=${key}
        AND reset_sent_at > NOW()-INTERVAL '30 minutes' RETURNING id`;
      return changed?json({ok:true},200,{'set-cookie':clearSessionCookie()}):invalid();
    }
    const login=typeof body.login==='string'?body.login.trim().toLowerCase():'';
    if(!login||login.length>320)return json({message:'Informe o usuário ou e-mail.'},400);
    const {RESEND_API_KEY,RESEND_FROM,SITE_URL,VERCEL_PROJECT_PRODUCTION_URL}=process.env;
    if(!RESEND_API_KEY||!RESEND_FROM||!(SITE_URL||VERCEL_PROJECT_PRODUCTION_URL))return unavailable();
    const base=new URL(SITE_URL||'https://'+VERCEL_PROJECT_PRODUCTION_URL);
    if(base.protocol!=='https:')return unavailable();
    const token=randomBytes(32).toString('base64url');
    const key=digest(token);
    const [account]=await sql`UPDATE app_users SET reset_digest=${key},reset_sent_at=NOW()
      WHERE id=(SELECT id FROM app_users WHERE lower(email)=${login} OR lower(login)=${login}
        ORDER BY (lower(email)=${login}) DESC NULLS LAST LIMIT 1)
      AND active AND email IS NOT NULL AND email<>''
      AND (reset_sent_at IS NULL OR reset_sent_at<NOW()-INTERVAL '2 minutes') RETURNING email`;
    if(account){
      const link=base.origin+'/redefinir.html#'+token;
      try{
        const result=await fetch('https://api.resend.com/emails',{
          method:'POST',signal:AbortSignal.timeout(5000),
          headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({from:RESEND_FROM,to:[account.email],subject:'Redefina sua senha | Fonte do Empreendedor',
            text:'Para criar uma nova senha, acesse o link em até 30 minutos:\n'+link+'\n\nSe não fez esta solicitação, ignore este e-mail.'})
        });
        if(!result.ok)throw new Error('delivery');
      }catch{
        console.error('reset_delivery_failed');
        await sql`UPDATE app_users SET reset_digest=NULL WHERE reset_digest=${key}`;
      }
    }
    return accepted();
  }catch{
    console.error('password_reset_failed');
    return unavailable();
  }
}
