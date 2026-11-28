require('dotenv').config();
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes('localhost') ? false : { rejectUnauthorized: false } });
app.set('view engine','ejs');
app.use(express.urlencoded({extended:false}));
app.use(express.static('public'));
app.use(session({
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'development-only-change-this-secret',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 8*60*60*1000 }
}));
app.use(async (req,res,next) => {
  res.locals.user = req.session.user || null;
  res.locals.business = process.env.BUSINESS_NAME || 'Desktop Publishing Center';
  next();
});
function auth(req,res,next){ if(!req.session.user) return res.redirect('/login'); next(); }
function allow(...roles){ return (req,res,next)=>{ if(!req.session.user) return res.redirect('/login'); if(!roles.includes(req.session.user.role)) return res.status(403).send('Access denied'); next(); }; }
const wrap = fn => (req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);

app.get('/login',(req,res)=>res.render('login',{error:null}));
app.post('/login',wrap(async(req,res)=>{
  const {username,password}=req.body;
  const q=await pool.query('SELECT * FROM users WHERE username=$1 AND active=TRUE',[username]);
  if(!q.rows[0] || !bcrypt.compareSync(password,q.rows[0].password_hash)) return res.status(401).render('login',{error:'Invalid username or password'});
  const u=q.rows[0]; req.session.user={id:u.id,username:u.username,full_name:u.full_name,role:u.role};
  await pool.query('INSERT INTO audit_logs(user_id,action) VALUES($1,$2)',[u.id,'Logged in']);
  res.redirect('/');
}));
app.post('/logout',(req,res)=>req.session.destroy(()=>res.redirect('/login')));
app.get('/',auth,wrap(async(req,res)=>{
  const [sales,jobs,expenses,latest]=await Promise.all([
    pool.query("SELECT currency,COALESCE(SUM(total),0) total,COALESCE(SUM(amount_paid),0) paid FROM transactions GROUP BY currency"),
    pool.query('SELECT COUNT(*) count FROM transactions'),
    pool.query('SELECT currency,COALESCE(SUM(amount),0) total FROM expenses GROUP BY currency'),
    pool.query('SELECT t.*,c.name customer FROM transactions t LEFT JOIN customers c ON c.id=t.customer_id ORDER BY t.id DESC LIMIT 8')
  ]);
  res.render('dashboard',{sales:sales.rows,jobs:jobs.rows[0].count,expenses:expenses.rows,latest:latest.rows});
}));
app.get('/customers',auth,wrap(async(req,res)=>res.render('customers',{rows:(await pool.query('SELECT * FROM customers ORDER BY id DESC')).rows})));
app.post('/customers',allow('super_admin','admin','manager','cashier'),wrap(async(req,res)=>{
  await pool.query('INSERT INTO customers(name,phone) VALUES($1,$2)',[req.body.name,req.body.phone||null]); res.redirect('/customers');
}));
app.get('/services',auth,wrap(async(req,res)=>res.render('services',{rows:(await pool.query('SELECT * FROM services ORDER BY name')).rows})));
app.post('/services',allow('super_admin','admin','manager'),wrap(async(req,res)=>{
  await pool.query('INSERT INTO services(name,price_usd,price_lrd) VALUES($1,$2,$3) ON CONFLICT(name) DO UPDATE SET price_usd=EXCLUDED.price_usd,price_lrd=EXCLUDED.price_lrd,active=TRUE',[req.body.name,req.body.price_usd,req.body.price_lrd]); res.redirect('/services');
}));
app.get('/transactions/new',auth,wrap(async(req,res)=>{
  const [customers,services]=await Promise.all([pool.query('SELECT * FROM customers ORDER BY name'),pool.query('SELECT * FROM services WHERE active=TRUE ORDER BY name')]);
  res.render('new-transaction',{customers:customers.rows,services:services.rows});
}));
app.post('/transactions',allow('super_admin','admin','manager','cashier','operator'),wrap(async(req,res)=>{
  const {customer_id,service_id,description,quantity,currency,unit_price,amount_paid}=req.body;
  const total=Number(quantity)*Number(unit_price);
  const receipt='DPS-'+Date.now()+'-'+Math.floor(Math.random()*900+100);
  const r=await pool.query(`INSERT INTO transactions(receipt_no,customer_id,service_id,description,quantity,currency,unit_price,total,amount_paid,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [receipt,customer_id||null,service_id||null,description||null,quantity,currency,unit_price,total,amount_paid||0,req.session.user.id]);
  await pool.query('INSERT INTO audit_logs(user_id,action) VALUES($1,$2)',[req.session.user.id,'Created transaction '+receipt]);
  res.redirect('/receipt/'+r.rows[0].id);
}));
app.get('/receipt/:id',auth,wrap(async(req,res)=>{
  const r=await pool.query(`SELECT t.*,c.name customer,s.name service,u.full_name staff FROM transactions t LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN services s ON s.id=t.service_id LEFT JOIN users u ON u.id=t.created_by WHERE t.id=$1`,[req.params.id]);
  if(!r.rows[0]) return res.status(404).send('Receipt not found');
  res.render('receipt',{r:r.rows[0]});
}));
app.get('/expenses',allow('super_admin','admin','manager'),wrap(async(req,res)=>res.render('expenses',{rows:(await pool.query('SELECT e.*,u.full_name staff FROM expenses e LEFT JOIN users u ON u.id=e.created_by ORDER BY e.id DESC')).rows})));
app.post('/expenses',allow('super_admin','admin','manager'),wrap(async(req,res)=>{
  await pool.query('INSERT INTO expenses(description,amount,currency,created_by) VALUES($1,$2,$3,$4)',[req.body.description,req.body.amount,req.body.currency,req.session.user.id]); res.redirect('/expenses');
}));
app.get('/reports',allow('super_admin','admin','manager'),wrap(async(req,res)=>{
  const r=await pool.query('SELECT currency,COUNT(*) jobs,SUM(total) sales,SUM(amount_paid) collected FROM transactions GROUP BY currency');
  res.render('reports',{rows:r.rows});
}));
app.get('/export/transactions.csv',allow('super_admin','admin','manager'),wrap(async(req,res)=>{
  const r=await pool.query('SELECT receipt_no,created_at,currency,total,amount_paid,description FROM transactions ORDER BY id DESC');
  const esc=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  res.type('text/csv').attachment('transactions.csv').send(['Receipt,Date,Currency,Total,Paid,Description',...r.rows.map(x=>[x.receipt_no,x.created_at.toISOString(),x.currency,x.total,x.amount_paid,x.description].map(esc).join(','))].join('\n'));
}));
app.get('/users',allow('super_admin','admin'),wrap(async(req,res)=>res.render('users',{rows:(await pool.query('SELECT id,username,full_name,role,active,created_at FROM users ORDER BY id')).rows})));
app.post('/users',allow('super_admin','admin'),wrap(async(req,res)=>{
  const hash=bcrypt.hashSync(req.body.password,12);
  await pool.query('INSERT INTO users(username,full_name,password_hash,role) VALUES($1,$2,$3,$4)',[req.body.username,req.body.full_name,hash,req.body.role]);
  res.redirect('/users');
}));
app.use((err,req,res,next)=>{ console.error(err); res.status(500).send('Something went wrong. Check the server logs.'); });
const port=process.env.PORT||3000;
app.listen(port,()=>console.log('Desktop Publishing System running on '+port));
