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
  const r = await pool.query(`SELECT table_schema, table_name FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema','app') AND table_name NOT IN ('log_sistema','solicitudes_cambio') ORDER BY 1,2`);
  return r.rows;
};
const findTable = async (name) => {
  const tables = await whitelist();
  const t = tables.find(x => `${x.table_schema}.${x.table_name}`===name || x.table_name===name);
  if (!t) throw Object.assign(new Error('Tabla no disponible.'),{status:404});
  return t;
};
const columnsFor = async t => (await pool.query('SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[t.table_schema,t.table_name])).rows;
const keyFor = cols => cols.find(c=>c.column_name==='id')?.column_name||cols.find(c=>c.column_name.startsWith('id_'))?.column_name;
const ensureApprovalTable = async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS public.solicitudes_cambio (
    id bigserial PRIMARY KEY,
    solicitado_por text NOT NULL,
    operacion text NOT NULL CHECK (operacion IN ('INSERT','UPDATE','DELETE')),
    tabla text NOT NULL,
    registro_id text,
    datos_anteriores jsonb,
    datos_solicitados jsonb,
    estado text NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','APROBADO','RECHAZADO')),
    solicitado_en timestamptz NOT NULL DEFAULT now(),
    resuelto_por text,
    resuelto_en timestamptz,
    motivo_rechazo text
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_solicitudes_estado_fecha ON public.solicitudes_cambio (estado, solicitado_en DESC)');
  await pool.query('REVOKE ALL ON TABLE public.solicitudes_cambio FROM "AUXILIAR"');
  await pool.query('REVOKE ALL ON SEQUENCE public.solicitudes_cambio_id_seq FROM "AUXILIAR"');
  const schemas=await pool.query(`SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('pg_catalog','information_schema','app') AND schema_name NOT LIKE 'pg_toast%'`);
  for(const {schema_name} of schemas.rows){
    await pool.query(`REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${ident(schema_name)} FROM "AUXILIAR"`);
    await pool.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${ident(schema_name)} TO "AUXILIAR"`);
    await pool.query(`REVOKE USAGE, UPDATE ON ALL SEQUENCES IN SCHEMA ${ident(schema_name)} FROM "AUXILIAR"`);
  }
  await pool.query(`ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public REVOKE INSERT, UPDATE, DELETE ON TABLES FROM "AUXILIAR"`);
  await pool.query(`ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public GRANT SELECT ON TABLES TO "AUXILIAR"`);
  await pool.query(`ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public REVOKE USAGE, UPDATE ON SEQUENCES FROM "AUXILIAR"`);
};
const enqueueChange = async ({user, operation, table, id=null, before=null, requested=null}) => {
  const out=await pool.query(`INSERT INTO public.solicitudes_cambio(solicitado_por,operacion,tabla,registro_id,datos_anteriores,datos_solicitados)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[user,operation,table,String(id??''),before?JSON.stringify(before):null,requested?JSON.stringify(requested):null]);
  publish({tipo:'solicitud-creada',id:out.rows[0].id});
  return out.rows[0].id;
};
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
  const q=String(req.query.q||'').slice(0,120),rawFilters=String(req.query.filters||'[]');let filters;
  try{filters=z.array(z.object({column:z.string().min(1),operator:z.enum(['equals','contains','starts']),value:z.string().max(200)})).max(5).parse(JSON.parse(rawFilters));}
  catch{return res.status(400).json({error:'Los filtros de búsqueda no son válidos.'});}
  const vals=[],conditions=[];
  if(q&&searchable.length){vals.push(`%${q}%`);const p=`$${vals.length}`;conditions.push(`(${searchable.map(c=>`CAST(${ident(c.column_name)} AS text) ILIKE ${p}`).join(' OR ')})`);}
  for(const filter of filters){
    if(!filter.value.trim())continue;
    const column=cols.find(c=>c.column_name===filter.column);if(!column)return res.status(400).json({error:'Una columna de filtro no pertenece a esta tabla.'});
    vals.push(filter.operator==='contains'?`%${filter.value}%`:filter.operator==='starts'?`${filter.value}%`:filter.value);const p=`$${vals.length}`;
    conditions.push(filter.operator==='equals'?`${ident(column.column_name)} = ${p}`:`CAST(${ident(column.column_name)} AS text) ILIKE ${p}`);
  }
  const where=conditions.length?` WHERE ${conditions.join(' AND ')}`:'';
  const count=await pool.query(`SELECT count(*)::int n FROM ${ident(table.table_schema)}.${ident(table.table_name)}${where}`,vals);
  const rows=await pool.query(`SELECT * FROM ${ident(table.table_schema)}.${ident(table.table_name)}${where} LIMIT ${limit} OFFSET ${(page-1)*limit}`,vals);
  await log(req.user.email,'SELECT',table.table_name,null,null,{consulta:q||null,pagina:page,filas:rows.rowCount});
  res.json({table:`${table.table_schema}.${table.table_name}`,columns:cols,rows:rows.rows,total:count.rows[0].n,page,limit});
}));
app.post('/api/inventory/:table',asyncRoute(async(req,res)=>{
  const parsed=schema.safeParse({body:req.body});if(!parsed.success)return res.status(400).json({error:'Datos inválidos.'});
  const table=await findTable(req.params.table), cols=await columnsFor(table), allowed=new Set(cols.map(c=>c.column_name));
  const entries=Object.entries(parsed.data.body).filter(([k])=>allowed.has(k));if(!entries.length)return res.status(400).json({error:'No hay campos válidos para guardar.'});
  if(req.user.role==='AUXILIAR'){
    if(entries.length!==Object.keys(parsed.data.body).length)return res.status(400).json({error:'La solicitud contiene campos que no pertenecen a esta tabla.'});
    const id=await enqueueChange({user:req.user.email,operation:'INSERT',table:`${table.table_schema}.${table.table_name}`,requested:Object.fromEntries(entries)});
    return res.status(202).json({pending:true,requestId:id,message:'Alta enviada al administrador para aprobación.'});
  }
  const sql=`INSERT INTO ${ident(table.table_schema)}.${ident(table.table_name)} (${entries.map(([k])=>ident(k)).join(',')}) VALUES (${entries.map((_,i)=>`$${i+1}`).join(',')}) RETURNING *`;
  try{const out=await pool.query(sql,entries.map(([,v])=>v));await log(req.user.email,'INSERT',table.table_name,out.rows[0]?.id,null,out.rows[0]);publish({accion:'INSERT',tabla:table.table_name,id:out.rows[0]?.id});res.status(201).json(out.rows[0]);}
  catch(e){if(String(e.code||'').startsWith('22')||String(e.code||'').startsWith('23'))return res.status(400).json({error:'Los datos no cumplen las reglas de la base de datos.',detail:e.message});throw e;}
}));
app.patch('/api/inventory/:table/:id',asyncRoute(async(req,res)=>{
  const table=await findTable(req.params.table),cols=await columnsFor(table), keys=Object.keys(req.body||{}).filter(k=>cols.some(c=>c.column_name===k));
  const key=keyFor(cols);
  if(!key||!keys.length)return res.status(400).json({error:'La tabla no tiene llave compatible o no hay campos válidos.'});
  const prev=await pool.query(`SELECT * FROM ${ident(table.table_schema)}.${ident(table.table_name)} WHERE ${ident(key)}=$1`,[req.params.id]);if(!prev.rowCount)return res.status(404).json({error:'Registro no encontrado.'});
  if(req.user.role==='AUXILIAR'){
    if(keys.length!==Object.keys(req.body||{}).length||keys.includes(key))return res.status(400).json({error:'La solicitud contiene campos inválidos o intenta cambiar la llave del registro.'});
    const snapshot=await pool.query(`SELECT to_jsonb(r) AS registro FROM ${ident(table.table_schema)}.${ident(table.table_name)} AS r WHERE ${ident(key)}=$1`,[req.params.id]);
    const id=await enqueueChange({user:req.user.email,operation:'UPDATE',table:`${table.table_schema}.${table.table_name}`,id:req.params.id,before:snapshot.rows[0].registro,requested:Object.fromEntries(keys.map(k=>[k,req.body[k]]))});
    return res.status(202).json({pending:true,requestId:id,message:'Modificación enviada al administrador para aprobación.'});
  }
  const values=keys.map(k=>req.body[k]);const out=await pool.query(`UPDATE ${ident(table.table_schema)}.${ident(table.table_name)} SET ${keys.map((k,i)=>`${ident(k)}=$${i+1}`).join(',')} WHERE ${ident(key)}=$${keys.length+1} RETURNING *`,[...values,req.params.id]);await log(req.user.email,'UPDATE',table.table_name,req.params.id,prev.rows[0],out.rows[0]);publish({accion:'UPDATE',tabla:table.table_name,id:req.params.id});res.json(out.rows[0]);
}));
app.delete('/api/inventory/:table/:id',asyncRoute(async(req,res)=>{
  const table=await findTable(req.params.table),cols=await columnsFor(table),key=keyFor(cols);
  if(!key)return res.status(400).json({error:'No se encontró llave primaria compatible.'});
  if(req.user.role==='AUXILIAR'){
    const current=await pool.query(`SELECT to_jsonb(r) AS registro FROM ${ident(table.table_schema)}.${ident(table.table_name)} AS r WHERE ${ident(key)}=$1`,[req.params.id]);if(!current.rowCount)return res.status(404).json({error:'Registro no encontrado.'});
    const id=await enqueueChange({user:req.user.email,operation:'DELETE',table:`${table.table_schema}.${table.table_name}`,id:req.params.id,before:current.rows[0].registro});
    return res.status(202).json({pending:true,requestId:id,message:'Baja enviada al administrador para aprobación.'});
  }
  const out=await pool.query(`DELETE FROM ${ident(table.table_schema)}.${ident(table.table_name)} WHERE ${ident(key)}=$1 RETURNING *`,[req.params.id]);if(!out.rowCount)return res.status(404).json({error:'Registro no encontrado.'});await log(req.user.email,'DELETE',table.table_name,req.params.id,out.rows[0],null);publish({accion:'DELETE',tabla:table.table_name,id:req.params.id});res.json({deleted:true});
}));
app.get('/api/admin/audit',admin,asyncRoute(async(req,res)=>{
  const q=String(req.query.q||'').slice(0,100),action=String(req.query.action||'').toUpperCase(),after=String(req.query.after_id||'0'),limit=Math.min(100,Math.max(1,Number(req.query.limit)||50));
  if(!/^\d+$/.test(after))return res.status(400).json({error:'El cursor de bitácora no es válido.'});
  if(action&&!['INSERT','UPDATE','DELETE','SELECT'].includes(action))return res.status(400).json({error:'El tipo de acción no es válido.'});
  const r=await pool.query(`SELECT id,fecha,usuario,accion,tabla,registro_id,datos_anteriores,datos_nuevos FROM public.log_sistema WHERE ($1='' OR usuario ILIKE '%'||$1||'%' OR tabla ILIKE '%'||$1||'%' OR accion ILIKE '%'||$1||'%') AND ($2='' OR accion=$2) AND id>$3::bigint ORDER BY id DESC LIMIT $4`,[q,action,after,limit]);res.json(r.rows);
}));
app.get('/api/admin/changes',admin,asyncRoute(async(_req,res)=>{
  const [items,total]=await Promise.all([
    pool.query(`SELECT * FROM public.solicitudes_cambio WHERE estado='PENDIENTE' ORDER BY solicitado_en DESC LIMIT 100`),
    pool.query(`SELECT count(*)::int AS total FROM public.solicitudes_cambio WHERE estado='PENDIENTE'`)
  ]);
  res.json({requests:items.rows,total:total.rows[0].total});
}));
app.post('/api/admin/changes/:id/approve',admin,asyncRoute(async(req,res)=>{
  const client=await pool.connect();let committed=false,item,after=null,id=null;
  try{
    await client.query('BEGIN');
    const selected=await client.query(`SELECT * FROM public.solicitudes_cambio WHERE id=$1 FOR UPDATE`,[req.params.id]);
    if(!selected.rowCount)throw Object.assign(new Error('La solicitud no existe.'),{status:404});
    item=selected.rows[0];if(item.estado!=='PENDIENTE')throw Object.assign(new Error('La solicitud ya fue resuelta.'),{status:409});
    const table=await findTable(item.tabla),cols=await columnsFor(table),valid=new Set(cols.map(c=>c.column_name)),key=keyFor(cols);
    if(item.operacion==='INSERT'){
      const entries=Object.entries(item.datos_solicitados||{});if(entries.some(([k])=>!valid.has(k)))throw Object.assign(new Error('La solicitud contiene columnas inválidas.'),{status:400});
      const sql=entries.length?`INSERT INTO ${ident(table.table_schema)}.${ident(table.table_name)} (${entries.map(([k])=>ident(k)).join(',')}) VALUES (${entries.map((_,i)=>`$${i+1}`).join(',')}) RETURNING *`:`INSERT INTO ${ident(table.table_schema)}.${ident(table.table_name)} DEFAULT VALUES RETURNING *`;
      const inserted=await client.query(sql,entries.map(([,v])=>v));after=inserted.rows[0];id=key?after[key]:null;
    }else{
      if(!key)throw Object.assign(new Error('La tabla no tiene una llave compatible.'),{status:400});
      const current=await client.query(`SELECT to_jsonb(r) AS registro FROM ${ident(table.table_schema)}.${ident(table.table_name)} AS r WHERE ${ident(key)}=$1 FOR UPDATE`,[item.registro_id]);
      if(!current.rowCount)throw Object.assign(new Error('El registro original ya no existe.'),{status:409});
      const stale=await client.query('SELECT $1::jsonb IS DISTINCT FROM $2::jsonb AS changed',[JSON.stringify(current.rows[0].registro),JSON.stringify(item.datos_anteriores)]);
      if(stale.rows[0].changed)throw Object.assign(new Error('El registro cambió desde que se solicitó. Revisa la fila actual y rechaza esta solicitud obsoleta.'),{status:409});
      if(item.operacion==='DELETE'){
        const deleted=await client.query(`DELETE FROM ${ident(table.table_schema)}.${ident(table.table_name)} WHERE ${ident(key)}=$1 RETURNING *`,[item.registro_id]);after=null;id=deleted.rows[0]?.[key];
      }else{
        const entries=Object.entries(item.datos_solicitados||{}).filter(([k])=>valid.has(k)&&k!==key);if(!entries.length)throw Object.assign(new Error('La solicitud no contiene campos editables.'),{status:400});
        const updated=await client.query(`UPDATE ${ident(table.table_schema)}.${ident(table.table_name)} SET ${entries.map(([k],i)=>`${ident(k)}=$${i+1}`).join(',')} WHERE ${ident(key)}=$${entries.length+1} RETURNING *`,[...entries.map(([,v])=>v),item.registro_id]);after=updated.rows[0];id=after[key];
      }
    }
    await client.query(`UPDATE public.solicitudes_cambio SET estado='APROBADO',resuelto_por=$2,resuelto_en=now() WHERE id=$1`,[item.id,req.user.email]);
    await client.query('COMMIT');committed=true;
  }catch(e){if(!committed)await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  await log(item.solicitado_por,item.operacion,item.tabla,id,item.datos_anteriores,after);
  publish({tipo:'solicitud-resuelta',id:item.id,operacion:item.operacion,tabla:item.tabla});
  res.json({approved:true,id:item.id});
}));
app.post('/api/admin/changes/:id/reject',admin,asyncRoute(async(req,res)=>{
  const reason=z.object({reason:z.string().max(500).optional()}).safeParse(req.body||{});if(!reason.success)return res.status(400).json({error:'El motivo no puede superar 500 caracteres.'});
  const out=await pool.query(`UPDATE public.solicitudes_cambio SET estado='RECHAZADO',resuelto_por=$2,resuelto_en=now(),motivo_rechazo=$3 WHERE id=$1 AND estado='PENDIENTE' RETURNING id`,[req.params.id,req.user.email,reason.data.reason||null]);
  if(!out.rowCount)return res.status(404).json({error:'Solicitud no encontrada o ya resuelta.'});
  publish({tipo:'solicitud-resuelta',id:out.rows[0].id});res.json({rejected:true,id:out.rows[0].id});
}));
app.get('/api/admin/monitor',admin,asyncRoute(async(req,res)=>{
  const target=String(req.query.table||'');const r=await pool.query(`SELECT schemaname,relname AS tabla,pg_size_pretty(pg_relation_size(relid)) AS datos,pg_size_pretty(pg_total_relation_size(relid)) AS total,pg_total_relation_size(relid)::bigint AS bytes,n_live_tup::bigint AS registros,pg_size_pretty(pg_indexes_size(relid)) AS indices FROM pg_stat_user_tables WHERE ($1='' OR schemaname||'.'||relname=$1 OR relname=$1) ORDER BY pg_total_relation_size(relid) DESC`,[target]);
  const db=await pool.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS total,pg_database_size(current_database())::bigint AS bytes`);res.json({database:db.rows[0],tables:r.rows});
}));
app.get('/api/admin/tables',admin,asyncRoute(async(_req,res)=>res.json(await whitelist())));
app.get('/api/admin/indexes',admin,asyncRoute(async(_req,res)=>{
  const r=await pool.query(`SELECT n.nspname AS schemaname,t.relname AS tablename,x.relname AS indexname,am.amname AS access_method,
    ARRAY(SELECT pg_get_indexdef(i.indexrelid,k,true) FROM generate_series(1,i.indnkeyatts) AS k) AS columns,
    i.indisunique AS is_unique,i.indisprimary AS is_primary,i.indisvalid AS is_valid,i.indisready AS is_ready,
    COALESCE(s.idx_scan,0)::bigint AS scans,COALESCE(s.idx_tup_read,0)::bigint AS tuples_read,
    COALESCE(s.idx_tup_fetch,0)::bigint AS tuples_fetched,pg_size_pretty(pg_relation_size(x.oid)) AS size,
    pg_relation_size(x.oid)::bigint AS bytes,CASE WHEN x.reltablespace=0 THEN 'Por defecto' ELSE ts.spcname END AS tablespace
    FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_class x ON x.oid=i.indexrelid JOIN pg_am am ON am.oid=x.relam
    LEFT JOIN pg_stat_user_indexes s ON s.indexrelid=i.indexrelid LEFT JOIN pg_tablespace ts ON ts.oid=x.reltablespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
    ORDER BY pg_relation_size(x.oid) DESC,n.nspname,t.relname,x.relname`);
  res.json(r.rows);
}));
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
await ensureApprovalTable();
const listener=await pool.connect();listener.release();
const notify=await pool.connect();await notify.query('LISTEN inventario_cambios');notify.on('notification',msg=>publish(JSON.parse(msg.payload||'{}')));
app.listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('API de inventario disponible'));
