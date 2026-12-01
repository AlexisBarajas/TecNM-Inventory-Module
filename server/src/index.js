import express from 'express';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { spawn } from 'node:child_process';

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 12, application_name: 'inventario-api' });
const app = express();
app.use(express.json({ limit: '1mb' }));
const secret = process.env.JWT_SECRET || 'dev-only-change-me';
const accounts = [
  { email: process.env.ADMIN_EMAIL || 'admin@inventario.local', password: process.env.ADMIN_PASSWORD || 'Admin123!', name: 'Administración', role: 'ADMINISTRADOR' },
  { email: process.env.AUXILIARY_EMAIL || 'auxiliar@inventario.local', password: process.env.AUXILIARY_PASSWORD || 'Auxiliar123!', name: 'Auxiliar de almacén', role: 'AUXILIAR' }
];
for (const a of accounts) a.hash = await bcrypt.hash(a.password, 10);
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const auth = (req,res,next) => {
  try { req.user = jwt.verify((req.headers.authorization || req.query.token || '').replace(/^Bearer\s+/i,''), secret); next(); }
  catch { res.status(401).json({ error: 'Inicia sesión para continuar.' }); }
};
const admin = (req,res,next) => req.user?.role === 'ADMINISTRADOR' ? next() : res.status(403).json({error:'Esta sección requiere permisos de administrador.'});
const ident = s => '"' + s.replaceAll('"','""') + '"';
const schema = z.object({ body: z.record(z.unknown()).default({}) });
const whitelist = async () => {
  const r = await pool.query(`SELECT table_schema, table_name FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema','app') AND table_name <> 'log_sistema' ORDER BY 1,2`);
  return r.rows;
};
const findTable = async (name) => {
  const tables = await whitelist();
  const t = tables.find(x => `${x.table_schema}.${x.table_name}`===name || x.table_name===name);
  if (!t) throw Object.assign(new Error('Tabla no disponible.'),{status:404});
  return t;
};
const columnsFor = async t => (await pool.query('SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[t.table_schema,t.table_name])).rows;
const log = (user,action,table,id,prev,next) => pool.query('INSERT INTO public.log_sistema(usuario,accion,tabla,registro_id,datos_anteriores,datos_nuevos) VALUES($1,$2,$3,$4,$5,$6)',[user,action,table,String(id??''),prev?JSON.stringify(prev):null,next?JSON.stringify(next):null]);
const clients = new Set();
const publish = payload => { for (const c of clients) c.write(`event: change\ndata: ${JSON.stringify(payload)}\n\n`); };
app.get('/api/health', asyncRoute(async(_req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',database:'connected'});}));
app.post('/api/auth/login', asyncRoute(async(req,res)=>{
  const input=z.object({email:z.string().email(),password:z.string().min(1)}).safeParse(req.body);
  if(!input.success) return res.status(400).json({error:'Correo o contraseña inválidos.'});
  const a=accounts.find(x=>x.email.toLowerCase()===input.data.email.toLowerCase());
  if(!a || !(await bcrypt.compare(input.data.password,a.hash))) return res.status(401).json({error:'Credenciales incorrectas.'});
  const user={email:a.email,name:a.name,role:a.role}; res.json({token:jwt.sign(user,secret,{expiresIn:'8h'}),user});
}));
app.get('/api/events',auth,(req,res)=>{
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write('event: ready\ndata: {}\n\n');
  clients.add(res);const timer=setInterval(()=>res.write(': ping\n\n'),20000);req.on('close',()=>{clearInterval(timer);clients.delete(res);});
});
app.use('/api',auth);
app.get('/api/tables',asyncRoute(async(_req,res)=>res.json(await whitelist())));
app.get('/api/inventory',asyncRoute(async(req,res)=>{
  const table=await findTable(String(req.query.table||'')); const cols=await columnsFor(table);
  const page=Math.max(1,Number(req.query.page)||1), limit=Math.min(100,Math.max(1,Number(req.query.limit)||50));
  const searchable=cols.filter(c=>['character varying','text','character','integer','bigint','numeric'].includes(c.data_type));
  const q=String(req.query.q||'').slice(0,120); const vals=[];let where='';
  if(q&&searchable.length){vals.push(`%${q}%`);where=' WHERE '+searchable.map(c=>`CAST(${ident(c.column_name)} AS text) ILIKE $1`).join(' OR ');}
  const count=await pool.query(`SELECT count(*)::int n FROM ${ident(table.table_schema)}.${ident(table.table_name)}${where}`,vals);
  const rows=await pool.query(`SELECT * FROM ${ident(table.table_schema)}.${ident(table.table_name)}${where} LIMIT ${limit} OFFSET ${(page-1)*limit}`,vals);
  await log(req.user.email,'SELECT',table.table_name,null,null,{consulta:q||null,pagina:page,filas:rows.rowCount});
  res.json({table:`${table.table_schema}.${table.table_name}`,columns:cols,rows:rows.rows,total:count.rows[0].n,page,limit});
}));
app.post('/api/inventory/:table',asyncRoute(async(req,res)=>{
  const parsed=schema.safeParse({body:req.body});if(!parsed.success)return res.status(400).json({error:'Datos inválidos.'});
  const table=await findTable(req.params.table), cols=await columnsFor(table), allowed=new Set(cols.map(c=>c.column_name));
  const entries=Object.entries(parsed.data.body).filter(([k])=>allowed.has(k));if(!entries.length)return res.status(400).json({error:'No hay campos válidos para guardar.'});
  const sql=`INSERT INTO ${ident(table.table_schema)}.${ident(table.table_name)} (${entries.map(([k])=>ident(k)).join(',')}) VALUES (${entries.map((_,i)=>`$${i+1}`).join(',')}) RETURNING *`;
  try{const out=await pool.query(sql,entries.map(([,v])=>v));await log(req.user.email,'INSERT',table.table_name,out.rows[0]?.id,null,out.rows[0]);publish({accion:'INSERT',tabla:table.table_name,id:out.rows[0]?.id});res.status(201).json(out.rows[0]);}
  catch(e){if(String(e.code||'').startsWith('22')||String(e.code||'').startsWith('23'))return res.status(400).json({error:'Los datos no cumplen las reglas de la base de datos.',detail:e.message});throw e;}
}));
app.patch('/api/inventory/:table/:id',asyncRoute(async(req,res)=>{
  const table=await findTable(req.params.table),cols=await columnsFor(table), keys=Object.keys(req.body||{}).filter(k=>cols.some(c=>c.column_name===k));
  const key=cols.find(c=>c.column_name==='id')?.column_name||cols.find(c=>c.column_name.startsWith('id_'))?.column_name;
  if(!key||!keys.length)return res.status(400).json({error:'La tabla no tiene llave compatible o no hay campos válidos.'});
  const prev=await pool.query(`SELECT * FROM ${ident(table.table_schema)}.${ident(table.table_name)} WHERE ${ident(key)}=$1`,[req.params.id]);if(!prev.rowCount)return res.status(404).json({error:'Registro no encontrado.'});
  const values=keys.map(k=>req.body[k]);const out=await pool.query(`UPDATE ${ident(table.table_schema)}.${ident(table.table_name)} SET ${keys.map((k,i)=>`${ident(k)}=$${i+1}`).join(',')} WHERE ${ident(key)}=$${keys.length+1} RETURNING *`,[...values,req.params.id]);await log(req.user.email,'UPDATE',table.table_name,req.params.id,prev.rows[0],out.rows[0]);publish({accion:'UPDATE',tabla:table.table_name,id:req.params.id});res.json(out.rows[0]);
}));
app.delete('/api/inventory/:table/:id',asyncRoute(async(req,res)=>{
  const table=await findTable(req.params.table),cols=await columnsFor(table),key=cols.find(c=>c.column_name==='id')?.column_name||cols.find(c=>c.column_name.startsWith('id_'))?.column_name;
  if(!key)return res.status(400).json({error:'No se encontró llave primaria compatible.'});
  const out=await pool.query(`DELETE FROM ${ident(table.table_schema)}.${ident(table.table_name)} WHERE ${ident(key)}=$1 RETURNING *`,[req.params.id]);if(!out.rowCount)return res.status(404).json({error:'Registro no encontrado.'});await log(req.user.email,'DELETE',table.table_name,req.params.id,out.rows[0],null);publish({accion:'DELETE',tabla:table.table_name,id:req.params.id});res.json({deleted:true});
}));
app.get('/api/admin/audit',admin,asyncRoute(async(req,res)=>{
  const q=String(req.query.q||'').slice(0,100),after=String(req.query.after_id||'0'),limit=Math.min(100,Math.max(1,Number(req.query.limit)||50));
  if(!/^\d+$/.test(after))return res.status(400).json({error:'El cursor de bitácora no es válido.'});
  const r=await pool.query(`SELECT id,fecha,usuario,accion,tabla,registro_id,datos_anteriores,datos_nuevos FROM public.log_sistema WHERE ($1='' OR usuario ILIKE '%'||$1||'%' OR tabla ILIKE '%'||$1||'%' OR accion ILIKE '%'||$1||'%') AND id>$2::bigint ORDER BY id DESC LIMIT $3`,[q,after,limit]);res.json(r.rows);
}));
app.get('/api/admin/monitor',admin,asyncRoute(async(req,res)=>{
  const target=String(req.query.table||'');const r=await pool.query(`SELECT schemaname,relname AS tabla,pg_size_pretty(pg_relation_size(relid)) AS datos,pg_size_pretty(pg_total_relation_size(relid)) AS total,pg_total_relation_size(relid)::bigint AS bytes,n_live_tup::bigint AS registros,pg_size_pretty(pg_indexes_size(relid)) AS indices FROM pg_stat_user_tables WHERE ($1='' OR schemaname||'.'||relname=$1 OR relname=$1) ORDER BY pg_total_relation_size(relid) DESC`,[target]);
  const db=await pool.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS total,pg_database_size(current_database())::bigint AS bytes`);res.json({database:db.rows[0],tables:r.rows});
}));
app.get('/api/admin/tables',admin,asyncRoute(async(_req,res)=>res.json(await whitelist())));
app.get('/api/admin/indexes',admin,asyncRoute(async(_req,res)=>{const r=await pool.query(`SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY tablename,indexname`);res.json(r.rows);}));
app.post('/api/admin/indexes',admin,asyncRoute(async(req,res)=>{
 const p=z.object({table:z.string().min(1),column:z.string().min(1)}).safeParse(req.body);if(!p.success)return res.status(400).json({error:'Indica tabla y columna.'});
 const t=await findTable(p.data.table),cols=await columnsFor(t);if(!cols.some(c=>c.column_name===p.data.column))return res.status(400).json({error:'La columna no pertenece a la tabla.'});
 const name=`idx_${t.table_name}_${p.data.column}`.replace(/[^a-zA-Z0-9_]/g,'_').slice(0,60);await pool.query(`CREATE INDEX IF NOT EXISTS ${ident(name)} ON ${ident(t.table_schema)}.${ident(t.table_name)} USING btree (${ident(p.data.column)})`);res.status(201).json({created:name});
}));
app.get('/api/admin/backup',admin,asyncRoute(async(_req,res)=>{
 res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Disposition',`attachment; filename="inventario-${new Date().toISOString().slice(0,10)}.dump"`);
 const args=['-Fc','-d',process.env.DATABASE_URL];const child=spawn('pg_dump',args);child.stdout.pipe(res);child.stderr.on('data',()=>{});child.on('error',e=>{if(!res.headersSent)res.status(500).json({error:'No se pudo iniciar pg_dump.',detail:e.message});});child.on('close',code=>{if(code!==0&&!res.writableEnded)res.end();});
}));
app.use((err,_req,res,_next)=>{console.error(err);if(String(err.code||'').startsWith('22')||String(err.code||'').startsWith('23'))return res.status(400).json({error:'Los datos no cumplen las reglas de la base de datos.',detail:err.message});res.status(err.status||500).json({error:err.status?err.message:'Ocurrió un error al procesar la solicitud.'});});
const listener=await pool.connect();listener.release();
const notify=await pool.connect();await notify.query('LISTEN inventario_cambios');notify.on('notification',msg=>publish(JSON.parse(msg.payload||'{}')));
app.listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('API de inventario disponible'));
