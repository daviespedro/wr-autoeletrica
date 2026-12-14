import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { audit, now } from './db.mjs';
import { verifyCloudPassword } from './supabase.mjs';
import { withTransaction } from './persistence.mjs';
import { check, email, found, id, page, pick, search, str, version } from './validation.mjs';

export const permissionLabels = {
  'company.read': 'Consultar empresa', 'company.write': 'Editar empresa',
  'clients.read': 'Consultar clientes', 'clients.write': 'Editar clientes',
  'suppliers.read': 'Consultar fornecedores', 'suppliers.write': 'Editar fornecedores',
  'parts.read': 'Consultar peças', 'parts.write': 'Editar peças',
  'services.read': 'Consultar serviços', 'services.write': 'Editar serviços',
  'fiscal.read': 'Consultar notas e documentos', 'fiscal.write': 'Editar notas e documentos',
  'cash.read': 'Consultar caixa', 'cash.write': 'Movimentar caixa',
  'users.read': 'Consultar usuários', 'users.write': 'Administrar usuários',
  'communication.write': 'Registrar abertura do WhatsApp'
};
export const ownerPermissions = Object.keys(permissionLabels).filter(permission => !permission.startsWith('fiscal.'));
export const fiscalPermissions = ['fiscal.read', 'fiscal.write', 'communication.write'];
export const developerGrant = authId => 'internal.developer:' + authId;
export const canManageOffice = user => Boolean(user?.owner || user?.developer);
function accountAccess(authId, storedPermissions) {
  const configured = JSON.parse(storedPermissions);
  const developer = Boolean(authId && configured.includes(developerGrant(authId)));
  const labels = Object.keys(permissionLabels);
  return { developer, permissions: developer ? labels : configured.filter(permission => labels.includes(permission)) };
}
const sessionTime = 8 * 60 * 60 * 1000;
const rememberedSessionTime = 30 * 24 * 60 * 60 * 1000;
const inviteTime = 24 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const tokenPattern = /^[a-f0-9]{64}$/;
const dummy = scryptSync('dummy', '00000000000000000000000000000000', 64);

export const has = (user, permission) => user?.permissions.includes(permission);
export function allow(user, permission) {
  check(user, 'Entre na sua conta para continuar.', undefined, 401);
  check(!permission || has(user, permission), 'Acesso negado.', undefined, 403);
}
export function verifyPassword(value, password) {
  const [salt, key] = password?.split(':') ?? [];
  return timingSafeEqual(scryptSync(value, salt ?? '00000000000000000000000000000000', 64), key ? Buffer.from(key, 'hex') : dummy)
    && Boolean(key);
}
function passwordHash(password) {
  check(typeof password === 'string' && password.length >= 12 && password.length <= 128 && password.trim().length > 0,
    'Crie uma senha com 12 a 128 caracteres.', 'password');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function passwordInput(value) {
  check(typeof value === 'string' && value.length <= 128, 'Informe a senha.', 'password');
  return value;
}

async function limit(db, scope, maximum = 8) {
  const time = Date.now();
  (await db.prepare('DELETE FROM attempts WHERE expires <= ?').run(time));
  (await db.prepare(`INSERT INTO attempts VALUES (?, 1, ?) ON CONFLICT(scope) DO UPDATE SET count=attempts.count+1`).run(scope, time + 900_000));
  const { count } = (await db.prepare('SELECT count FROM attempts WHERE scope=?').get(scope));
  check(count <= maximum, 'Muitas tentativas. Aguarde 15 minutos.', undefined, 429);
}
const clearLimit = async (db, scope) => (await db.prepare('DELETE FROM attempts WHERE scope=?').run(scope));
export async function currentUser(db, cookie) {
  const raw = cookie?.match(/(?:^|;\s*)wr_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!raw) return null;
  const value = (await db.prepare(`SELECT u.id, u.username, u.name, u.permissions, u.owner, s.token,
    CASE WHEN s.cashUntil>0 AND EXISTS (SELECT 1 FROM cash_password WHERE id=1) THEN s.cashUntil ELSE 0 END AS cashUntil${db.cloud ? ',u.authId' : ''}
    FROM sessions s JOIN users u ON u.id=s.userId WHERE s.token=? AND s.expires>? AND u.active=1`).get(digest(raw), Date.now()));
  if (!value) return null;
  const { authId, permissions, ...profile } = value;
  return { ...profile, ...accountAccess(authId, permissions), cloud: Boolean(db.cloud) };
}
export const publicUser = user => user && ({
  id: user.id, username: user.username, name: user.name, permissions: user.permissions, owner: Boolean(user.owner), developer: user.developer, cloud: Boolean(user.cloud),
  cashUntil: user.cashUntil > Date.now() ? user.cashUntil : 0
});
function cookie(raw, age, secure) {
  return `wr_session=${raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
}
async function startSession(db, userId, secure, remember = false) {
  const raw = token();
  const now = Date.now();
  const duration = remember === true ? rememberedSessionTime : sessionTime;
  (await db.prepare('DELETE FROM sessions WHERE expires<=?').run(now));
  (await db.prepare('INSERT INTO sessions(token,userId,expires) VALUES (?,?,?)').run(digest(raw), userId, now + duration));
  return cookie(raw, duration / 1000, secure);
}
export async function login(db, body, ip, secure) {
  const username = usernameOf(body.username);
  const pass = passwordInput(body.password);
  (await limit(db, 'login-ip:' + ip, 60));
  const account = 'login-user:' + username;
  (await limit(db, account));
  const columns = db.cloud ? 'id,active,email,authId' : 'id,active,password';
  const user = await db.prepare(`SELECT ${columns} FROM users WHERE username=?`).get(username);
  if (db.cloud) {
    check(user?.active && user.email && user.authId, 'Usuário ou senha inválidos.', 'password', 401);
    const client = await verifyCloudPassword(db.cloud, user, pass, 'password', {
      message: 'Usuário ou senha inválidos.', status: 401
    });
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
  } else {
    check(verifyPassword(pass, user?.password) && user?.active, 'Usuário ou senha inválidos.', 'password', 401);
  }
  (await clearLimit(db, account));
  return (await startSession(db, user.id, secure, body.remember));
}
export async function loginSupabase(db, body, ip, secure) {
  check(db.cloud, 'O login online não está configurado.', undefined, 503);
  const accessToken = str(body.accessToken, 'accessToken', { required: true, max: 8192 });
  await limit(db, 'supabase-ip:' + ip, 60);
  const result = await db.cloud.authClient().auth.getUser(accessToken);
  check(!result.error && result.data.user?.id, 'Sessão do Supabase inválida.', undefined, 401);
  const user = await db.prepare('SELECT id,active FROM users WHERE authId=?').get(result.data.user.id);
  check(user?.active, 'Esta conta não foi autorizada para a WR.', undefined, 403);
  return startSession(db, user.id, secure, body.remember);
}
export async function logout(db, user, secure) {
  if (user) (await db.prepare('DELETE FROM sessions WHERE token=?').run(user.token));
  return cookie('', 0, secure);
}
export async function unlock(db, user, body, duration) {
  allow(user, 'cash.read');
  const scope = 'cash:' + user.id;
  (await limit(db, scope));
  const password = passwordInput(body.password);
  return withTransaction(db, async () => {
    const stored = await db.prepare('SELECT hash FROM cash_password WHERE id=1').get();
    check(stored, 'A senha do caixa ainda precisa ser cadastrada.', undefined, 409);
    check(verifyPassword(password, stored.hash), 'Senha do caixa incorreta.', 'password', 403);
    const cashUntil = Date.now() + duration;
    await db.prepare('UPDATE sessions SET cashUntil=? WHERE token=?').run(cashUntil, user.token);
    await audit(db, user.id, 'cash.unlock', user.id);
    await clearLimit(db, scope);
    return { cashUntil };
  });
}
export async function cashPasswordStatus(db, user) {
  allow(user, 'cash.read');
  return { configured: Boolean(await db.prepare('SELECT 1 FROM cash_password WHERE id=1').get()) };
}
export async function setCashPassword(db, user, body) {
  allow(user, 'cash.read');
  allow(user, 'cash.write');
  check(canManageOffice(user), 'Sua conta não tem permissão para alterar a senha do caixa.', undefined, 403);
  const scope = 'cash-password:' + user.id;
  await limit(db, scope);
  const current = passwordInput(body.current);
  check(body.password !== current, 'Escolha uma senha do caixa diferente da senha de acesso.', 'password');
  const hash = passwordHash(body.password);
  const row = await db.prepare(db.cloud ? 'SELECT email,authId FROM users WHERE id=?' : 'SELECT password FROM users WHERE id=?').get(user.id);
  if (db.cloud) {
    const client = await verifyCloudPassword(db.cloud, row, current, 'current');
    await client.auth.signOut({ scope: 'local' });
  } else check(verifyPassword(current, row.password), 'Senha de acesso incorreta.', 'current', 403);
  return withTransaction(db, async () => {
    const stored = await db.prepare('SELECT hash FROM cash_password WHERE id=1').get();
    check(!stored || !verifyPassword(body.password, stored.hash), 'Escolha uma senha diferente da senha atual do caixa.', 'password');
    await db.prepare('INSERT INTO cash_password (id,hash) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash').run(hash);
    await db.prepare('UPDATE sessions SET cashUntil=0 WHERE cashUntil<>0').run();
    await audit(db, user.id, 'cash.password', 1);
    await clearLimit(db, scope);
    return { configured:true };
  });
}
export async function changePassword(db, user, body, secure) {
  allow(user);
  const scope = 'password:' + user.id;
  (await limit(db, scope));
  const row = await db.prepare(db.cloud ? 'SELECT email,authId FROM users WHERE id=?' : 'SELECT password FROM users WHERE id=?').get(user.id);
  const current = passwordInput(body.current);
  check(body.password !== current, 'Escolha uma senha diferente da atual.', 'password');
  const hash = passwordHash(body.password);
  if (db.cloud) {
    const client = await verifyCloudPassword(db.cloud, row, current, 'current');
    const result = await client.auth.updateUser({ password: body.password });
    check(!result.error, 'O Supabase não aceitou a nova senha.', 'password');
    await client.auth.signOut({ scope: 'global' });
  } else check(verifyPassword(current, row.password), 'Senha atual incorreta.', 'current', 403);
  (await clearLimit(db, scope));
  return (await withTransaction(db, async () => {
    (await setPassword(db, user.id, db.cloud ? null : hash));
    (await audit(db, user.id, 'users.password', user.id));
    return (await startSession(db, user.id, secure));
  }));
}
async function setPassword(db, userId, hash) {
  (await db.prepare('UPDATE users SET password=?,version=version+1 WHERE id=?').run(hash, userId));
  (await db.prepare('DELETE FROM invitations WHERE userId=?').run(userId));
  (await db.prepare('DELETE FROM sessions WHERE userId=?').run(userId));
}
export async function acceptInvite(db, body, ip, secure) {
  check(!db.cloud, 'Use a conta de e-mail criada no Supabase.', undefined, 403);
  const raw = body.token;
  check(typeof raw === 'string' && tokenPattern.test(raw), 'Convite inválido ou expirado.', 'token', 401);
  (await limit(db, 'invite:' + ip, 20));
  const lookup = async () => (await db.prepare(`SELECT i.userId FROM invitations i JOIN users u ON u.id=i.userId
    WHERE i.token=? AND i.expires>? AND u.active=1`).get(digest(raw), Date.now()));
  check((await lookup()), 'Convite inválido ou expirado.', 'token', 401);
  const hash = passwordHash(body.password);
  return (await withTransaction(db, async () => {
    const row = (await lookup());
    check(row, 'Convite inválido ou expirado.', 'token', 401);
    (await setPassword(db, row.userId, hash));
    (await audit(db, row.userId, 'users.set-password', row.userId));
    return (await startSession(db, row.userId, secure, body.remember));
  }));
}
export async function invite(db, userId, actor) {
  check(!db.cloud, 'Provisione a conta por e-mail no Supabase.', undefined, 403);
  const user = found((await db.prepare('SELECT active FROM users WHERE id=?').get(userId)));
  check(user.active, 'Reative o usuário antes de gerar o convite.', undefined, 409);
  const raw = token();
  (await db.prepare('DELETE FROM invitations WHERE userId=?').run(userId));
  (await db.prepare('DELETE FROM sessions WHERE userId=?').run(userId));
  (await db.prepare('UPDATE users SET password=NULL,version=version+1 WHERE id=?').run(userId));
  (await db.prepare('INSERT INTO invitations VALUES (?,?,?)').run(digest(raw), userId, Date.now() + inviteTime));
  (await audit(db, actor, 'users.invite', userId));
  return raw;
}
function usernameOf(value) {
  const username = str(value, 'username', { required: true, max: 40 }).toLowerCase();
  check(/^[a-z0-9][a-z0-9._-]{1,39}$/.test(username), 'Use letras sem acentos, números, ponto, hífen ou sublinhado.', 'username');
  return username;
}
function permissionsOf(values) {
  check(Array.isArray(values) && values.length <= Object.keys(permissionLabels).length, 'Selecione permissões válidas.', 'permissions');
  return [...new Set(values.map(value => pick(value, Object.keys(permissionLabels), 'permissions')))].sort();
}
export async function usersList(db, user, query) {
  allow(user, 'users.read');
  const { limit, offset } = page(query);
  const term = search(query);
  const rows = (await db.prepare(`SELECT id,name,username,active,permissions,owner,createdAt,version${db.cloud ? ',authId' : ''} FROM users
    WHERE name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' ORDER BY username LIMIT ? OFFSET ?`).all(term, term, limit + 1, offset));
  return { rows: rows.slice(0, limit).map(({authId,permissions,...row}) => ({ ...row, ...accountAccess(authId, permissions) })), more: rows.length > limit };
}
export async function writeUser(db, user, body, userId) {
  allowUserManagement(user);
  const username = usernameOf(body.username);
  const name = str(body.name, 'name', { required: true, max: 120 });
  const permissions = permissionsOf(body.permissions);
  if (db.cloud && !userId) return createCloudUser(db, user, username, name, permissions, body.email);
  return (await withTransaction(db, async () => {
    if (!userId) {
      const result = (await db.prepare('INSERT INTO users(username,name,permissions,createdAt) VALUES (?,?,?,?)').run(username, name, JSON.stringify(permissions), now()));
      const created = Number(result.lastInsertRowid);
      return { id: created, token: (await invite(db, created, user.id)) };
    }
    const stored = found((await db.prepare('SELECT * FROM users WHERE id=?').get(userId)));
    check(!accountAccess(stored.authId, stored.permissions).developer,
      'O acesso individual de desenvolvedor é protegido. Use Minha senha para alterar a própria senha.', undefined, 403);
    version(stored, body.version);
    const active = pick(body.active, [true, false], 'active');
    check(!stored.owner || (canManageOffice(user) && active && ['users.read', 'users.write'].every(permission => permissions.includes(permission))),
      'A conta gestora deve permanecer ativa e com acesso administrativo.', undefined, 403);
    const changed = username !== stored.username || Number(active) !== stored.active ||
      JSON.stringify(permissions) !== JSON.stringify(JSON.parse(stored.permissions).sort());
    (await db.prepare('UPDATE users SET username=?, name=?, permissions=?, active=?, version=version+1 WHERE id=?')
      .run(username, name, JSON.stringify(permissions), Number(active), userId));
    if (changed) {
      (await db.prepare('DELETE FROM invitations WHERE userId=?').run(userId));
      (await db.prepare('DELETE FROM sessions WHERE userId=?').run(userId));
    }
    (await audit(db, user.id, 'users.update', userId));
    return { id: userId };
  }));
}
function allowUserManagement(user) {
  allow(user, 'users.write');
  check(canManageOffice(user), 'Sua conta não tem permissão para gerenciar usuários.', undefined, 403);
}
async function cloudInvite(db, address, authId) {
  const admin = db.cloud.admin.auth.admin;
  const { data, error } = await admin.generateLink({ type:'invite', email:address });
  check(!error && data.user?.id === authId && data.properties?.verification_type === 'invite' && data.properties.hashed_token,
    'Não foi possível gerar o convite. Tente novamente.', undefined, 502);
  return data.properties.hashed_token;
}
async function createCloudUser(db, actor, username, name, permissions, value) {
  const address = email(value).toLowerCase();
  check(address, 'Informe o e-mail da conta.', 'email');
  const admin = db.cloud.admin.auth.admin;
  let authId;
  try {
    return await withTransaction(db, async () => {
      check(!await db.prepare('SELECT id FROM users WHERE username=?').get(username), 'Esse nome de usuário já está em uso.', 'username', 409);
      check(!await db.prepare('SELECT id FROM users WHERE lower(email)=?').get(address), 'Esse e-mail já está em uso.', 'email', 409);
      const created = await admin.createUser({ email:address });
      check(!['email_exists','user_already_exists'].includes(created.error?.code), 'Esse e-mail já está em uso.', 'email', 409);
      check(!created.error && created.data.user?.id, 'Não foi possível criar a conta online. Tente novamente.', undefined, 502);
      authId = created.data.user.id;
      const result = await db.prepare('INSERT INTO users(username,name,permissions,createdAt,authId,email) VALUES (?,?,?,?,?,?)')
        .run(username, name, JSON.stringify(permissions), now(), authId, address);
      const userId = Number(result.lastInsertRowid);
      const token = await cloudInvite(db, address, authId);
      await audit(db, actor.id, 'users.invite', userId);
      return { id:userId, token };
    });
  } catch (error) {
    if (authId) {
      try {
        const saved = await db.prepare('SELECT id FROM users WHERE authId=?').get(authId);
        if (!saved && (await admin.deleteUser(authId)).error) throw new Error('Falha na limpeza do Supabase Auth.');
      } catch {
        console.error('Não foi possível verificar a limpeza de um cadastro online interrompido.');
      }
    }
    throw error;
  }
}
export async function resetUser(db, user, userId) {
  allowUserManagement(user);
  check(userId !== user.id, 'Use Minha senha para trocar a senha da sua conta.', undefined, 403);
  return (await withTransaction(db, async () => {
    if (db.cloud) {
      const stored = found(await db.prepare('SELECT active,email,authId,permissions FROM users WHERE id=?').get(id(userId, 'id')));
      check(!accountAccess(stored.authId, stored.permissions).developer, 'O acesso individual de desenvolvedor é protegido.', undefined, 403);
      check(stored.active && stored.email && stored.authId, 'Reative o usuário antes de gerar o convite.', undefined, 409);
      const { data, error } = await db.cloud.admin.auth.admin.getUserById(stored.authId);
      check(!error && data.user?.email?.toLowerCase() === stored.email.toLowerCase(), 'A conta de e-mail não está disponível.', undefined, 409);
      check(!data.user.email_confirmed_at && !data.user.last_sign_in_at, 'Este usuário já ativou a conta. A senha pode ser alterada em Minha senha.', undefined, 409);
      const token = await cloudInvite(db, stored.email, stored.authId);
      await audit(db, user.id, 'users.invite', userId);
      return { token };
    }
    return { token: (await invite(db, userId, user.id)) };
  }));
}
